import type { TransportChannel } from '@/shared/transport';

import { createMessageRouter } from './message-router';
import type { MessageRouter } from './message-router';

export type BackgroundController = {
	start: () => void;
	destroy: () => void;
};

export type BackgroundControllerOptions = {
	channel?: TransportChannel;
	registerHandlers?: (router: MessageRouter) => void;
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

	function destroy(): void {
		router?.destroy();
		router = null;
	}

	return {
		start,
		destroy,
	};
}
