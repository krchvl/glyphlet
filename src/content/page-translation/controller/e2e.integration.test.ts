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

	return {
		runtime: runtime as unknown as PageTranslationController,
		engineCalls,
		hold,
		internalClient,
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
});
