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
