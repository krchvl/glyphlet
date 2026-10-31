import { createProtocolError } from '@/shared/messaging';
import type { EventType, RequestPayload, RequestType, ResponseData } from '@/shared/messaging';
import { createRuntimeChannel, createTransport } from '@/shared/transport';
import type {
	EventListener,
	RequestHandler,
	Transport,
	TransportChannel,
	TransportSendOptions,
} from '@/shared/transport';

export type ContentController = {
	start: () => void;
	destroy: () => void;
	send: <T extends RequestType>(
		type: T,
		payload: RequestPayload<T>,
		options?: TransportSendOptions,
	) => Promise<ResponseData<T>>;
	registerHandler: <T extends RequestType>(type: T, handler: RequestHandler<T>) => () => void;
	onEvent: <T extends EventType>(type: T, listener: EventListener<T>) => () => void;
};

export type ContentControllerOptions = {
	channel?: TransportChannel;
	registerHandlers?: (controller: Pick<ContentController, 'registerHandler' | 'onEvent'>) => void;
};

export function createContentController(options: ContentControllerOptions = {}): ContentController {
	let transport: Transport | null = null;

	function start(): void {
		if (transport) {
			throw new Error('Content controller has already been started.');
		}

		const nextTransport = createTransport(options.channel ?? createRuntimeChannel());
		transport = nextTransport;

		try {
			options.registerHandlers?.(controller);
		} catch (error) {
			transport = null;
			nextTransport.destroy();
			throw error;
		}
	}

	function destroy(): void {
		transport?.destroy();
		transport = null;
	}

	function send<T extends RequestType>(
		type: T,
		payload: RequestPayload<T>,
		sendOptions?: TransportSendOptions,
	): Promise<ResponseData<T>> {
		if (!transport) {
			return Promise.reject(
				createProtocolError('TRANSPORT_ERROR', 'Content controller is not running.'),
			);
		}

		return transport.send(type, payload, sendOptions);
	}

	function registerHandler<T extends RequestType>(type: T, handler: RequestHandler<T>): () => void {
		return requireRunningTransport().onRequest(type, handler);
	}

	function onEvent<T extends EventType>(type: T, listener: EventListener<T>): () => void {
		return requireRunningTransport().onEvent(type, listener);
	}

	function requireRunningTransport(): Transport {
		if (!transport) {
			throw new Error('Content controller is not running.');
		}

		return transport;
	}

	const controller: ContentController = {
		start,
		destroy,
		send,
		registerHandler,
		onEvent,
	};

	return controller;
}
