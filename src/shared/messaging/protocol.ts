import type {
	EventPayload,
	EventType,
	RequestPayload,
	RequestType,
	ResponseData,
} from './messages';

export const ERROR_CODES = [
	'INVALID_MESSAGE',
	'UNSUPPORTED_PROTOCOL_VERSION',
	'UNKNOWN_MESSAGE_TYPE',
	'INVALID_PAYLOAD',
	'REQUEST_TIMEOUT',
	'REQUEST_CANCELLED',
	'TRANSPORT_ERROR',
	'ENGINE_NOT_READY',
	'ENGINE_INITIALIZATION_FAILED',
	'ENGINE_DISPOSED',
	'MODEL_NOT_FOUND',
	'MODEL_DOWNLOAD_FAILED',
	'MODEL_VERIFICATION_FAILED',
	'MODEL_LOAD_FAILED',
	'UNSUPPORTED_LANGUAGE_PAIR',
	'UNSUPPORTED_ROUTE',
	'TRANSLATION_FAILED',
	'SOURCE_LANGUAGE_UNDETECTED',
	'STALE_DOCUMENT_SESSION',
	'UNSUPPORTED_RUNTIME',
	'QUEUE_FULL',
	'RESOURCE_UNAVAILABLE',
	'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ProtocolError = {
	code: ErrorCode;
	message: string;
	details?: unknown;
	retryable: boolean;
};

type ProtocolErrorOptions = {
	details?: unknown;
	retryable?: boolean;
};

const DEFAULT_RETRYABLE_CODES: ReadonlySet<ErrorCode> = new Set([
	'REQUEST_TIMEOUT',
	'TRANSPORT_ERROR',
	'ENGINE_NOT_READY',
	'ENGINE_INITIALIZATION_FAILED',
	'MODEL_DOWNLOAD_FAILED',
	'TRANSLATION_FAILED',
]);

export function createProtocolError(
	code: ErrorCode,
	message: string,
	options: ProtocolErrorOptions = {},
): ProtocolError {
	const error: ProtocolError = {
		code,
		message,
		retryable: options.retryable ?? DEFAULT_RETRYABLE_CODES.has(code),
	};

	if (options.details !== undefined) {
		error.details = options.details;
	}

	return error;
}

export function isProtocolError(value: unknown): value is ProtocolError {
	return (
		typeof value === 'object' &&
		value !== null &&
		'code' in value &&
		'message' in value &&
		typeof (value as ProtocolError).code === 'string' &&
		typeof (value as ProtocolError).message === 'string'
	);
}

export const PROTOCOL_VERSION = 1;

export type ProtocolVersion = typeof PROTOCOL_VERSION;

export type MessageEnvelope<TType extends string, TPayload> = {
	protocolVersion: ProtocolVersion;
	type: TType;
	payload: TPayload;
};

export type RequestMessage<TType extends string, TPayload> = MessageEnvelope<TType, TPayload> & {
	requestId: string;
};

export type ResponseMessage<TPayload> = {
	protocolVersion: ProtocolVersion;
	type: 'response';
	requestId: string;
	payload: Result<TPayload>;
};

export type EventMessage<TType extends string, TPayload> = MessageEnvelope<TType, TPayload> & {
	eventId: string;
	timestamp: number;
};

export type Result<T> =
	| {
			success: true;
			data: T;
	  }
	| {
			success: false;
			error: ProtocolError;
	  };

export type ResponseFor<T extends RequestType> = ResponseMessage<ResponseData<T>>;

export function isSupportedProtocolVersion(value: unknown): value is ProtocolVersion {
	return value === PROTOCOL_VERSION;
}

export function createRequestMessage<T extends RequestType>(
	type: T,
	payload: RequestPayload<T>,
	requestId?: string,
): RequestMessage<T, RequestPayload<T>> {
	return {
		protocolVersion: PROTOCOL_VERSION,
		type,
		payload,
		requestId: requestId ?? generateIdentifier(),
	};
}

export function createSuccessResult<T>(data: T): Result<T> {
	return {
		success: true,
		data,
	};
}

export function createErrorResult(error: ProtocolError): Result<never> {
	return {
		success: false,
		error,
	};
}

export function createResponseMessage<T extends RequestType>(
	requestId: string,
	result: Result<ResponseData<T>>,
): ResponseFor<T> {
	return {
		protocolVersion: PROTOCOL_VERSION,
		type: 'response',
		requestId,
		payload: result,
	};
}

export function createEventMessage<T extends EventType>(
	type: T,
	payload: EventPayload<T>,
): EventMessage<T, EventPayload<T>> {
	return {
		protocolVersion: PROTOCOL_VERSION,
		type,
		payload,
		eventId: generateIdentifier(),
		timestamp: Date.now(),
	};
}

export function generateIdentifier(): string {
	return crypto.randomUUID();
}
