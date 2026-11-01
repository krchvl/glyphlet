import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BergamotWorkerController } from './engine-worker';
import type { EngineRuntimeDeps } from './engine-runtime';
import type { WorkerOutboundMessage, WorkerTranslateResult } from '@/engine/protocol';

const ARTIFACT_PATHS = {
	glue: 'public/engine/bergamot-translator.js',
	wasm: 'public/engine/bergamot-translator.wasm',
	model: '.cache/bergamot-test-models/en-es/model.enes.intgemm.alphas.bin',
	vocab: '.cache/bergamot-test-models/en-es/vocab.enes.spm',
	lex: '.cache/bergamot-test-models/en-es/lex.50.50.enes.s2t.bin',
};

const artifactsAvailable = Object.values(ARTIFACT_PATHS).every((path) =>
	existsSync(join(process.cwd(), path)),
);

function flushAsync() {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

async function waitForResponse(
	messages: WorkerOutboundMessage[],
	requestId: string,
	timeoutMs = 60_000,
): Promise<Extract<WorkerOutboundMessage, { type: 'response' }>> {
	const startedAt = Date.now();
	while (Date.now() - startedAt < timeoutMs) {
		const message = messages.find(
			(candidate) => candidate.type === 'response' && candidate.requestId === requestId,
		);
		if (message?.type === 'response') {
			return message;
		}

		await flushAsync();
	}

	throw new Error(`Timed out waiting for a response to "${requestId}".`);
}

describe.skipIf(!artifactsAvailable)('Bergamot engine runtime integration', () => {
	it('initializes the pinned build, loads the en-es model and translates real text', async () => {
		const repoRoot = process.cwd();
		const [glueSource, wasmBinary, modelBuffer, vocabBuffer, lexBuffer] = await Promise.all([
			readFile(join(repoRoot, ARTIFACT_PATHS.glue), 'utf8'),
			readFile(join(repoRoot, ARTIFACT_PATHS.wasm)),
			readFile(join(repoRoot, ARTIFACT_PATHS.model)),
			readFile(join(repoRoot, ARTIFACT_PATHS.vocab)),
			readFile(join(repoRoot, ARTIFACT_PATHS.lex)),
		]);

		const toArrayBuffer = (buffer: Buffer) =>
			buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
		const modelData = toArrayBuffer(modelBuffer);
		const vocabData = toArrayBuffer(vocabBuffer);
		const lexData = toArrayBuffer(lexBuffer);

		const messages: WorkerOutboundMessage[] = [];

		// Test-scope evaluation of the pinned, hash-verified glue file; the production
		// worker loads it through importScripts instead.
		const runtimeDeps: Partial<EngineRuntimeDeps> = {
			loadGlue: async () => {
				const factory = new Function(`${glueSource}\n;return loadBergamot;`)();
				return (config) => factory(config);
			},
			fetchWasmBinary: async () => toArrayBuffer(wasmBinary),
			getArtifactBaseUrl: () => '',
			webAssembly: globalThis.WebAssembly,
		};

		const controller = new BergamotWorkerController(
			{ postMessage: (message) => messages.push(message) },
			runtimeDeps,
		);

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		const initResponse = await waitForResponse(messages, 'init-1');
		expect(initResponse.result).toMatchObject({ success: true, data: { status: 'ready' } });

		controller.handleMessage({
			type: 'loadModel',
			requestId: 'load-1',
			payload: {
				modelId: 'en-es',
				sourceLanguage: 'en',
				targetLanguage: 'es',
				files: [
					{ role: 'model', data: modelData, alignment: 256 },
					{ role: 'lex', data: lexData, alignment: 64 },
					{ role: 'vocab', data: vocabData, alignment: 64 },
				],
			},
		});
		const loadResponse = await waitForResponse(messages, 'load-1');
		expect(loadResponse.result, JSON.stringify(loadResponse.result)).toMatchObject({
			success: true,
			data: { modelId: 'en-es', reused: false },
		});

		controller.handleMessage({
			type: 'translate',
			requestId: 't-1',
			payload: {
				modelIds: ['en-es'],
				segments: ['Hello, world!', 'This is a test of the translation engine.'],
			},
		});
		const translateResponse = await waitForResponse(messages, 't-1');
		expect(translateResponse.result).toMatchObject({
			success: true,
			data: {
				segments: [
					{ index: 0, text: '¡Hola, mundo!' },
					{ index: 1, text: 'Esta es una prueba del motor de traducción.' },
				],
			},
		});

		controller.handleMessage({
			type: 'translate',
			requestId: 't-2',
			payload: {
				modelIds: ['en-es'],
				segments: ['This is a <b>bold</b> test.'],
				options: { html: true, alignment: true },
			},
		});
		const htmlResponse = await waitForResponse(messages, 't-2');
		if (!htmlResponse.result.success) {
			throw new Error(htmlResponse.result.error.message);
		}

		const translateData = htmlResponse.result.data as WorkerTranslateResult;
		const htmlText = translateData.segments[0]?.text ?? '';
		expect(htmlText).toContain('<b>');
		expect(htmlText).toContain('audaz');

		controller.handleMessage({
			type: 'dispose',
			requestId: 'd-1',
			payload: { reason: 'shutdown' },
		});
		const disposeResponse = await waitForResponse(messages, 'd-1');
		expect(disposeResponse.result).toMatchObject({ success: true, data: { disposed: true } });

		controller.handleMessage(makeLoadModelAfterDispose());
		const rejectedResponse = await waitForResponse(messages, 'load-after-dispose');
		expect(rejectedResponse.result).toMatchObject({
			success: false,
			error: { code: 'ENGINE_NOT_READY' },
		});
	}, 120_000);
});

function makeLoadModelAfterDispose() {
	return {
		type: 'loadModel' as const,
		requestId: 'load-after-dispose',
		payload: {
			modelId: 'en-es',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			files: [
				{ role: 'model', data: new ArrayBuffer(16), alignment: 256 },
				{ role: 'lex', data: new ArrayBuffer(8), alignment: 64 },
				{ role: 'vocab', data: new ArrayBuffer(4), alignment: 64 },
			],
		},
	};
}
