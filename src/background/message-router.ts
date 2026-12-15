import type { EventType, EventPayload, RequestType } from '@/shared/messaging';
import { createRuntimeChannel, createTransport } from '@/shared/transport';
import type { RequestHandler, SenderPolicyMap, TransportChannel } from '@/shared/transport';

export type MessageRouter = {
	registerHandler: <T extends RequestType>(type: T, handler: RequestHandler<T>) => () => void;
	publish: <T extends EventType>(type: T, payload: EventPayload<T>) => Promise<void>;
	// What this router actually serves: a handler without a sender policy is denied, so a caller
	// can check that everything registered here is covered by one.
	registeredTypes: () => readonly RequestType[];
	destroy: () => void;
};

export type MessageRouterOptions = {
	channel?: TransportChannel;
	senderPolicy: SenderPolicyMap;
};

export function createMessageRouter(options: MessageRouterOptions): MessageRouter {
	const transport = createTransport(options.channel ?? createRuntimeChannel(), {
		senderPolicy: options.senderPolicy,
	});
	let destroyed = false;
	const registered = new Set<RequestType>();

	function registerHandler<T extends RequestType>(type: T, handler: RequestHandler<T>): () => void {
		if (destroyed) {
			throw new Error('MessageRouter has been destroyed.');
		}

		registered.add(type);

		return transport.onRequest(type, handler);
	}

	async function publish<T extends EventType>(type: T, payload: EventPayload<T>): Promise<void> {
		if (destroyed) {
			throw new Error('MessageRouter has been destroyed.');
		}

		await transport.publish(type, payload);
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
		publish,
		registeredTypes: () => [...registered],
		destroy,
	};
}
