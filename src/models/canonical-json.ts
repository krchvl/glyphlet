import { sha256Hex } from './sha256';

// Mirrored in scripts/model-catalog/builder.mjs: both implementations must produce
// byte-identical output, which builder.test.ts cross-checks.

export function canonicalJson(value: unknown): string {
	return serializeCanonical(value);
}

function serializeCanonical(value: unknown): string {
	if (Array.isArray(value)) {
		return `[${value.map(serializeCanonical).join(',')}]`;
	}

	if (typeof value === 'object' && value !== null) {
		const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
			left.localeCompare(right),
		);
		const parts = entries.map(
			([key, entryValue]) => `${JSON.stringify(key)}:${serializeCanonical(entryValue)}`,
		);

		return `{${parts.join(',')}}`;
	}

	return JSON.stringify(value) ?? 'null';
}

export function sha256HexOfJson(value: unknown): string {
	return sha256Hex(new TextEncoder().encode(canonicalJson(value)));
}
