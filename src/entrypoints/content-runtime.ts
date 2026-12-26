import { createTabTranslationControls } from '@/content/page-control/tab-translation-controls';
import { createContentController } from '@/content/content-controller';
import type { ContentController } from '@/content/content-controller';
import { DEFAULT_HOOK_TEARDOWN_EVENT_NAME } from '@/content/page-translation/controller/mutation-handler';
import type { PageTranslationRuntime } from '@/content/page-translation/controller/content-wiring';
import { createPageTranslationRuntime } from '@/content/page-translation/controller/content-wiring';
import { createPageCoordinator } from '@/content/page-control/page-coordinator';
import type { PageCoordinator } from '@/content/page-control/page-coordinator';
import { createProtocolError } from '@/shared/messaging';
import { createBannerPreferencesStore } from '@/shared/page-preferences-store';
import { installPageLifecycle } from '@/content/page-control/page-lifecycle';

type GuardedWindow = Window & {
	__glyphletRuntimeInstalled?: boolean;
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

	const sessionId = crypto.randomUUID();
	let content: ContentController | null = null;
	let documentRuntime: PageTranslationRuntime | null = null;
	let integration: PageCoordinator | null = null;
	let removePageLifecycle: (() => void) | null = null;
	let destroyed = false;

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
					registration.registerHandler('ui.page.teardown', (payload) => {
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

				integration = createPageCoordinator({
					send,
					runtime: createTabTranslationControls(runtime, send, sessionId),
					preferences: createBannerPreferencesStore(),
					sessionId,
					onDisposed: scheduleDestruction,
				});

				const assertSession = (expected: string) => {
					if (expected !== sessionId) {
						throw createProtocolError('STALE_DOCUMENT_SESSION', 'The page document changed.');
					}
				};

				// The picker runs in the document the popup is acting on; a command
				// for another document session is refused before it can cancel
				// someone else's picker.
				registration.registerHandler('elementPicker.run', (payload) => {
					assertSession(payload.sessionId);

					if (payload.action === 'start') {
						documentRuntime!.picker.start();
					} else {
						documentRuntime!.picker.stop();
					}

					return { active: documentRuntime!.picker.isActive() };
				});

				// Pointing at a stored rule in the popup outlines its elements here,
				// so the user can see what the rule covers without leaving the popup.
				registration.registerHandler('elementRule.preview', (payload) => {
					assertSession(payload.sessionId);
					documentRuntime!.picker.preview(payload.selector);

					return { previewing: payload.selector.trim() !== '' };
				});

				registration.registerHandler('translation.page.runtimeControlState', async (payload) => {
					assertSession(payload.sessionId);
					return { control: await integration!.state() };
				});
				registration.registerHandler('translation.page.runtimeControl', async (payload) => {
					assertSession(payload.sessionId);
					return { control: await integration!.command(payload) };
				});
				registration.registerHandler(
					'ui.page.teardown',
					async () =>
						(await integration?.teardown()) ?? {
							disposed: true,
							restoration: 'restored' as const,
						},
				);
			},
		});
		content.start();
		if (window === window.top) integration!.start();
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
});
