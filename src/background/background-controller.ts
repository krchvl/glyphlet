import type { TransportChannel } from '@/shared/transport';

import { createMessageRouter } from './message-router';
import type { MessageRouter } from './message-router';

export type BackgroundController = {
	start: () => void;
	destroy: () => Promise<void>;
};

export type BackgroundControllerOptions = {
	channel?: TransportChannel;
	registerHandlers?: (router: MessageRouter) => void;
	onDestroy?: () => void | Promise<void>;
};

export function createBackgroundController(
	options: BackgroundControllerOptions = {},
): BackgroundController {
	let router: MessageRouter | null = null;
	let destroyPromise: Promise<void> | null = null;

	function start(): void {
		if (router) {
			return;
		}

		destroyPromise = null;

		const nextRouter = createMessageRouter({ channel: options.channel });
		router = nextRouter;

		try {
			options.registerHandlers?.(nextRouter);
		} catch (error) {
			router = null;
			nextRouter.destroy();
			throw error;
		}
	}

	function destroy(): Promise<void> {
		if (!destroyPromise) {
			const currentRouter = router;
			router = null;

			destroyPromise = (async () => {
				currentRouter?.destroy();

				if (currentRouter) {
					await options.onDestroy?.();
				}
			})();
		}

		return destroyPromise;
	}

	return {
		start,
		destroy,
	};
}
