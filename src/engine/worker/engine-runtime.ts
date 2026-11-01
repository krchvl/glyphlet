import { createWorkerError } from '@/engine/errors';
import type { ProtocolError } from '@/shared/messaging/errors';
import type { EngineStatus } from '@/shared/messaging/messages';
import {
	BERGAMOT_FACTORY_NAME,
	BERGAMOT_GLUE_PATH,
	BERGAMOT_INITIAL_MEMORY,
	BERGAMOT_WASM_PATH,
} from './bergamot-module';
import type { BergamotModule, BergamotModuleFactory } from './bergamot-module';

type WorkerGlobalWithGlueLoader = typeof globalThis & {
	importScripts?: (...urls: string[]) => void;
	[BERGAMOT_FACTORY_NAME]?: BergamotModuleFactory;
};

/**
 * Worker-internal runtime state. `disposed` is part of the runtime lifecycle
 * (bergamot.md §2.3) but is intentionally absent from the externally visible
 * `EngineStatus`: a disposed runtime belongs to a stopped worker and is never
 * reported through engine status messages.
 */
export type EngineRuntimeState = EngineStatus | 'disposed';

type WebAssemblyLike = {
	validate(bytes: BufferSource): boolean;
};

export type EngineRuntimeDeps = {
	loadGlue: (glueUrl: string) => Promise<BergamotModuleFactory>;
	fetchWasmBinary: (wasmUrl: string) => Promise<ArrayBuffer>;
	getArtifactBaseUrl: () => string;
	webAssembly?: WebAssemblyLike;
};

type WorkerLikeGlobal = {
	location?: { origin?: string };
};

const SIMD_PROBE_MODULE = new Uint8Array([
	0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b, 0x03,
	0x02, 0x01, 0x00, 0x0a, 0x0a, 0x01, 0x08, 0x00, 0x41, 0x00, 0xfd, 0x0f, 0x0b,
]);

function createDefaultDeps(): EngineRuntimeDeps {
	return {
		async loadGlue(glueUrl) {
			const workerGlobal = globalThis as WorkerGlobalWithGlueLoader;
			if (typeof workerGlobal.importScripts !== 'function') {
				throw new Error('importScripts is not available in this context.');
			}

			workerGlobal.importScripts(glueUrl);
			const factory = workerGlobal[BERGAMOT_FACTORY_NAME];
			if (typeof factory !== 'function') {
				throw new Error(`Glue did not define the global factory "${BERGAMOT_FACTORY_NAME}".`);
			}

			return factory;
		},
		async fetchWasmBinary(wasmUrl) {
			const response = await fetch(wasmUrl);
			if (!response.ok) {
				throw new Error(`Failed to fetch engine WASM: status ${response.status}.`);
			}

			return response.arrayBuffer();
		},
		getArtifactBaseUrl() {
			const workerGlobal = globalThis as WorkerLikeGlobal;
			return workerGlobal.location?.origin ?? '';
		},
		webAssembly: globalThis.WebAssembly,
	};
}

function isProtocolError(value: unknown): value is ProtocolError {
	return (
		typeof value === 'object' &&
		value !== null &&
		'code' in value &&
		'message' in value &&
		typeof (value as ProtocolError).code === 'string' &&
		typeof (value as ProtocolError).message === 'string'
	);
}

export class EngineRuntime {
	#deps: EngineRuntimeDeps;
	#state: EngineRuntimeState = 'uninitialized';
	#module: BergamotModule | null = null;
	#onFatalError?: (error: ProtocolError) => void;

	constructor(deps?: Partial<EngineRuntimeDeps>, onFatalError?: (error: ProtocolError) => void) {
		this.#deps = { ...createDefaultDeps(), ...deps };
		this.#onFatalError = onFatalError;
	}

	get state(): EngineRuntimeState {
		return this.#state;
	}

	get isReady(): boolean {
		return this.#state === 'ready';
	}

	get module(): BergamotModule {
		if (this.#state !== 'ready' || this.#module === null) {
			throw new Error(`Engine runtime is not ready (state: ${this.#state}).`);
		}

		return this.#module;
	}

	async initialize(): Promise<void> {
		if (this.#state !== 'uninitialized') {
			throw new Error(`Engine runtime cannot be initialized from state "${this.#state}".`);
		}

		this.#setState('initializing');

		try {
			this.#assertCapabilities();
			await this.#initializeModule();
			this.#setState('ready');
		} catch (error) {
			this.#module = null;
			const protocolError = isProtocolError(error)
				? error
				: createWorkerError('ENGINE_INITIALIZATION_FAILED', describeError(error));
			this.#setState('error', protocolError);
			throw protocolError;
		}
	}

	async dispose(): Promise<void> {
		if (this.#state === 'disposed') {
			return;
		}

		this.#setState('disposing');
		this.#module = null;
		this.#setState('disposed');
	}

	#setState(state: EngineRuntimeState, error?: ProtocolError): void {
		this.#state = state;
		if (state === 'error' && error) {
			this.#onFatalError?.(error);
		}
	}

	#assertCapabilities(): void {
		const { webAssembly } = this.#deps;
		if (!webAssembly) {
			throw createWorkerError(
				'UNSUPPORTED_RUNTIME',
				'WebAssembly is not available in this runtime.',
			);
		}

		if (!webAssembly.validate(SIMD_PROBE_MODULE)) {
			throw createWorkerError(
				'UNSUPPORTED_RUNTIME',
				'The runtime does not support the WebAssembly SIMD instructions required by the pinned engine build.',
			);
		}
	}

	async #initializeModule(): Promise<void> {
		const baseUrl = this.#deps.getArtifactBaseUrl();
		const factory = await this.#deps.loadGlue(`${baseUrl}${BERGAMOT_GLUE_PATH}`);
		const wasmBinary = await this.#deps.fetchWasmBinary(`${baseUrl}${BERGAMOT_WASM_PATH}`);

		this.#module = await new Promise<BergamotModule>((resolve, reject) => {
			let instance: BergamotModule | null = null;
			let runtimeReady = false;
			let settled = false;

			const settle = () => {
				if (instance && runtimeReady && !settled) {
					settled = true;
					resolve(instance);
				}
			};

			const failInitialization = (message: string) => {
				if (!settled) {
					settled = true;
					reject(new Error(message));
				}
			};

			try {
				instance = factory({
					wasmBinary,
					INITIAL_MEMORY: BERGAMOT_INITIAL_MEMORY,
					print: () => {},
					printErr: () => {},
					onAbort: (what) => {
						failInitialization(`Engine WASM aborted during initialization: ${String(what)}`);
						this.#handleAbort(what);
					},
					onRuntimeInitialized: () => {
						runtimeReady = true;
						settle();
					},
				});
				settle();
			} catch (error) {
				failInitialization(error instanceof Error ? error.message : String(error));
			}
		});
	}

	#handleAbort(what: unknown): void {
		if (this.#state === 'ready') {
			this.#module = null;
			this.#setState(
				'error',
				createWorkerError('ENGINE_NOT_READY', `Engine WASM aborted: ${String(what)}`),
			);
		}
	}
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
