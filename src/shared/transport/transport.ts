import {
	createErrorResult,
	createEventMessage,
	createProtocolError,
	createRequestMessage,
	createResponseMessage,
	createSuccessResult,
	isRequestType,
	validateEventMessage,
	validateProtocolError,
	validateRequestMessage,
	validateResponseData,
	validateResponseMessage,
} from '@/shared/messaging';
import type {
	EventPayload,
	EventType,
	ProtocolError,
	RequestPayload,
	RequestType,
	ResponseData,
	Result,
	ValidatedEventMessage,
	ValidatedRequestMessage,
} from '@/shared/messaging';
import type { RequestSender } from './sender';

export type TransportChannelListener = (
	message: unknown,
	sender: RequestSender | undefined,
	respond: (response: unknown) => void,
) => boolean | void;

export type TransportChannel = {
	send(message: unknown): Promise<unknown>;
	onMessage(listener: TransportChannelListener): () => void;
};

export type RequestContext = {
	requestId: string;
	sender: RequestSender | undefined;
};

// A policy decides which senders may invoke a request type. When a transport is
// created with a sender policy, a request type without an explicit entry is
// denied: the map is an allowlist, not a denylist. Denied requests are not
// executed and receive no response.
export type SenderPolicy = (sender: RequestSender | undefined) => boolean;

export type SenderPolicyMap = { [T in RequestType]?: SenderPolicy };

export type RequestHandler<T extends RequestType> = (
	payload: RequestPayload<T>,
	context: RequestContext,
) => Promise<ResponseData<T>> | ResponseData<T>;

export type EventListener<T extends EventType> = (payload: EventPayload<T>) => void;

export type TransportSendOptions = {
	timeoutMs?: number | null;
	signal?: AbortSignal;
	requestId?: string;
};

export type DeliveryFailureKind =
	'context-unavailable' | 'response-channel-closed' | 'context-invalidated' | 'unknown';

export type MessagingAdapterId = 'chrome' | 'firefox';

const RETRYABLE_DELIVERY_FAILURE_KINDS: ReadonlySet<DeliveryFailureKind> = new Set([
	'context-unavailable',
	'response-channel-closed',
]);

export class TransportDeliveryError extends Error {
	readonly kind: DeliveryFailureKind;
	readonly browser: MessagingAdapterId;

	constructor(browser: MessagingAdapterId, kind: DeliveryFailureKind, cause: unknown) {
		super(describeTransportFailure(cause));
		this.name = 'TransportDeliveryError';
		this.kind = kind;
		this.browser = browser;
	}
}

export function toTransportError(cause: unknown): ProtocolError {
	const message = describeTransportFailure(cause);

	if (!(cause instanceof TransportDeliveryError)) {
		return createProtocolError('TRANSPORT_ERROR', message);
	}

	return createProtocolError('TRANSPORT_ERROR', message, {
		retryable: RETRYABLE_DELIVERY_FAILURE_KINDS.has(cause.kind),
		details: { failureKind: cause.kind },
	});
}

export function createRequestCancelledError(): ProtocolError {
	return createProtocolError(
		'REQUEST_CANCELLED',
		'Request was cancelled before a response was received.',
	);
}

function describeTransportFailure(cause: unknown): string {
	if (cause instanceof Error && cause.message.length > 0) {
		return `Message delivery failed: ${cause.message}`;
	}

	if (typeof cause === 'string' && cause.length > 0) {
		return `Message delivery failed: ${cause}`;
	}

	return 'Message delivery failed.';
}

