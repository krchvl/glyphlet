import type { RequestType } from '@/shared/messaging';
import { createRuntimeChannel, createTransport } from '@/shared/transport';
import type { RequestHandler, TransportChannel } from '@/shared/transport';

export type MessageRouter = {
	registerHandler: <T extends RequestType>(type: T, handler: RequestHandler<T>) => () => void;
	destroy: () => void;
};

export type MessageRouterOptions = {
	channel?: TransportChannel;
};

export function createMessageRouter(options: MessageRouterOptions = {}): MessageRouter {
	const transport = createTransport(options.channel ?? createRuntimeChannel());
	let destroyed = false;

	function registerHandler<T extends RequestType>(type: T, handler: RequestHandler<T>): () => void {
		if (destroyed) {
			throw new Error('MessageRouter has been destroyed.');
		}

		return transport.onRequest(type, handler);
	}

	function destroy(): void {
		if (destroyed) {
			return;
		}

		destroyed = true;
		transport.destroy();
	}

	return {
		registerHandler,
		destroy,
	};
}
