import { createProtocolError } from '@/shared/messaging/protocol';
import type { ErrorCode, ProtocolError } from '@/shared/messaging/protocol';

export const WORKER_ERROR_CODES = [
	'INVALID_MESSAGE',
	'UNKNOWN_MESSAGE_TYPE',
	'INVALID_PAYLOAD',
	'REQUEST_CANCELLED',
	'ENGINE_NOT_READY',
	'ENGINE_INITIALIZATION_FAILED',
	'ENGINE_DISPOSED',
	'MODEL_NOT_FOUND',
	'MODEL_LOAD_FAILED',
	'UNSUPPORTED_LANGUAGE_PAIR',
	'TRANSLATION_FAILED',
	'UNSUPPORTED_RUNTIME',
	'QUEUE_FULL',
	'RESOURCE_UNAVAILABLE',
	'INTERNAL_ERROR',
] as const;

export type WorkerErrorCode = (typeof WORKER_ERROR_CODES)[number];

export function isWorkerErrorCode(value: unknown): value is WorkerErrorCode {
	return typeof value === 'string' && (WORKER_ERROR_CODES as readonly string[]).includes(value);
}

const WORKER_ERROR_CODES_SET: ReadonlySet<string> = new Set(WORKER_ERROR_CODES);

export function assertWorkerErrorCode(code: ErrorCode): void {
	if (!WORKER_ERROR_CODES_SET.has(code)) {
		throw new Error(`Code "${code}" is not a worker error code.`);
	}
}

type WorkerErrorOptions = {
	retryable?: boolean;
	details?: unknown;
};

export function createWorkerError(
	code: WorkerErrorCode,
	message: string,
	options: WorkerErrorOptions = {},
): ProtocolError {
	return createProtocolError(code, message, options);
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
