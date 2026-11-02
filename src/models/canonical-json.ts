import { sha256Hex } from './sha256';

// Mirrored in scripts/model-catalog/builder.mjs: both implementations must produce
// byte-identical output, which builder.test.ts cross-checks. Keys are ordered by Unicode
// code units so the result cannot depend on the locale/ICU environment.
export function canonicalJson(value: unknown): string {
	return serializeCanonical(value);
}

function serializeCanonical(value: unknown): string {
	if (Array.isArray(value)) {
		return `[${value.map(serializeCanonical).join(',')}]`;
	}

	if (typeof value === 'object' && value !== null) {
		const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
			compareCodeUnits(left, right),
		);
		const parts = entries.map(
			([key, entryValue]) => `${JSON.stringify(key)}:${serializeCanonical(entryValue)}`,
		);

		return `{${parts.join(',')}}`;
	}

	return JSON.stringify(value) ?? 'null';
}

export function compareCodeUnits(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

export function sha256HexOfJson(value: unknown): string {
	return sha256Hex(new TextEncoder().encode(canonicalJson(value)));
}
