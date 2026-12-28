import type { TranslateParams } from './types';
import type { MessageKey } from './catalogs/en';

// Messages that travel over the message protocol. A page coordinator reports
// what happened; the surface that renders it picks the wording for the user's
// language. Keeping the list explicit means the protocol cannot quietly start
// shipping arbitrary catalog keys, and the schema can validate them.
export const PROTOCOL_MESSAGE_KEYS = [
	'error.unsupportedPair',
	'error.sourceUndetected',
	'error.stalePage',
	'error.resourceUnavailable',
	'error.modelMissing',
	'error.generic',
	'page.restore.partial',
] as const satisfies readonly MessageKey[];

export type ProtocolMessageKey = (typeof PROTOCOL_MESSAGE_KEYS)[number];

export type LocalizedMessage = {
	key: ProtocolMessageKey;
	params?: TranslateParams;
};

export function protocolMessage(
	key: ProtocolMessageKey,
	params?: TranslateParams,
): LocalizedMessage {
	return params === undefined ? { key } : { key, params };
}

export function isProtocolMessageKey(value: unknown): value is ProtocolMessageKey {
	return typeof value === 'string' && (PROTOCOL_MESSAGE_KEYS as readonly string[]).includes(value);
}

// The popup polls page control state, and each snapshot carries a fresh
// descriptor object; comparing by value keeps an unchanged message from
// restarting the render tree.
export function sameLocalizedMessage(
	left: LocalizedMessage | null,
	right: LocalizedMessage | null,
): boolean {
	if (left === null || right === null) {
		return left === right;
	}

	if (left.key !== right.key) {
		return false;
	}

	const leftParams = Object.entries(left.params ?? {});
	const rightParams = Object.entries(right.params ?? {});

	return (
		leftParams.length === rightParams.length &&
		leftParams.every(([name, value]) => right.params?.[name] === value)
	);
}
