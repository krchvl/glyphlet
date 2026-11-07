import type {
	EventPayload,
	EventType,
	RequestPayload,
	RequestType,
	ResponseData,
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