export const DEFAULT_REQUEST_TIMEOUTS_MS: { [T in RequestType]: number | null } = {
	'translation.start': 300_000,
	'translation.cancel': 5_000,
	'translation.text.start': 300_000,
	'translation.text.cancel': 5_000,
	'translation.restore': 30_000,
	'translation.resolveSource': 5_000,
	'translation.startPage': 10_000,
	'translation.stateQuery': 10_000,
	'translation.stopPage': 10_000,
	'translation.page.start': 30_000,
	'translation.page.prepare': 15_000,
	'translation.page.state': 10_000,
	'translation.page.cancel': 10_000,
	'translation.page.cancelDownload': 10_000,
	'translation.page.restore': 30_000,
	'translation.page.download': 15_000,
	'translation.page.downloadStatus': 5_000,
	'translation.page.hello': 5_000,
	'translation.page.frames.sync': 5_000,
	'translation.page.controlState': 10_000,
	'translation.page.control': 10_000,
	'translation.page.runtimeControlState': 10_000,
	'translation.page.runtimeControl': 10_000,
	'ui.page.sync': 30_000,
	'ui.page.teardown': 10_000,
	'elementRule.list': 5_000,
	'elementRule.sites': 5_000,
	'elementRule.save': 10_000,
	'elementRule.toggle': 10_000,
	'elementRule.remove': 10_000,
	'ui.elementPicker.start': 10_000,
	'ui.elementPicker.stop': 5_000,
	'elementPicker.run': 10_000,
	'ui.elementRule.preview': 5_000,
	'elementRule.preview': 5_000,
	'elementPicker.capture': 10_000,
	'catalog.languages': 5_000,
	'catalog.pairStatuses': 10_000,
	'catalog.modelInfo': 5_000,
	'dictionary.state': 5_000,
	'dictionary.rule.list': 5_000,
	'dictionary.rule.save': 10_000,
	'dictionary.rule.delete': 10_000,
	'dictionary.set.toggle': 10_000,
	'dictionary.user.list': 5_000,
	'dictionary.user.create': 10_000,
	'dictionary.user.delete': 10_000,
	'dictionary.user.toggle': 10_000,
	'dictionary.user.word.add': 10_000,
	'dictionary.user.word.update': 10_000,
	'dictionary.user.word.delete': 10_000,
	'model.check': 5_000,
	'model.download': null,
	'model.cancelDownload': 5_000,
	'model.delete': 10_000,
	'model.deletePair': 30_000,
	'model.cancelPairDownload': 10_000,
	'model.operation.status': 5_000,
	'engine.initialize': 60_000,
	'engine.dispose': 10_000,
	'engine.status': 5_000,
	'engine.loadModel': 120_000,
	'engine.unloadModel': 15_000,
	'engine.translate': 60_000,
	'engine.cancelTranslation': 5_000,
	'zstd.push': 10_000,
	'zstd.close': 5_000,
};

export type Transport = {
	send: <T extends RequestType>(
		type: T,
		payload: RequestPayload<T>,
		options?: TransportSendOptions,
	) => Promise<ResponseData<T>>;
	publish: <T extends EventType>(type: T, payload: EventPayload<T>) => Promise<void>;
	onRequest: <T extends RequestType>(type: T, handler: RequestHandler<T>) => () => void;
	onEvent: <T extends EventType>(type: T, listener: EventListener<T>) => () => void;
	destroy: () => void;
};

export type TransportOptions = {
	senderPolicy?: SenderPolicyMap;
};

type PendingRequest = {
	type: RequestType;
	signal: AbortSignal | null;
	timeoutId: ReturnType<typeof setTimeout> | null;
	abortListener: (() => void) | null;
	settle: (result: Result<unknown>) => void;
};

