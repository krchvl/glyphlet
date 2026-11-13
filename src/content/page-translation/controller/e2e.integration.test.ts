// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBackgroundServices } from '@/background/background-wiring';
import type { BackgroundServicesDependencies } from '@/background/background-wiring';
import { createBackgroundController } from '@/background/background-controller';
import { createBackgroundSenderPolicy } from '@/background/sender-policy';
import type { EngineHostAdapter } from '@/background/engine/engine-host-adapter';
import type { ModelManager } from '@/background/models/model-manager';
import {
	MODEL_DB_VERSION,
	openDatabase,
	upgradeModelDatabase,
} from '@/background/storage/model-database';
import catalogData from '@/models/catalog.json';
import { createMemoryBus } from '@/shared/transport/testing';
import { createTransport } from '@/shared/transport';
import type { TransportChannel, TransportChannelListener } from '@/shared/transport';
import { createContentController } from '@/content/content-controller';
import { createPageTranslationRuntime } from '@/content/page-translation/controller/content-wiring';
import type { PageTranslationController } from '@/content/page-translation/controller/page-translation-controller';
import { DEFAULT_URL_CHANGE_EVENT_NAME } from '@/content/page-translation/controller/mutation-handler';

const PAGE_BODY = `
<div id="page-root">
	<p id="plain">Plain text paragraph.</p>
	<p id="rich">With <b>bold</b> markup.</p>
</div>
`;

let nextHarnessId = 0;

