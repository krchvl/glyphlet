import type { ContentController } from '../content-controller';
import type { PageTranslationRuntime } from '../page-translation/controller/content-wiring';

export type TabTranslationControls = ReturnType<typeof createTabTranslationControls>;

export function createTabTranslationControls(
	local: Pick<PageTranslationRuntime, 'snapshot' | 'dispose'>,
	send: ContentController['send'],
	sessionId: string,
) {
	let snapshot = local.snapshot();
	let revision = 0;
	let disposed = false;
	let refreshing: { revision: number; task: Promise<void> } | undefined;

	async function refresh() {
		if (disposed) return;
		if (refreshing?.revision === revision) return refreshing.task;

		const captured = revision;
		const task = send('translation.page.state', { sessionId }).then((result) => {
			if (captured === revision && result.state) snapshot = result.state;
		});
		refreshing = { revision: captured, task };

		try {
			await task;
		} finally {
			if (refreshing?.task === task) refreshing = undefined;
		}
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
			disposed = true;
			revision += 1;
			local.dispose();
		},
	};
}
