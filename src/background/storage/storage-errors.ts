export const STORAGE_ERROR_CODES = [
	'storage-unavailable',
	'operation-exists',
	'operation-not-found',
	'invalid-state-transition',
	'invalid-argument',
	'staging-not-active',
	'staging-revision-mismatch',
	'staging-changed',
	'staging-chunk-exists',
	'installation-revision-mismatch',
	'verification-failed',
	'file-missing',
	'quota-exceeded',
	'rule-exists',
] as const;

export type StorageErrorCode = (typeof STORAGE_ERROR_CODES)[number];

export type StorageError = Error & {
	code: StorageErrorCode;
	details?: unknown;
};

export function createStorageError(
	code: StorageErrorCode,
	message: string,
	details?: unknown,
): StorageError {
	const error = new Error(message) as StorageError;

	error.code = code;

	if (details !== undefined) {
		error.details = details;
	}

	return error;
}

export function isStorageError(value: unknown): value is StorageError {
	if (!(value instanceof Error)) {
		return false;
	}

	const code = (value as StorageError).code;

	return typeof code === 'string' && (STORAGE_ERROR_CODES as readonly string[]).includes(code);
}

export function isQuotaExceededError(value: unknown): boolean {
	return (
		typeof value === 'object' &&
		value !== null &&
		'name' in value &&
		value.name === 'QuotaExceededError'
	);
}

export function rethrowWithQuotaCode(error: unknown, message: string): never {
	if (isQuotaExceededError(error)) {
		throw createStorageError('quota-exceeded', message);
	}

	throw error;
}
