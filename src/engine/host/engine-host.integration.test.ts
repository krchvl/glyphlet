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
});