function flushAsync(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

type RecordedEngineCall = {
	segments: readonly string[];
	html: boolean;
};

type EngineHold = {
	enable: () => void;
	releaseAll: () => void;
	isHeld: () => boolean;
	waitForResult: (release: () => void) => void;
};

type Harness = {
	runtime: PageTranslationController;
	engineCalls: readonly RecordedEngineCall[];
	hold: EngineHold;
	internalClient: ReturnType<typeof createTransport>;
	popupClient: ReturnType<typeof createTransport>;
	setActiveTabId: (tabId: number) => void;
	background: ReturnType<typeof createBackgroundController>;
	doc: Document;
};

function createScriptedAdapter(calls: RecordedEngineCall[], hold: EngineHold): EngineHostAdapter {
	function makeResult(segments: readonly string[]): {
		segments: Array<{ index: number; text: string; sentences: never[] }>;
	} {
		return {
			segments: segments.map((text, index) => ({ index, text: `ES ${text}`, sentences: [] })),
		};
	}

	return {
		initialize: vi.fn(async () => ({ initialized: true, loadedModelIds: [] })),
		dispose: vi.fn(async () => ({ disposed: true })),
		loadModel: vi.fn(async (payload) => ({ modelId: payload.modelId, reused: false })),
		unloadModel: vi.fn(async () => ({ unloaded: false })),
		translate: vi.fn(
			async (
				payload,
			): Promise<{ segments: Array<{ index: number; text: string; sentences: never[] }> }> => {
				calls.push({ segments: payload.segments, html: payload.options?.html === true });

				if (hold.isHeld()) {
					return new Promise((resolve) => {
						hold.waitForResult(() => resolve(makeResult(payload.segments)));
					});
				}

				return makeResult(payload.segments);
			},
		),
		cancelTranslation: vi.fn(async () => ({ cancelled: true })),
		getStatus: vi.fn(async () => ({ status: 'ready' as const, loadedModelIds: ['en-es'] })),
		destroy: vi.fn(async () => {}),
	};
}

function createModelManagerStub(): ModelManager {
	return {
		download: vi.fn(async () => ({ operationId: 'op-1', status: 'accepted' as const })),
		cancelDownload: vi.fn(async () => ({ cancelled: true })),
		deleteModel: vi.fn(async () => ({ modelId: 'en-es', deleted: true })),
		checkModel: vi.fn(async () => ({
			modelId: 'en-es',
			available: true,
			status: 'installed' as const,
		})),
		getOperationStatus: vi.fn(async () => ({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'downloading' as const,
			downloadedBytes: 0,
		})),
		destroy: vi.fn(async () => {}),
	};
}

function createHarness(): Harness {
	const engineCalls: RecordedEngineCall[] = [];
	let held = false;
	const pendingEngineResults: Array<() => void> = [];
	const hold: EngineHold = {
		isHeld: () => held,
		enable: () => {
			held = true;
		},
		releaseAll: () => {
			held = false;

			for (const release of pendingEngineResults.splice(0)) {
				release();
			}
		},
		waitForResult: (release) => {
			pendingEngineResults.push(release);
		},
	};

	const bus = createMemoryBus();
	const databaseName = `e2e-${(nextHarnessId += 1)}`;

	// Content-side channel: joins the bus for Content → Background and exposes
	// a Background → Content entry point emulating tabs.sendMessage.
	const contentListeners = new Set<TransportChannelListener>();
	const busChannel = bus.connect({
		sender: {
			extensionId: browser.runtime.id,
			origin: 'https://page.example',
			url: 'https://page.example/article',
			tabId: 7,
			frameId: 0,
		},
	});

	const contentChannel: TransportChannel & {
		deliverFromBackground: (message: unknown) => Promise<unknown>;
	} = {
		send: busChannel.send,
		onMessage(listener) {
			contentListeners.add(listener);

			return () => {
				contentListeners.delete(listener);
			};
		},
		deliverFromBackground(message) {
			return new Promise((resolve) => {
				const backgroundSender = {
					extensionId: browser.runtime.id,
					origin: new URL(browser.runtime.getURL('/offscreen.html')).origin,
				};

				for (const listener of contentListeners) {
					const respond = (response: unknown): void => resolve(response);

					if (listener(message, backgroundSender, respond) === true) {
						return;
					}
				}

				resolve(undefined);
			});
		},
	};

	let activeTabId = 7;

	const deps: BackgroundServicesDependencies = {
		catalogData,
		openDatabase: () => openDatabase(databaseName, MODEL_DB_VERSION, upgradeModelDatabase),
		createZstdDecoder: () => {
			throw new Error('The page translation harness never downloads models.');
		},
		createEngineAdapter: () => createScriptedAdapter(engineCalls, hold),
		createModelManager: () => createModelManagerStub(),
		translationRestoreSendMessage: (_tabId, message) =>
			contentChannel.deliverFromBackground(message),
		pageTranslationSendMessage: (_tabId, message) => contentChannel.deliverFromBackground(message),
		tabsQuery: async () => [{ id: activeTabId }],
		contentScriptInjector: async () => {},
	};

	const services = createBackgroundServices(deps);
	const background = createBackgroundController({
		channel: bus.connect(),
		registerHandlers: services.registerHandlers,
		onDestroy: services.onDestroy,
		senderPolicy: createBackgroundSenderPolicy(),
	});
	background.start();

	document.body.innerHTML = PAGE_BODY;

	let runtime: PageTranslationController | null = null;
	const content = createContentController({
		channel: contentChannel,
		registerHandlers: (registration) => {
			runtime = createPageTranslationRuntime(registration, (type, payload, options) =>
				content.send(type, payload, options),
			);
		},
	});
	content.start();

	const internalClient = createTransport(
		bus.connect({
			sender: {
				extensionId: browser.runtime.id,
				url: `${new URL(browser.runtime.getURL('/offscreen.html')).origin}/background.js`,
			},
		}),
	);

	const popupOrigin = new URL(browser.runtime.getURL('/popup.html')).origin;
	const popupClient = createTransport(
		bus.connect({
			sender: {
				extensionId: browser.runtime.id,
				origin: popupOrigin,
				url: `${popupOrigin}/popup.html`,
			},
		}),
	);

	return {
		runtime: runtime as unknown as PageTranslationController,
		engineCalls,
		hold,
		internalClient,
		popupClient,
		setActiveTabId: (tabId: number) => {
			activeTabId = tabId;
		},
		background,
		doc: document,
	};
}

describe('page translation end-to-end through the background', () => {
	const liveHarnesses: Harness[] = [];

	beforeEach(() => {
		vi.restoreAllMocks();
	});

	// A live mutation handler of a previous harness would keep observing the
	// shared jsdom document and re-segment the next test's fresh DOM.
	afterEach(async () => {
		for (const harness of liveHarnesses.splice(0)) {
			harness.runtime.dispose();
			harness.internalClient.destroy();
			harness.popupClient.destroy();
			await harness.background.destroy();
		}
	});

	function createTrackedHarness(): Harness {
		const harness = createHarness();
		liveHarnesses.push(harness);
		return harness;
	}

	it('translates text and html segments with the per-format engine flag', async () => {
		const harness = createTrackedHarness();

		harness.runtime.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await flushAsync();

		expect(harness.engineCalls).toHaveLength(2);

		const htmlCall = harness.engineCalls.find((entry) => entry.html);
		const textCall = harness.engineCalls.find((entry) => !entry.html);

		expect(htmlCall).toBeDefined();
		expect(textCall).toBeDefined();
		expect(htmlCall!.segments[0]).toContain('data-glyphlet-ref');
		expect(textCall!.segments[0]).not.toContain('data-glyphlet-ref');

		expect(harness.doc.querySelector('#plain')!.textContent).toBe('ES Plain text paragraph.');
		expect(harness.doc.querySelector('#rich')!.textContent).toBe('ES With bold markup.');
	});

	it('restores through translation.restore addressed by the forwarder', async () => {
		const harness = createTrackedHarness();

		harness.runtime.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await flushAsync();

		await expect(harness.internalClient.send('translation.restore', { tabId: 7 })).resolves.toEqual(
			{ restored: true },
		);

		expect(harness.doc.querySelector('#plain')!.textContent).toBe('Plain text paragraph.');
		expect(harness.doc.querySelector('#rich')!.textContent).toBe('With bold markup.');
	});

	it('never applies a result that arrived after its epoch was invalidated', async () => {
		const harness = createTrackedHarness();

		harness.hold.enable();
		harness.runtime.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await flushAsync();

		expect(harness.engineCalls.length).toBeGreaterThan(0);
		expect(harness.doc.querySelector('#plain')!.textContent).toBe('Plain text paragraph.');

		const restorePromise = harness.internalClient.send('translation.restore', { tabId: 7 });
		await flushAsync();

		harness.hold.releaseAll();
		await flushAsync();

		await expect(restorePromise).resolves.toEqual({ restored: true });
		await flushAsync();

		expect(harness.doc.querySelector('#plain')!.textContent).toBe('Plain text paragraph.');
		expect(harness.doc.querySelector('#rich')!.textContent).toBe('With bold markup.');
	});

	it('re-scans the page after a SPA navigation signal', async () => {
		const harness = createTrackedHarness();

		harness.runtime.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await flushAsync();

		const callsBeforeSpa = harness.engineCalls.length;

		harness.doc.querySelector('#plain')!.textContent = 'Replaced content.';
		harness.doc.defaultView!.history.pushState({}, '', '/spa-page');
		harness.doc.dispatchEvent(new CustomEvent(DEFAULT_URL_CHANGE_EVENT_NAME));
		await flushAsync();

		expect(harness.engineCalls.length).toBeGreaterThan(callsBeforeSpa);
		expect(harness.doc.querySelector('#plain')!.textContent).toBe('ES Replaced content.');
		expect(harness.runtime.snapshot().state).toBe('translated');

		harness.runtime.stop();
	});

	it('denies translation.start for extension-internal senders', async () => {
		const harness = createTrackedHarness();

		await expect(
			harness.internalClient.send('translation.start', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				segmentId: 'seg-1',
				format: 'text',
				generation: 0,
				text: 'Hello',
			}),
		).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
	});

	it('denies translation.start for the popup while allowing the page requests', async () => {
		const harness = createTrackedHarness();

		await expect(
			harness.popupClient.send('translation.start', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				segmentId: 'seg-1',
				format: 'text',
				generation: 0,
				text: 'Hello',
			}),
		).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });

		await expect(harness.popupClient.send('translation.page.state', {})).resolves.toMatchObject({
			tabId: 7,
		});
	});
});

