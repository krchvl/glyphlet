import type {
	EventPayload,
	EventType,
	RequestPayload,
	RequestType,
	ResponseData,
} from '@/shared/messaging';

export type TransportChannelListener = (
	message: unknown,
	respond: (response: unknown) => void,
) => boolean | void;

export type TransportChannel = {
	send(message: unknown): Promise<unknown>;
	onMessage(listener: TransportChannelListener): () => void;
};

export type RequestContext = {
	// The envelope requestId of the incoming request, unique per sending transport.
	// Handlers that start long-running work correlated by identity (e.g. a
	// translation started by translation.start and cancelled by translation.cancel)
	// read it from here instead of duplicating it into the payload (protocol.md §3.2).
	requestId: string;
};

export type RequestHandler<T extends RequestType> = (
	payload: RequestPayload<T>,
	context: RequestContext,
) => Promise<ResponseData<T>> | ResponseData<T>;

export type EventListener<T extends EventType> = (payload: EventPayload<T>) => void;

export type TransportSendOptions = {
	timeoutMs?: number | null;
	signal?: AbortSignal;
	// Overrides the generated envelope requestId. Used when the receiver must
	// correlate this request with an earlier one by identity — e.g. engine.translate
	// carries the translation.start requestId so translation.cancel can target the
	// worker-side operation (protocol.md §9). The value must be unique within the
	// sending transport's pending requests.
	requestId?: string;
};

export type DeliveryFailureKind =
	'context-unavailable' | 'response-channel-closed' | 'context-invalidated' | 'unknown';

export type MessagingAdapterId = 'chrome' | 'firefox';
