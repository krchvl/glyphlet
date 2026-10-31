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
			throw new Error('Background controller has already been started.');
		}

		const nextRouter = createMessageRouter({ channel: options.channel });

		try {
			options.registerHandlers?.(nextRouter);
		} catch (error) {
			nextRouter.destroy();
			throw error;
		}

		router = nextRouter;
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
