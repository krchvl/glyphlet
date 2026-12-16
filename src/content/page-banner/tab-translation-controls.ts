import type { ContentController } from '../content-controller';
import type { PageTranslationRuntime } from '../page-translation/controller/content-wiring';

export function createTabTranslationControls(
	local: PageTranslationRuntime,
	send: ContentController['send'],
	sessionId: string,
) {
	let snapshot = local.snapshot();
	let revision = 0;

	async function refresh() {
		const captured = revision;
		const result = await send('translation.page.state', { sessionId });

		if (captured === revision && result.state) snapshot = result.state;
	}

	return {
		snapshot: () => snapshot,
		refresh,
		async stop() {
			revision += 1;
			await send('translation.page.cancel', { sessionId });
			await refresh();
		},
		async restore() {
			revision += 1;
			const result = await send('translation.page.restore', { sessionId });
			await refresh();
			return { restored: result.restored };
		},
		dispose: () => {
			revision += 1;
			local.dispose();
		},
	};
}