describe('popup-driven page translation end-to-end', () => {
	const liveHarnesses: Harness[] = [];

	beforeEach(() => {
		vi.restoreAllMocks();
	});

	afterEach(async () => {
		document.documentElement.lang = '';

		for (const harness of liveHarnesses.splice(0)) {
			harness.runtime.dispose();
			harness.internalClient.destroy();
			harness.popupClient.destroy();
			await harness.background.destroy();
		}
	});

	function createTrackedHarness(): Harness {
		const harness = createHarness();
		liveHarnesses.push(harness);

		return harness;
	}

	it('lists executable language pairs through catalog.languages', async () => {
		const harness = createTrackedHarness();

		const result = await harness.popupClient.send('catalog.languages', {});

		expect(result.pairs).toContainEqual({ sourceLanguage: 'en', targetLanguage: 'es' });
		expect(result.languages).toContain('en');
		expect(result.languages).toContain('es');
	});

	it('prepares, starts, reports and restores a page translation', async () => {
		document.documentElement.lang = 'en';
		const harness = createTrackedHarness();

		const prepared = await harness.popupClient.send('translation.page.prepare', {
			sourceLanguage: 'auto',
			targetLanguage: 'es',
		});

		expect(prepared).toEqual({ sourceLanguage: 'en', missingModels: [], tabId: 7 });

		const initialState = await harness.popupClient.send('translation.page.state', {});
		expect(initialState.state?.state).toBe('idle');

		const started = await harness.popupClient.send('translation.page.start', {
			sourceLanguage: 'auto',
			targetLanguage: 'es',
		});

		expect(started.started).toBe(true);
		expect(started.tabId).toBe(7);

		await flushAsync();

		const translated = await harness.popupClient.send('translation.page.state', {});

		expect(translated.state?.state).toBe('translated');
		expect(translated.state?.counts.applied).toBe(2);
		expect(harness.doc.querySelector('#plain')!.textContent).toBe('ES Plain text paragraph.');

		const restored = await harness.popupClient.send('translation.page.restore', {});

		expect(restored).toEqual({ restored: true, tabId: 7 });
		expect(harness.doc.querySelector('#plain')!.textContent).toBe('Plain text paragraph.');
	});

	it('cancels a running translation and ignores late results', async () => {
		const harness = createTrackedHarness();

		harness.hold.enable();

		const started = await harness.popupClient.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		expect(started.started).toBe(true);
		await flushAsync();

		const cancelled = await harness.popupClient.send('translation.page.cancel', {});

		expect(cancelled.stopped).toBe(true);

		harness.hold.releaseAll();
		await flushAsync();

		const state = await harness.popupClient.send('translation.page.state', {});

		expect(state.state?.state).toBe('idle');
		expect(harness.doc.querySelector('#plain')!.textContent).toBe('Plain text paragraph.');
	});

	it('reports a tab change instead of acting on a different tab', async () => {
		const harness = createTrackedHarness();

		harness.setActiveTabId(99);

		const result = await harness.popupClient.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			expectedTabId: 7,
		});

		expect(result).toMatchObject({ started: false, reason: 'tab-changed', tabId: 99 });
		expect(harness.engineCalls).toHaveLength(0);
	});

	it('fails with SOURCE_LANGUAGE_UNDETECTED when auto cannot resolve and no language is declared', async () => {
		const harness = createTrackedHarness();

		await expect(
			harness.popupClient.send('translation.page.start', {
				sourceLanguage: 'auto',
				targetLanguage: 'es',
			}),
		).rejects.toMatchObject({ code: 'SOURCE_LANGUAGE_UNDETECTED' });
	});

	it('starts an explicitly chosen source without page language metadata', async () => {
		const harness = createTrackedHarness();

		const started = await harness.popupClient.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		expect(started.started).toBe(true);
	});

	it('rejects an unsupported language pair with a protocol error', async () => {
		const harness = createTrackedHarness();

		await expect(
			harness.popupClient.send('translation.page.start', {
				sourceLanguage: 'en',
				targetLanguage: 'xx',
			}),
		).rejects.toMatchObject({ code: 'UNSUPPORTED_LANGUAGE_PAIR' });
	});

	it('restarts with a changed pair by restoring the previous translation first', async () => {
		const harness = createTrackedHarness();

		await harness.popupClient.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		await flushAsync();

		expect(harness.doc.querySelector('#plain')!.textContent).toBe('ES Plain text paragraph.');

		const restarted = await harness.popupClient.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'de',
		});

		expect(restarted.started).toBe(true);
		await flushAsync();

		const state = await harness.popupClient.send('translation.page.state', {});

		expect(state.state?.targetLanguage).toBe('de');
		expect(state.state?.state).toBe('translated');
	});
});

