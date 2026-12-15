import { createTabTranslationControls } from '@/content/page-banner/tab-translation-controls';
import { createContentController } from '@/content/content-controller';
import type { ContentController } from '@/content/content-controller';
import { DEFAULT_HOOK_TEARDOWN_EVENT_NAME } from '@/content/page-translation/controller/mutation-handler';
import type { PageTranslationRuntime } from '@/content/page-translation/controller/content-wiring';
import { createPageTranslationRuntime } from '@/content/page-translation/controller/content-wiring';
import { createBannerIntegration } from '@/content/page-banner/banner-integration';
import type { BannerIntegration, BannerStartMode } from '@/content/page-banner/banner-integration';
import { createBannerPreferencesStore } from '@/content/page-banner/preferences-store';
import { installPageLifecycle } from '@/content/page-banner/page-lifecycle';

type GuardedWindow = Window & {
	__glyphletRuntimeInstalled?: boolean;
	__glyphletBannerMode?: string;
};

// The isolated-world runtime for page translation. The background injects it
// on demand and on navigation after the user grants page access; static
// manifest content scripts are deliberately not used.
export default defineUnlistedScript(() => {
	const guarded = window as GuardedWindow;

	if (guarded.__glyphletRuntimeInstalled) {
		return;
	}

	guarded.__glyphletRuntimeInstalled = true;

	const mode: BannerStartMode = guarded.__glyphletBannerMode === 'manual' ? 'manual' : 'automatic';

	delete guarded.__glyphletBannerMode;

	const sessionId = crypto.randomUUID();
	let content: ContentController | null = null;
	let documentRuntime: PageTranslationRuntime | null = null;
	let integration: BannerIntegration | null = null;
	let removePageLifecycle: (() => void) | null = null;
	let destroyed = false;

	const getIntegration = (): BannerIntegration | null => integration;

	const destroyRuntime = () => {
		if (destroyed) {
			return;
		}

		destroyed = true;

		removePageLifecycle?.();
		removePageLifecycle = null;

		integration?.dispose();
		integration = null;
		documentRuntime?.dispose();
		documentRuntime = null;
		content?.destroy();
		content = null;

		// The runtime is fully destroyed: the MAIN-world history hook no longer
		// serves a listener and restores the wrapped history methods.
		document.dispatchEvent(new CustomEvent(DEFAULT_HOOK_TEARDOWN_EVENT_NAME));

		delete guarded.__glyphletRuntimeInstalled;
	};

	const scheduleDestruction = () => {
		window.setTimeout(destroyRuntime, 0);
	};

	try {
		content = createContentController({
			registerHandlers: (registration) => {
				// Sends happen after start(): the closure reads the controller
				// once registration has completed.
				const send: ContentController['send'] = (type, payload, options) =>
					content!.send(type, payload, options);
				const runtime = createPageTranslationRuntime(registration, send, sessionId);
				documentRuntime = runtime;

				if (window !== window.top) {
					registration.registerHandler('ui.banner.teardown', (payload) => {
						runtime.guardCommand(payload.sessionId, payload.translationGeneration);
						runtime.cancel();
						const result = runtime.restore();
						if (result.restored) {
							window.setTimeout(() => {
								try {
									runtime.guardCommand(payload.sessionId, payload.translationGeneration);
									destroyRuntime();
								} catch {
									return;
								}
							}, 0);
						}
						return {
							disposed: result.restored,
							restoration: result.restored ? ('restored' as const) : ('partial' as const),
						};
					});
					return;
				}

				integration = createBannerIntegration({
					send,
					runtime: createTabTranslationControls(runtime, send, sessionId),
					preferences: createBannerPreferencesStore(),
					sessionId,
					mode,
					onDisposed: scheduleDestruction,
				});

				registration.registerHandler('ui.banner.reveal', async () => ({
					shown: (await integration?.reveal()) ?? false,
				}));
				registration.registerHandler(
					'ui.banner.teardown',
					async () =>
						(await integration?.teardown()) ?? {
							disposed: true,
							restoration: 'restored' as const,
						},
				);
			},
		});
		content.start();
	} catch (error) {
		destroyRuntime();
		throw error;
	}

	removePageLifecycle = installPageLifecycle({
		view: window,
		sendHello: () =>
			content?.send('translation.page.hello', { sessionId }).catch(() => undefined) ??
			Promise.resolve(),
		dispose: destroyRuntime,
		suspend: () => documentRuntime?.cancel(),
	});

	void content.send('translation.page.hello', { sessionId }).catch(() => undefined);

	if (mode === 'automatic') {
		void getIntegration()
			?.initializeAutoShow()
			.catch(() => undefined);
	}
});
