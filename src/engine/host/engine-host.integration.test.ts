import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEngineHost } from './engine-host';
import { BergamotWorkerController } from '../worker/engine-worker';
import type { EngineRuntimeDeps } from '../worker/engine-runtime';
import type { WorkerOutboundMessage } from '@/engine/protocol';

const ARTIFACT_PATHS = {
	glue: 'public/engine/bergamot-translator.js',
	wasm: 'public/engine/bergamot-translator.wasm',
};

// Same pinned en→es fixture the worker integration test uses.
const TEST_MODEL_FILES = {
	model: '.cache/bergamot-test-models/en-es/model.enes.intgemm.alphas.bin',
	vocab: '.cache/bergamot-test-models/en-es/vocab.enes.spm',
	lex: '.cache/bergamot-test-models/en-es/lex.50.50.enes.s2t.bin',
} as const;

const testModelAvailable = Object.values(TEST_MODEL_FILES).every((path) =>
	existsSync(join(process.cwd(), path)),
);

const artifactsAvailable = Object.values(ARTIFACT_PATHS).every((path) =>
	existsSync(join(process.cwd(), path)),
);

function flushAsync(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

// The worker runs in-process here; the engine host only needs the Worker
// surface it would normally receive from the browser.
function createInProcessWorker(
	runtimeDeps: Partial<EngineRuntimeDeps>,
	onOutboundMessage: (message: WorkerOutboundMessage) => void,
): Worker {
	const controller = new BergamotWorkerController(
		{ postMessage: (message) => onOutboundMessage(message) },
		runtimeDeps,
	);

	return {
		postMessage: (message: unknown) => controller.handleMessage(message),
		terminate: () => {},
		onmessage: null,
		onerror: null,
		onmessageerror: null,
		addEventListener: () => {},
		removeEventListener: () => {},
		dispatchEvent: () => true,
	} as unknown as Worker;
}

describe.skipIf(!artifactsAvailable)('EngineHost integration with the pinned engine', () => {
	it('initializes the real runtime, disposes it and initializes a fresh runtime', async () => {
		const repoRoot = process.cwd();
		const [glueSource, wasmBinary] = await Promise.all([
			readFile(join(repoRoot, ARTIFACT_PATHS.glue), 'utf8'),
			readFile(join(repoRoot, ARTIFACT_PATHS.wasm)),
		]);

		const toArrayBuffer = (buffer: Buffer) =>
			buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;

		const events: string[] = [];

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

		let deliverToActiveWorker: ((message: WorkerOutboundMessage) => void) | null = null;

		const host = createEngineHost({
			workerFactory: () => {
				const worker = createInProcessWorker(runtimeDeps, (message) =>
					deliverToActiveWorker?.(message),
				);

				deliverToActiveWorker = (message) => {
					worker.onmessage?.({ data: message } as unknown as MessageEvent<WorkerOutboundMessage>);
				};

				return worker;
			},
			timeouts: { init: 60_000, dispose: 30_000 },
		});
		host.onStatusChanged((event) => events.push(event.status));

		await expect(host.initialize()).resolves.toEqual({ initialized: true, loadedModelIds: [] });
		expect(host.getStatus()).toEqual({ status: 'ready', loadedModelIds: [] });
		await flushAsync();

		await expect(host.dispose({ reason: 'shutdown' })).resolves.toEqual({ disposed: true });
		expect(host.getStatus()).toEqual({ status: 'uninitialized', loadedModelIds: [] });
		await flushAsync();

		await expect(host.initialize()).resolves.toEqual({ initialized: true, loadedModelIds: [] });
		expect(host.getStatus()).toEqual({ status: 'ready', loadedModelIds: [] });

		await expect(host.dispose({ reason: 'shutdown' })).resolves.toEqual({ disposed: true });

		expect(events).toEqual([
			'initializing',
			'ready',
			'disposing',
			'uninitialized',
			'initializing',
			'ready',
			'disposing',
			'uninitialized',
		]);

		await host.destroy();
	}, 120_000);

	it.skipIf(!testModelAvailable)(
		'loads the real test model through the host and translates with index correlation',
		async () => {
			const repoRoot = process.cwd();
			const [glueSource, wasmBinary, modelBinary, vocabBinary, lexBinary] = await Promise.all([
				readFile(join(repoRoot, ARTIFACT_PATHS.glue), 'utf8'),
				readFile(join(repoRoot, ARTIFACT_PATHS.wasm)),
				readFile(join(repoRoot, TEST_MODEL_FILES.model)),
				readFile(join(repoRoot, TEST_MODEL_FILES.vocab)),
				readFile(join(repoRoot, TEST_MODEL_FILES.lex)),
			]);

			const toArrayBuffer = (buffer: Buffer) =>
				buffer.buffer.slice(
					buffer.byteOffset,
					buffer.byteOffset + buffer.byteLength,
				) as ArrayBuffer;

			const runtimeDeps: Partial<EngineRuntimeDeps> = {
				loadGlue: async () => {
					const factory = new Function(`${glueSource}\n;return loadBergamot;`)();
					return (config) => factory(config);
				},
				fetchWasmBinary: async () => toArrayBuffer(wasmBinary),
				getArtifactBaseUrl: () => '',
				webAssembly: globalThis.WebAssembly,
			};

			let deliverToActiveWorker: ((message: WorkerOutboundMessage) => void) | null = null;

			const host = createEngineHost({
				workerFactory: () => {
					const worker = createInProcessWorker(runtimeDeps, (message) =>
						deliverToActiveWorker?.(message),
					);

					deliverToActiveWorker = (message) => {
						worker.onmessage?.({ data: message } as unknown as MessageEvent<WorkerOutboundMessage>);
					};

					return worker;
				},
				readModelFiles: async () => [
					{ role: 'model', data: toArrayBuffer(modelBinary) },
					{ role: 'vocab', data: toArrayBuffer(vocabBinary) },
					{ role: 'lex', data: toArrayBuffer(lexBinary) },
				],
				timeouts: { init: 60_000, loadModel: 60_000, translate: 60_000 },
			});

			await host.initialize();
			await expect(
				host.loadModel({
					modelId: 'en-es',
					revision: 'test-fixture',
					sourceLanguage: 'en',
					targetLanguage: 'es',
				}),
			).resolves.toEqual({ modelId: 'en-es', reused: false });
			expect(host.getStatus().loadedModelIds).toEqual(['en-es']);

			// A repeated load of the same revision reuses the model without re-reading.
			await expect(
				host.loadModel({
					modelId: 'en-es',
					revision: 'test-fixture',
					sourceLanguage: 'en',
					targetLanguage: 'es',
				}),
			).resolves.toEqual({ modelId: 'en-es', reused: true });

			const result = await host.translate(
				{ modelIds: ['en-es'], segments: ['Hello, world!'] },
				{ requestId: 'host-integration-1' },
			);

			expect(result.segments).toHaveLength(1);
			expect(result.segments[0]!.index).toBe(0);
			expect(result.segments[0]!.text).toBe('¡Hola, mundo!');

			await expect(host.dispose({ reason: 'shutdown' })).resolves.toEqual({ disposed: true });
			expect(host.getStatus().loadedModelIds).toEqual([]);

			await host.destroy();
		},
		120_000,
	);

	it.skipIf(!testModelAvailable)(
		'recovers with a fresh worker when corrupted model resources abort the runtime',
		async () => {
			const repoRoot = process.cwd();
			const [glueSource, wasmBinary, modelBinary, vocabBinary, lexBinary] = await Promise.all([
				readFile(join(repoRoot, ARTIFACT_PATHS.glue), 'utf8'),
				readFile(join(repoRoot, ARTIFACT_PATHS.wasm)),
				readFile(join(repoRoot, TEST_MODEL_FILES.model)),
				readFile(join(repoRoot, TEST_MODEL_FILES.vocab)),
				readFile(join(repoRoot, TEST_MODEL_FILES.lex)),
			]);

			const toArrayBuffer = (buffer: Buffer) =>
				buffer.buffer.slice(
					buffer.byteOffset,
					buffer.byteOffset + buffer.byteLength,
				) as ArrayBuffer;

			// The pinned build reports invalid model resources through a native abort instead of
			// a catchable exception, so a corrupted file must surface as the documented fatal
			// worker failure (bergamot.md §15.4) and not as a per-request load error. Zeroing the
			// shortlist header triggers a deterministic construction-time abort.
			const corruptedLexBinary = Buffer.from(lexBinary);
			corruptedLexBinary.fill(0, 0, 16);

			let deliverCorruptedLex = true;

			const runtimeDeps: Partial<EngineRuntimeDeps> = {
				loadGlue: async () => {
					const factory = new Function(`${glueSource}\n;return loadBergamot;`)();
					return (config) => factory(config);
				},
				fetchWasmBinary: async () => toArrayBuffer(wasmBinary),
				getArtifactBaseUrl: () => '',
				webAssembly: globalThis.WebAssembly,
			};

			let deliverToActiveWorker: ((message: WorkerOutboundMessage) => void) | null = null;

			const host = createEngineHost({
				workerFactory: () => {
					const worker = createInProcessWorker(runtimeDeps, (message) =>
						deliverToActiveWorker?.(message),
					);

					deliverToActiveWorker = (message) => {
						worker.onmessage?.({ data: message } as unknown as MessageEvent<WorkerOutboundMessage>);
					};

					return worker;
				},
				readModelFiles: async () => [
					{ role: 'model', data: toArrayBuffer(modelBinary) },
					{ role: 'vocab', data: toArrayBuffer(vocabBinary) },
					{
						role: 'lex',
						data: toArrayBuffer(deliverCorruptedLex ? corruptedLexBinary : lexBinary),
					},
				],
				timeouts: { init: 60_000, loadModel: 60_000, translate: 60_000 },
			});

			await host.initialize();

			await expect(
				host.loadModel({
					modelId: 'en-es',
					revision: 'test-fixture',
					sourceLanguage: 'en',
					targetLanguage: 'es',
				}),
			).rejects.toMatchObject({ code: 'ENGINE_NOT_READY' });

			expect(host.getStatus()).toEqual({ status: 'error', loadedModelIds: [] });

			deliverCorruptedLex = false;

			await expect(host.initialize()).resolves.toEqual({ initialized: true, loadedModelIds: [] });
			expect(host.getStatus()).toEqual({ status: 'ready', loadedModelIds: [] });

			await expect(
				host.loadModel({
					modelId: 'en-es',
					revision: 'test-fixture',
					sourceLanguage: 'en',
					targetLanguage: 'es',
				}),
			).resolves.toEqual({ modelId: 'en-es', reused: false });

			const result = await host.translate(
				{ modelIds: ['en-es'], segments: ['Hello, world!'] },
				{ requestId: 'host-corrupt-recovery-1' },
			);

			expect(result.segments).toHaveLength(1);
			expect(result.segments[0]!.text).toBe('¡Hola, mundo!');

			await expect(host.dispose({ reason: 'shutdown' })).resolves.toEqual({ disposed: true });

			await host.destroy();
		},
		120_000,
	);
});
