import { createProtocolError } from '@/shared/messaging';
import type { EventType, RequestPayload, RequestType, ResponseData } from '@/shared/messaging';
import {
	createDeliveryRecovery,
	DEFAULT_REQUEST_TIMEOUTS_MS,
	createRuntimeChannel,
	createTransport,
} from '@/shared/transport';
import type {
	DeliveryRetryPolicy,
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

export type ContentRecoveryOptions = {
	policy?: DeliveryRetryPolicy;
	retryableTypes?: ReadonlySet<RequestType>;
};

export type ContentControllerOptions = {
	channel?: TransportChannel;
	registerHandlers?: (controller: Pick<ContentController, 'registerHandler' | 'onEvent'>) => void;
	recovery?: ContentRecoveryOptions;
};

const DEFAULT_RETRY_POLICY: DeliveryRetryPolicy = {
	maxAttempts: 3,
	initialDelayMs: 250,
	maxDelayMs: 2000,
};

const DEFAULT_RETRYABLE_REQUEST_TYPES: ReadonlySet<RequestType> = new Set<RequestType>([
	'model.check',
	'model.operation.status',
	'engine.status',
]);

export function createContentController(options: ContentControllerOptions = {}): ContentController {
	let transport: Transport | null = null;

	const recovery = createDeliveryRecovery(options.recovery?.policy ?? DEFAULT_RETRY_POLICY);
	const retryableTypes = options.recovery?.retryableTypes ?? DEFAULT_RETRYABLE_REQUEST_TYPES;

	function start(): void {
		if (transport) {
			return;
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
		recovery.cancelAll();
		transport?.destroy();
		transport = null;
	}

	function send<T extends RequestType>(
		type: T,
		payload: RequestPayload<T>,
		sendOptions?: TransportSendOptions,
	): Promise<ResponseData<T>> {
		const currentTransport = transport;

		if (!currentTransport) {
			return Promise.reject(
				createProtocolError('TRANSPORT_ERROR', 'Content controller is not running.'),
			);
		}

		if (!retryableTypes.has(type)) {
			return currentTransport.send(type, payload, sendOptions);
		}

		const timeoutMs =
			sendOptions?.timeoutMs !== undefined
				? sendOptions.timeoutMs
				: DEFAULT_REQUEST_TIMEOUTS_MS[type];

		return recovery.run(
			(attemptTimeoutMs) =>
				currentTransport.send(type, payload, { ...sendOptions, timeoutMs: attemptTimeoutMs }),
			{ timeoutMs, signal: sendOptions?.signal },
		);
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
