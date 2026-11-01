import { describe, expect, it, vi } from 'vitest';
import { BergamotWorkerController } from './engine-worker';
import type { EngineRuntimeDeps } from './engine-runtime';
import type { WorkerOutboundMessage } from '@/engine/protocol';

function flushAsync() {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

type RecordedMessage = WorkerOutboundMessage;

function createFakeModuleHarness() {
	const calls: {
		segments: string[];
		options: Array<{ qualityScores: boolean; alignment: boolean; html: boolean }>;
	}[] = [];
	let modelExists = false;
	let failServiceDelete = false;

	const vectorStringInstances: { items: string[]; deleted: boolean }[] = [];
	const optionsInstances: { items: unknown[]; deleted: boolean }[] = [];
	const responseInstances: { deleted: boolean }[] = [];

	class FakeVectorString {
		items: string[] = [];
		deleted = false;
		constructor() {
			vectorStringInstances.push(this);
		}
		push_back(value: string) {
			this.items.push(value);
		}
		size() {
			return this.items.length;
		}
		get(index: number) {
			return this.items[index] as string;
		}
		delete() {
			this.deleted = true;
		}
	}

	class FakeVectorResponseOptions {
		items: unknown[] = [];
		deleted = false;
		constructor() {
			optionsInstances.push(this);
		}
		push_back(options: unknown) {
			this.items.push(options);
		}
		size() {
			return this.items.length;
		}
		get(index: number) {
			return this.items[index];
		}
		delete() {
			this.deleted = true;
		}
	}

	class FakeResponse {
		deleted = false;
		constructor(
			private original: string,
			private translated: string,
		) {
			responseInstances.push(this);
		}
		size() {
			return 1;
		}
		getOriginalText() {
			return this.original;
		}
		getTranslatedText() {
			return this.translated;
		}
		getSourceSentence() {
			return { begin: 0, end: this.original.length };
		}
		getTranslatedSentence() {
			return { begin: 0, end: this.translated.length };
		}
	}

	class FakeVectorResponse {
		#responses: FakeResponse[] = [];
		deleted = false;
		push_back(response: FakeResponse) {
			this.#responses.push(response);
		}
		size() {
			return this.#responses.length;
		}
		get(index: number) {
			return this.#responses[index] as FakeResponse;
		}
		delete() {
			this.deleted = true;
		}
	}

	class FakeTranslationModel {
		deleted = false;
		delete() {
			this.deleted = true;
		}
	}

	const translationModels: FakeTranslationModel[] = [];

	const module = {
		AlignedMemory: class {
			deleted = false;
			constructor(
				public size: number,
				public alignment: number,
			) {}
			getByteArrayView() {
				return new Uint8Array(this.size);
			}
			delete() {
				this.deleted = true;
			}
		},
		AlignedMemoryList: class {
			items: unknown[] = [];
			push_back(item: unknown) {
				this.items.push(item);
			}
			size() {
				return this.items.length;
			}
			get(index: number) {
				return this.items[index];
			}
			delete() {}
		},
		TranslationModel: class {
			constructor() {
				modelExists = true;
				translationModels.push(this as unknown as FakeTranslationModel);
				return this;
			}
			delete() {
				const model = this as unknown as FakeTranslationModel;
				if (model.deleted) {
					throw new Error('translation model deleted twice');
				}
				model.deleted = true;
			}
		},
		BlockingService: class {
			delete() {
				if (failServiceDelete) {
					throw new Error('service delete failed');
				}
			}
			translate(_model: unknown, messages: FakeVectorString, options: FakeVectorResponseOptions) {
				calls.push({
					segments: [...messages.items],
					options: [...options.items] as {
						qualityScores: boolean;
						alignment: boolean;
						html: boolean;
					}[],
				});
				const responses = new FakeVectorResponse();
				for (const segment of messages.items) {
					responses.push_back(new FakeResponse(segment, `ES: ${segment}`));
				}
				return responses;
			}
			translateViaPivoting() {
				throw new Error('not implemented in fake');
			}
		},
		VectorString: FakeVectorString,
		VectorResponseOptions: FakeVectorResponseOptions,
		VectorResponse: FakeVectorResponse,
	} as unknown as import('./bergamot-module').BergamotModule;

	return {
		module,
		calls,
		translationModels,
		vectorStringInstances,
		optionsInstances,
		responseInstances,
		isModelCreated: () => modelExists,
		failServiceDelete: () => {
			failServiceDelete = true;
		},
	};
}

function createHarness() {
	const harness = createFakeModuleHarness();
	const messages: RecordedMessage[] = [];
	let runtimeConfig: {
		onRuntimeInitialized?: () => void;
		onAbort?: (what: unknown) => void;
	} = {};

	const deps: Partial<EngineRuntimeDeps> = {
		loadGlue: async () => (config) => {
			runtimeConfig = config;
			setTimeout(() => config.onRuntimeInitialized?.(), 0);
			return harness.module;
		},
		fetchWasmBinary: async () => new ArrayBuffer(8),
		getArtifactBaseUrl: () => 'chrome-extension://test',
		webAssembly: { validate: () => true },
	};

	const controller = new BergamotWorkerController(
		{
			postMessage: (message) => {
				messages.push(message);
			},
		},
		deps,
	);

	return {
		controller,
		messages,
		harness,
		abortRuntime: (what: unknown) => runtimeConfig.onAbort?.(what),
	};
}

async function waitForResponse(messages: RecordedMessage[], requestId: string) {
	await vi.waitFor(() => {
		const message = responseOf(messages, requestId);
		if (!message) {
			throw new Error(`No response for "${requestId}" yet.`);
		}
	});
}

function responseOf(messages: RecordedMessage[], requestId: string) {
	const message = messages.find(
		(candidate) => candidate.type === 'response' && candidate.requestId === requestId,
	);
	return message?.type === 'response' ? message : undefined;
}

function makeLoadModelRequest() {
	return {
		type: 'loadModel' as const,
		requestId: 'load-1',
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

describe('BergamotWorkerController', () => {
	it('runs the full lifecycle: init, loadModel, translate, unloadModel, dispose', async () => {
		const { controller, messages } = createHarness();

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		await flushAsync();
		await flushAsync();

		const initResponse = responseOf(messages, 'init-1');
		expect(initResponse?.result).toMatchObject({ success: true, data: { status: 'ready' } });

		controller.handleMessage(makeLoadModelRequest());
		await waitForResponse(messages, 'load-1');

		const loadResponse = responseOf(messages, 'load-1');
		expect(loadResponse?.result).toMatchObject({
			success: true,
			data: { modelId: 'en-es', reused: false },
		});

		controller.handleMessage({
			type: 'translate',
			requestId: 't-1',
			payload: { modelIds: ['en-es'], segments: ['Hello', 'World'] },
		});
		await flushAsync();
		await flushAsync();

		const translateResponse = responseOf(messages, 't-1');
		expect(translateResponse?.result).toMatchObject({
			success: true,
			data: {
				segments: [
					{ index: 0, text: 'ES: Hello' },
					{ index: 1, text: 'ES: World' },
				],
			},
		});

		controller.handleMessage({
			type: 'unloadModel',
			requestId: 'u-1',
			payload: { modelId: 'en-es' },
		});
		await flushAsync();
		expect(responseOf(messages, 'u-1')?.result).toMatchObject({
			success: true,
			data: { unloaded: true },
		});

		controller.handleMessage({
			type: 'dispose',
			requestId: 'd-1',
			payload: { reason: 'shutdown' },
		});
		await flushAsync();
		expect(responseOf(messages, 'd-1')?.result).toMatchObject({
			success: true,
			data: { disposed: true },
		});
	});

	it('emits progress events during translation', async () => {
		const { controller, messages } = createHarness();

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		await flushAsync();
		await flushAsync();
		controller.handleMessage(makeLoadModelRequest());
		await waitForResponse(messages, 'load-1');

		controller.handleMessage({
			type: 'translate',
			requestId: 't-1',
			payload: { modelIds: ['en-es'], segments: ['Hello'] },
		});
		await flushAsync();
		await flushAsync();

		const progressEvents = messages.filter(
			(message) => message.type === 'event' && message.event === 'progress',
		);
		expect(progressEvents.length).toBe(1);
		expect(progressEvents[0]?.payload).toEqual({ requestId: 't-1', completed: 1, total: 1 });
	});

	it('rejects requests before initialization with ENGINE_NOT_READY', async () => {
		const { controller, messages } = createHarness();

		controller.handleMessage(makeLoadModelRequest());
		await waitForResponse(messages, 'load-1');

		expect(responseOf(messages, 'load-1')?.result).toMatchObject({
			success: false,
			error: { code: 'ENGINE_NOT_READY' },
		});
	});

	it('rejects a second init with INVALID_PAYLOAD', async () => {
		const { controller, messages } = createHarness();

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		await flushAsync();
		await flushAsync();
		controller.handleMessage({ type: 'init', requestId: 'init-2', payload: {} });
		await flushAsync();

		expect(responseOf(messages, 'init-2')?.result).toMatchObject({
			success: false,
			error: { code: 'INVALID_PAYLOAD' },
		});
	});

	it('rejects translation for a missing model with MODEL_NOT_FOUND', async () => {
		const { controller, messages } = createHarness();

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		await flushAsync();
		await flushAsync();

		controller.handleMessage({
			type: 'translate',
			requestId: 't-1',
			payload: { modelIds: ['missing'], segments: ['Hello'] },
		});
		await flushAsync();

		expect(responseOf(messages, 't-1')?.result).toMatchObject({
			success: false,
			error: { code: 'MODEL_NOT_FOUND' },
		});
	});

	it('rejects pivot requests with INVALID_PAYLOAD', async () => {
		const { controller, messages } = createHarness();

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		await flushAsync();
		await flushAsync();
		controller.handleMessage(makeLoadModelRequest());
		await waitForResponse(messages, 'load-1');

		controller.handleMessage({
			type: 'translate',
			requestId: 't-1',
			payload: { modelIds: ['en-es', 'en-fr'], segments: ['Hello'] },
		});
		await flushAsync();

		expect(responseOf(messages, 't-1')?.result).toMatchObject({
			success: false,
			error: { code: 'INVALID_PAYLOAD' },
		});
	});

	it('answers cancel with cancelled: false for unknown requests', async () => {
		const { controller, messages } = createHarness();

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		await flushAsync();
		await flushAsync();

		controller.handleMessage({
			type: 'cancel',
			requestId: 'c-1',
			payload: { targetRequestId: 'unknown' },
		});
		await flushAsync();

		expect(responseOf(messages, 'c-1')?.result).toMatchObject({
			success: true,
			data: { cancelled: false },
		});
	});

	it('rejects unloading a model that an in-flight translation is using', async () => {
		const { controller, messages } = createHarness();

		controller.handleMessage({
			type: 'init',
			requestId: 'init-1',
			payload: { config: { batchSize: 1 } },
		});
		await flushAsync();
		await flushAsync();
		controller.handleMessage(makeLoadModelRequest());
		await waitForResponse(messages, 'load-1');

		controller.handleMessage({
			type: 'translate',
			requestId: 't-1',
			payload: { modelIds: ['en-es'], segments: ['first', 'second'] },
		});
		controller.handleMessage({
			type: 'unloadModel',
			requestId: 'u-1',
			payload: { modelId: 'en-es' },
		});
		await flushAsync();
		await flushAsync();
		await flushAsync();

		expect(responseOf(messages, 'u-1')?.result).toMatchObject({
			success: false,
			error: { code: 'RESOURCE_UNAVAILABLE' },
		});

		const translateResponse = responseOf(messages, 't-1');
		expect(translateResponse?.result).toMatchObject({ success: true });

		controller.handleMessage({
			type: 'unloadModel',
			requestId: 'u-2',
			payload: { modelId: 'en-es' },
		});
		await flushAsync();
		expect(responseOf(messages, 'u-2')?.result).toMatchObject({
			success: true,
			data: { unloaded: true },
		});
	});

	it('reports a dispose failure instead of a false success when cleanup throws', async () => {
		const { controller, messages, harness } = createHarness();

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		await flushAsync();
		await flushAsync();
		controller.handleMessage(makeLoadModelRequest());
		await waitForResponse(messages, 'load-1');

		harness.failServiceDelete();
		controller.handleMessage({
			type: 'dispose',
			requestId: 'd-1',
			payload: { reason: 'shutdown' },
		});
		await flushAsync();
		await flushAsync();

		expect(responseOf(messages, 'd-1')?.result).toMatchObject({
			success: false,
			error: { code: 'INTERNAL_ERROR', message: expect.stringContaining('service cleanup failed') },
		});

		controller.handleMessage({
			type: 'dispose',
			requestId: 'd-2',
			payload: { reason: 'shutdown' },
		});
		await flushAsync();
		await flushAsync();
		expect(responseOf(messages, 'd-2')?.result).toMatchObject({
			success: true,
			data: { disposed: true },
		});
	});

	it('runs a single teardown when dispose follows a fatal runtime failure', async () => {
		const { controller, messages, abortRuntime } = createHarness();

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		await flushAsync();
		await flushAsync();
		controller.handleMessage(makeLoadModelRequest());
		await waitForResponse(messages, 'load-1');

		abortRuntime('wasm trap');
		await flushAsync();

		const stateEvents = messages.filter(
			(message) => message.type === 'event' && message.event === 'stateChanged',
		);
		expect(stateEvents.length).toBe(1);
		expect(stateEvents[0]?.payload).toMatchObject({ state: 'error' });

		controller.handleMessage({
			type: 'dispose',
			requestId: 'd-1',
			payload: { reason: 'shutdown' },
		});
		await flushAsync();
		await flushAsync();
		await flushAsync();

		expect(responseOf(messages, 'd-1')?.result).toMatchObject({
			success: true,
			data: { disposed: true },
		});

		controller.handleMessage({
			type: 'dispose',
			requestId: 'd-2',
			payload: { reason: 'shutdown' },
		});
		await flushAsync();
		await flushAsync();
		expect(responseOf(messages, 'd-2')?.result).toMatchObject({
			success: true,
			data: { disposed: true },
		});
	});

	it('cancels an active translation between batches', async () => {
		const { controller, messages } = createHarness();

		controller.handleMessage({
			type: 'init',
			requestId: 'init-1',
			payload: { config: { batchSize: 1 } },
		});
		await flushAsync();
		await flushAsync();
		controller.handleMessage(makeLoadModelRequest());
		await waitForResponse(messages, 'load-1');

		controller.handleMessage({
			type: 'translate',
			requestId: 't-1',
			payload: { modelIds: ['en-es'], segments: ['a', 'b', 'c'] },
		});

		controller.handleMessage({
			type: 'cancel',
			requestId: 'c-1',
			payload: { targetRequestId: 't-1' },
		});
		await flushAsync();
		await flushAsync();
		await flushAsync();

		const translateResponse = responseOf(messages, 't-1');
		expect(translateResponse?.result).toMatchObject({
			success: false,
			error: { code: 'REQUEST_CANCELLED' },
		});
	});

	it('reports malformed messages with INVALID_MESSAGE', async () => {
		const { controller, messages } = createHarness();

		controller.handleMessage({ requestId: 'req-1' });
		await flushAsync();

		expect(responseOf(messages, 'req-1')?.result).toMatchObject({
			success: false,
			error: { code: 'INVALID_MESSAGE' },
		});
	});
});
