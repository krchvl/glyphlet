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

	function start(): void {
		if (router) {
			return;
		}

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

	async function destroy(): Promise<void> {
		const currentRouter = router;

		if (!currentRouter) {
			return;
		}

		router = null;
		currentRouter.destroy();

		await options.onDestroy?.();
	}

	return {
		start,
		destroy,
	};
}
