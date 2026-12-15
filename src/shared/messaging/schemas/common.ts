import {
	createErrorResult,
	createProtocolError,
	createSuccessResult,
	ERROR_CODES,
	PROTOCOL_VERSION,
} from '../protocol';
import type { ProtocolError, Result } from '../protocol';
import type { TranslationRoute } from '../messages';
export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isString(value: unknown): value is string {
	return typeof value === 'string';
}

export function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

export function isNullableString(value: unknown): value is string | null {
	return value === null || typeof value === 'string';
}

export function isNonEmptyStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every(isNonEmptyString);
}

export function isNumber(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value);
}

export function isSafeInteger(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value);
}

export function isNonNegativeInteger(value: unknown): value is number {
	return isSafeInteger(value) && value >= 0;
}

export function isPercentage(value: unknown): value is number {
	return isNumber(value) && value >= 0 && value <= 100;
}

export function isBoolean(value: unknown): value is boolean {
	return typeof value === 'boolean';
}

export function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
	const candidates: readonly string[] = allowed;

	return isString(value) && candidates.includes(value);
}

export function invalidMessage(message: string): Result<never> {
	return createErrorResult(createProtocolError('INVALID_MESSAGE', message));
}

export function invalidPayload(message: string): Result<never> {
	return createErrorResult(createProtocolError('INVALID_PAYLOAD', message));
}

export function unsupportedProtocolVersion(): Result<never> {
	return createErrorResult(
		createProtocolError(
			'UNSUPPORTED_PROTOCOL_VERSION',
			'Message protocol version is not supported.',
			{
				details: { supportedVersion: PROTOCOL_VERSION },
			},
		),
	);
}

export function unknownMessageType(): Result<never> {
	return createErrorResult(
		createProtocolError('UNKNOWN_MESSAGE_TYPE', 'Message type is not known.'),
	);
}

export function validateProtocolError(value: unknown): Result<ProtocolError> {
	if (!isRecord(value)) {
		return invalidPayload('Protocol error must be an object.');
	}

	if (!isOneOf(value.code, ERROR_CODES)) {
		return invalidPayload('code must be a known error code.');
	}

	if (!isNonEmptyString(value.message)) {
		return invalidPayload('message must be a non-empty string.');
	}

	if (!isBoolean(value.retryable)) {
		return invalidPayload('retryable must be a boolean.');
	}

	const error: ProtocolError = {
		code: value.code,
		message: value.message,
		retryable: value.retryable,
	};

	if (value.details !== undefined) {
		error.details = value.details;
	}

	return createSuccessResult(error);
}

export function isTranslationRoute(value: unknown): value is TranslationRoute {
	if (!isRecord(value)) {
		return false;
	}

	return isNonEmptyStringArray(value.languages) && isNonEmptyStringArray(value.modelIds);
}
