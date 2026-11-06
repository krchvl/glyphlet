import type { EventPayload, EventType } from './events';
import type { ProtocolError } from './errors';
import type { RequestPayload, RequestType, ResponseData } from './messages';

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