export function createTransport(
	channel: TransportChannel,
	options: TransportOptions = {},
): Transport {
	const requestHandlers = new Map<RequestType, unknown>();
	const eventListeners = new Map<EventType, Set<EventListener<EventType>>>();
	const pendingRequests = new Map<string, PendingRequest>();
	const senderPolicy = options.senderPolicy;
	let destroyed = false;

	const removeChannelListener = channel.onMessage(dispatchMessage);

	function send<T extends RequestType>(
		type: T,
		payload: RequestPayload<T>,
		options: TransportSendOptions = {},
	): Promise<ResponseData<T>> {
		if (destroyed) {
			return Promise.reject(createTransportDestroyedError());
		}

		if (options.signal?.aborted) {
			return Promise.reject(createRequestCancelledError());
		}

		const requestMessage = createRequestMessage(type, payload, options.requestId);

		return new Promise<ResponseData<T>>((resolve, reject) => {
			const settle = (result: Result<unknown>): void => {
				if (result.success) {
					resolve(result.data as ResponseData<T>);
				} else {
					reject(result.error);
				}
			};

			if (pendingRequests.has(requestMessage.requestId)) {
				reject(
					createProtocolError(
						'INTERNAL_ERROR',
						`A pending request with id "${requestMessage.requestId}" already exists.`,
					),
				);
				return;
			}

			registerPendingRequest(type, requestMessage.requestId, settle, options);

			channel.send(requestMessage).then(
				(response) => handleChannelResponse(requestMessage.requestId, response),
				(cause) => {
					completePendingRequest(
						requestMessage.requestId,
						createErrorResult(toTransportError(cause)),
					);
				},
			);
		});
	}

	function publish<T extends EventType>(type: T, payload: EventPayload<T>): Promise<void> {
		if (destroyed) {
			return Promise.reject(createTransportDestroyedError());
		}

		const eventMessage = createEventMessage(type, payload);

		return channel.send(eventMessage).then(
			() => undefined,
			() => undefined,
		);
	}

	function onRequest<T extends RequestType>(type: T, handler: RequestHandler<T>): () => void {
		assertNotDestroyed();

		if (requestHandlers.has(type)) {
			throw new Error(`A request handler for "${type}" is already registered.`);
		}

		requestHandlers.set(type, handler);

		return () => {
			if (requestHandlers.get(type) === handler) {
				requestHandlers.delete(type);
			}
		};
	}

	function onEvent<T extends EventType>(type: T, listener: EventListener<T>): () => void {
		assertNotDestroyed();

		const listeners = eventListeners.get(type) ?? new Set<EventListener<EventType>>();
		const storedListener = listener as EventListener<EventType>;
		listeners.add(storedListener);
		eventListeners.set(type, listeners);

		return () => {
			listeners.delete(storedListener);

			if (listeners.size === 0) {
				eventListeners.delete(type);
			}
		};
	}

	function destroy(): void {
		if (destroyed) {
			return;
		}

		destroyed = true;
		removeChannelListener();

		for (const requestId of [...pendingRequests.keys()]) {
			completePendingRequest(
				requestId,
				createErrorResult(createProtocolError('REQUEST_CANCELLED', 'Transport was destroyed.')),
			);
		}

		requestHandlers.clear();
		eventListeners.clear();
	}

	function assertNotDestroyed(): void {
		if (destroyed) {
			throw new Error('Transport has been destroyed.');
		}
	}

	function registerPendingRequest(
		type: RequestType,
		requestId: string,
		settle: (result: Result<unknown>) => void,
		options: TransportSendOptions,
	): void {
		const timeoutMs =
			options.timeoutMs !== undefined ? options.timeoutMs : DEFAULT_REQUEST_TIMEOUTS_MS[type];

		const pending: PendingRequest = {
			type,
			signal: options.signal ?? null,
			timeoutId: null,
			abortListener: null,
			settle,
		};

		if (timeoutMs !== null) {
			pending.timeoutId = setTimeout(() => {
				completePendingRequest(
					requestId,
					createErrorResult(
						createProtocolError(
							'REQUEST_TIMEOUT',
							`Request "${type}" timed out after ${timeoutMs} ms.`,
						),
					),
				);
			}, timeoutMs);
		}

		if (pending.signal) {
			pending.abortListener = () => {
				completePendingRequest(requestId, createErrorResult(createRequestCancelledError()));
			};

			pending.signal.addEventListener('abort', pending.abortListener, { once: true });
		}

		pendingRequests.set(requestId, pending);
	}

	function completePendingRequest(requestId: string, result: Result<unknown>): void {
		const pending = pendingRequests.get(requestId);

		if (!pending) {
			return;
		}

		pendingRequests.delete(requestId);

		if (pending.timeoutId !== null) {
			clearTimeout(pending.timeoutId);
		}

		if (pending.signal && pending.abortListener) {
			pending.signal.removeEventListener('abort', pending.abortListener);
		}

		pending.settle(result);
	}

	function handleChannelResponse(requestId: string, response: unknown): void {
		if (!isRecord(response) || response.requestId !== requestId) {
			completePendingRequest(
				requestId,
				createErrorResult(
					createProtocolError('TRANSPORT_ERROR', 'Received no response for the request.'),
				),
			);
			return;
		}

		handleResponseMessage(response);
	}

	function dispatchMessage(
		message: unknown,
		sender: RequestSender | undefined,
		respond: (response: unknown) => void,
	): boolean | void {
		if (!isRecord(message)) {
			return false;
		}

		if (message.type === 'response') {
			handleResponseMessage(message);
			return false;
		}

		if (isNonEmptyString(message.eventId)) {
			handleEventMessage(message);
			return false;
		}

		return handleRequestMessage(message, sender, respond);
	}

	function handleResponseMessage(rawResponse: Record<string, unknown>): void {
		if (!isNonEmptyString(rawResponse.requestId)) {
			return;
		}

		const pending = pendingRequests.get(rawResponse.requestId);

		if (!pending) {
			return;
		}

		const validated = validateResponseMessage(rawResponse);

		if (!validated.success) {
			completePendingRequest(rawResponse.requestId, createErrorResult(validated.error));
			return;
		}

		if (validated.data.payload.success) {
			completePendingRequest(
				rawResponse.requestId,
				validateResponseData(pending.type, validated.data.payload.data),
			);
		} else {
			completePendingRequest(rawResponse.requestId, validated.data.payload);
		}
	}

	function handleEventMessage(rawMessage: Record<string, unknown>): void {
		const validated = validateEventMessage(rawMessage);

		if (!validated.success) {
			return;
		}

		dispatchEventMessage(validated.data);
	}

	function dispatchEventMessage(validated: ValidatedEventMessage): void {
		const listeners = eventListeners.get(validated.type);

		if (!listeners) {
			return;
		}

		for (const listener of [...listeners]) {
			try {
				listener(validated.payload);
			} catch {}
		}
	}

	function handleRequestMessage(
		rawMessage: Record<string, unknown>,
		sender: RequestSender | undefined,
		respond: (response: unknown) => void,
	): boolean | void {
		if (senderPolicy && !isSenderPermitted(senderPolicy, rawMessage.type, sender)) {
			return false;
		}

		const validated = validateRequestMessage(rawMessage);

		if (!validated.success) {
			if (!isNonEmptyString(rawMessage.requestId)) {
				return false;
			}

			respond(createResponseMessage(rawMessage.requestId, createErrorResult(validated.error)));
			return true;
		}

		// The handler is stored under the validated request type, so the payload
		// accepted by the handler is exactly the validated payload. TypeScript
		// cannot verify this correlation through the Map lookup.
		const handler = requestHandlers.get(validated.data.type) as
			RequestHandler<RequestType> | undefined;

		if (!handler) {
			return false;
		}

		void invokeRequestHandler(validated.data, handler, respond, sender);
		return true;
	}

	async function invokeRequestHandler(
		message: ValidatedRequestMessage,
		handler: RequestHandler<RequestType>,
		respond: (response: unknown) => void,
		sender: RequestSender | undefined,
	): Promise<void> {
		try {
			const data = await handler(message.payload, { requestId: message.requestId, sender });

			respond(createResponseMessage(message.requestId, createSuccessResult(data)));
		} catch (error) {
			respond(createResponseMessage(message.requestId, createErrorResult(toHandlerError(error))));
		}
	}

	return {
		send,
		publish,
		onRequest,
		onEvent,
		destroy,
	};
}

function toHandlerError(error: unknown): ProtocolError {
	const validated = validateProtocolError(error);

	if (validated.success) {
		return validated.data;
	}

	return createProtocolError('INTERNAL_ERROR', 'Request handling failed with an unexpected error.');
}

function isSenderPermitted(
	senderPolicy: SenderPolicyMap,
	rawType: unknown,
	sender: RequestSender | undefined,
): boolean {
	if (typeof rawType !== 'string' || !isRequestType(rawType)) {
		return true;
	}

	const policy = senderPolicy[rawType];

	return policy !== undefined && policy(sender);
}

function createTransportDestroyedError(): ProtocolError {
	return createProtocolError('TRANSPORT_ERROR', 'Transport has been destroyed.');
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}