describe('popup text translation end-to-end through the background', () => {
	const liveHarnesses: Harness[] = [];

	beforeEach(() => {
		vi.restoreAllMocks();
	});

	afterEach(async () => {
		for (const harness of liveHarnesses.splice(0)) {
			harness.runtime.dispose();
			harness.internalClient.destroy();
			harness.popupClient.destroy();
			await harness.background.destroy();
		}
	});

	function createTrackedHarness(): Harness {
		const harness = createHarness();
		liveHarnesses.push(harness);
		return harness;
	}

	async function waitForEngineCall(harness: Harness): Promise<void> {
		for (let attempt = 0; attempt < 50; attempt += 1) {
			if (harness.engineCalls.length > 0) {
				return;
			}

			await flushAsync();
		}

		throw new Error('The engine never received the translation request.');
	}

	it('translates typed text as plain text', async () => {
		const harness = createTrackedHarness();

		const result = await harness.popupClient.send('translation.text.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			text: 'Hello',
		});

		expect(result.translatedText).toBe('ES Hello');
		expect(harness.engineCalls).toEqual([{ segments: ['Hello'], html: false }]);
	});

	it('cancels a superseded request when the replacement start arrives first', async () => {
		const harness = createTrackedHarness();

		harness.hold.enable();

		const first = harness.popupClient.send(
			'translation.text.start',
			{ sourceLanguage: 'en', targetLanguage: 'es', text: 'First' },
			{ requestId: 'req-a' },
		);

		await waitForEngineCall(harness);

		const second = harness.popupClient.send(
			'translation.text.start',
			{ sourceLanguage: 'en', targetLanguage: 'es', text: 'Second' },
			{ requestId: 'req-b' },
		);

		await flushAsync();

		const cancelled = await harness.popupClient.send('translation.text.cancel', {
			targetRequestId: 'req-a',
		});

		expect(cancelled.cancelled).toBe(true);

		harness.hold.releaseAll();

		await expect(first).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
		await expect(second).resolves.toMatchObject({ translatedText: 'ES Second' });
	});

	it('cancels a superseded request when the cancel arrives first', async () => {
		const harness = createTrackedHarness();

		harness.hold.enable();

		const first = harness.popupClient.send(
			'translation.text.start',
			{ sourceLanguage: 'en', targetLanguage: 'es', text: 'First' },
			{ requestId: 'req-a' },
		);

		await waitForEngineCall(harness);

		const cancelled = harness.popupClient.send('translation.text.cancel', {
			targetRequestId: 'req-a',
		});
		const second = harness.popupClient.send(
			'translation.text.start',
			{ sourceLanguage: 'en', targetLanguage: 'es', text: 'Second' },
			{ requestId: 'req-b' },
		);

		await expect(cancelled).resolves.toEqual({ cancelled: true });

		harness.hold.releaseAll();

		await expect(first).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
		await expect(second).resolves.toMatchObject({ translatedText: 'ES Second' });
	});
});
