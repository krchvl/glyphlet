import { describe, expect, it, vi } from 'vitest';
import { EngineRuntime } from './engine-runtime';
import type { EngineRuntimeDeps } from './engine-runtime';
import type { BergamotModule, BergamotModuleFactory } from './bergamot-module';

const SIMD_PROBE = new Uint8Array([
	0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b, 0x03,
	0x02, 0x01, 0x00, 0x0a, 0x0a, 0x01, 0x08, 0x00, 0x41, 0x00, 0xfd, 0x0f, 0x0b,
]);

function flushAsync() {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

type Harness = {
	deps: EngineRuntimeDeps;
	factory: ReturnType<typeof vi.fn>;
	resolveRuntime: () => Promise<void>;
	abortRuntime: (what: unknown) => Promise<void>;
};

type HarnessOptions = {
	webAssembly: 'supported' | 'missing' | 'no-simd';
};

function createHarness(options: HarnessOptions): Harness {
	const capturedConfig: {
		onRuntimeInitialized?: () => void;
		onAbort?: (what: unknown) => void;
		wasmBinary?: ArrayBuffer;
	} = {};

	const factory = vi.fn(((config: typeof capturedConfig) => {
		Object.assign(capturedConfig, config);
		return { __marker: 'bergamot-module' } as unknown as BergamotModule;
	}) as unknown as BergamotModuleFactory);

	const deps: EngineRuntimeDeps = {
		loadGlue: vi.fn(async () => factory),
		fetchWasmBinary: vi.fn(async () => new ArrayBuffer(8)),
		getArtifactBaseUrl: () => 'chrome-extension://test-id',
		webAssembly:
			options.webAssembly === 'missing'
				? undefined
				: {
						validate: (bytes: BufferSource) => {
							if (options.webAssembly === 'no-simd') {
								return bytes.byteLength !== SIMD_PROBE.byteLength;
							}
							return (
								bytes.byteLength === SIMD_PROBE.byteLength && (bytes as Uint8Array)[14] === 0x7b
							);
						},
					},
	};

	return {
		deps,
		factory,
		resolveRuntime: async () => {
			await flushAsync();
			capturedConfig.onRuntimeInitialized?.();
		},
		abortRuntime: async (what: unknown) => {
			await flushAsync();
			capturedConfig.onAbort?.(what);
		},
	};
}

describe('EngineRuntime', () => {
	it('transitions to ready after successful initialization', async () => {
		const harness = createHarness({ webAssembly: 'supported' });
		const runtime = new EngineRuntime(harness.deps);

		const initialization = runtime.initialize();
		expect(runtime.state).toBe('initializing');

		await harness.resolveRuntime();
		await initialization;

		expect(runtime.state).toBe('ready');
		expect(harness.deps.loadGlue).toHaveBeenCalledWith(
			'chrome-extension://test-id/engine/bergamot-translator.js',
		);
		expect(harness.deps.fetchWasmBinary).toHaveBeenCalledWith(
			'chrome-extension://test-id/engine/bergamot-translator.wasm',
		);
		expect(runtime.module).toBeDefined();
	});

	it('rejects with UNSUPPORTED_RUNTIME when WebAssembly is missing', async () => {
		const harness = createHarness({ webAssembly: 'missing' });
		const runtime = new EngineRuntime(harness.deps);

		await expect(runtime.initialize()).rejects.toMatchObject({ code: 'UNSUPPORTED_RUNTIME' });
		expect(runtime.state).toBe('error');
		expect(harness.deps.loadGlue).not.toHaveBeenCalled();
	});

	it('rejects with UNSUPPORTED_RUNTIME when SIMD is not supported', async () => {
		const harness = createHarness({ webAssembly: 'no-simd' });
		const runtime = new EngineRuntime(harness.deps);

		await expect(runtime.initialize()).rejects.toMatchObject({ code: 'UNSUPPORTED_RUNTIME' });
		expect(runtime.state).toBe('error');
		expect(harness.deps.loadGlue).not.toHaveBeenCalled();
	});

	it('rejects with ENGINE_INITIALIZATION_FAILED when glue loading fails', async () => {
		const harness = createHarness({ webAssembly: 'supported' });
		harness.deps.loadGlue = vi.fn(async () => {
			throw new Error('importScripts failed');
		});
		const runtime = new EngineRuntime(harness.deps);

		await expect(runtime.initialize()).rejects.toMatchObject({
			code: 'ENGINE_INITIALIZATION_FAILED',
		});
		expect(runtime.state).toBe('error');
	});

	it('does not expose the module after a failed initialization', async () => {
		const harness = createHarness({ webAssembly: 'supported' });
		harness.deps.fetchWasmBinary = vi.fn(async () => {
			throw new Error('wasm fetch failed');
		});
		const runtime = new EngineRuntime(harness.deps);

		await expect(runtime.initialize()).rejects.toMatchObject({
			code: 'ENGINE_INITIALIZATION_FAILED',
		});
		expect(() => runtime.module).toThrow('not ready');
	});

	it('rejects repeated initialization attempts', async () => {
		const harness = createHarness({ webAssembly: 'supported' });
		const runtime = new EngineRuntime(harness.deps);

		const initialization = runtime.initialize();
		await harness.resolveRuntime();
		await initialization;

		await expect(runtime.initialize()).rejects.toThrow('cannot be initialized');
	});

	it('forbids initialization after dispose', async () => {
		const harness = createHarness({ webAssembly: 'supported' });
		const runtime = new EngineRuntime(harness.deps);

		const initialization = runtime.initialize();
		await harness.resolveRuntime();
		await initialization;

		await runtime.dispose();
		expect(runtime.state).toBe('disposed');

		await expect(runtime.initialize()).rejects.toThrow('cannot be initialized');
	});

	it('stays disposed when dispose is called twice', async () => {
		const harness = createHarness({ webAssembly: 'supported' });
		const runtime = new EngineRuntime(harness.deps);

		const initialization = runtime.initialize();
		await harness.resolveRuntime();
		await initialization;

		await runtime.dispose();
		await expect(runtime.dispose()).resolves.toBeUndefined();
	});

	it('notifies a fatal error and stops being ready when the WASM module aborts', async () => {
		const harness = createHarness({ webAssembly: 'supported' });
		const onFatalError = vi.fn();
		const runtime = new EngineRuntime(harness.deps, onFatalError);

		const initialization = runtime.initialize();
		await harness.resolveRuntime();
		await initialization;
		expect(runtime.isReady).toBe(true);

		await harness.abortRuntime('out of memory');

		expect(runtime.state).toBe('error');
		expect(runtime.isReady).toBe(false);
		expect(() => runtime.module).toThrow('not ready');
		expect(onFatalError).toHaveBeenCalledTimes(1);
		expect(onFatalError.mock.calls[0]?.[0]).toMatchObject({ code: 'ENGINE_NOT_READY' });
	});
});
