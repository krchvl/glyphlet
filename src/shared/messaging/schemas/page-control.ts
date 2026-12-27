import { PAGE_CONTROL_PHASES } from '../messages';
import { isProtocolMessageKey } from '@/shared/i18n/protocol-messages';
import type { LocalizedMessage } from '@/shared/i18n/protocol-messages';
import type {
	PageControlCommand,
	PageControlPayload,
	PageRuntimeControlPayload,
	PageRuntimeControlStatePayload,
	PageControlState,
	PageControlStateResult,
	PageRuntimeControlStateResult,
} from '../messages';
import { createSuccessResult } from '../protocol';
import type { Result } from '../protocol';
import {
	invalidPayload,
	isRecord,
	isNonEmptyString,
	isNonNegativeInteger,
	isNullableString,
	isBoolean,
	isOneOf,
} from './common';
import { validatePageStateSnapshot } from './responses';

export function validatePageRuntimeControlStatePayload(
	value: unknown,
): Result<PageRuntimeControlStatePayload> {
	if (
		!isRecord(value) ||
		!isNonNegativeInteger(value.tabId) ||
		!isNonEmptyString(value.sessionId)
	) {
		return invalidPayload('A tab and document session are required.');
	}

	return createSuccessResult({ tabId: value.tabId, sessionId: value.sessionId });
}

function validateCommand(value: unknown): Result<PageControlCommand> {
	if (!isRecord(value)) {
		return invalidPayload('Command must be an object.');
	}

	if (value.action === 'cancel' || value.action === 'restore') {
		return createSuccessResult({ action: value.action });
	}

	if (
		value.action === 'translate' &&
		isNonEmptyString(value.sourceLanguage) &&
		isNonEmptyString(value.targetLanguage)
	) {
		return createSuccessResult({
			action: value.action,
			sourceLanguage: value.sourceLanguage,
			targetLanguage: value.targetLanguage,
		});
	}

	if (
		value.action === 'setAutoTranslate' &&
		isBoolean(value.enabled) &&
		isNonEmptyString(value.sourceLanguage) &&
		isNonEmptyString(value.targetLanguage)
	) {
		return createSuccessResult({
			action: value.action,
			enabled: value.enabled,
			sourceLanguage: value.sourceLanguage,
			targetLanguage: value.targetLanguage,
		});
	}

	return invalidPayload('Unknown page action or missing languages.');
}

export function validatePageControlPayload(value: unknown): Result<PageControlPayload> {
	const command = validateCommand(value);

	if (!command.success) {
		return command;
	}

	if (
		!isRecord(value) ||
		!isNonNegativeInteger(value.expectedTabId) ||
		!isNonEmptyString(value.sessionId)
	) {
		return invalidPayload('An expected tab and document session are required.');
	}

	return createSuccessResult({
		...command.data,
		expectedTabId: value.expectedTabId,
		sessionId: value.sessionId,
	});
}

export function validatePageRuntimeControlPayload(
	value: unknown,
): Result<PageRuntimeControlPayload> {
	const command = validateCommand(value);
	const identity = validatePageRuntimeControlStatePayload(value);

	if (!command.success) {
		return command;
	}
	if (!identity.success) {
		return identity;
	}

	return createSuccessResult({ ...command.data, ...identity.data });
}

function validateLocalizedMessage(value: unknown): Result<LocalizedMessage> {
	if (!isRecord(value) || !isProtocolMessageKey(value.key)) {
		return invalidPayload('A page control message must name a known message.');
	}

	if (value.params === undefined) {
		return createSuccessResult({ key: value.key });
	}

	if (!isRecord(value.params)) {
		return invalidPayload('Message parameters must be an object.');
	}

	const params: Record<string, string | number> = {};

	for (const [name, param] of Object.entries(value.params)) {
		if (typeof param === 'string') {
			params[name] = param;
			continue;
		}

		if (typeof param !== 'number' || !Number.isFinite(param)) {
			return invalidPayload('Message parameters must be strings or numbers.');
		}

		params[name] = param;
	}

	return createSuccessResult({ key: value.key, params });
}

function validateControl(value: unknown): Result<PageControlState> {
	if (
		!isRecord(value) ||
		!isNonEmptyString(value.sessionId) ||
		!isNonEmptyString(value.origin) ||
		!isNullableString(value.declaredLanguage) ||
		!isNonEmptyString(value.sourceLanguage) ||
		!isNonEmptyString(value.targetLanguage) ||
		!isOneOf(value.phase, PAGE_CONTROL_PHASES) ||
		value.message === undefined ||
		(value.message !== null && !isRecord(value.message)) ||
		!isBoolean(value.autoEligible) ||
		!isBoolean(value.autoTranslate) ||
		!isBoolean(value.revoked)
	) {
		return invalidPayload('Invalid page control state.');
	}

	const snapshot = validatePageStateSnapshot(value.snapshot);

	if (!snapshot.success) {
		return snapshot;
	}

	const message = value.message === null ? null : validateLocalizedMessage(value.message);

	if (message !== null && !message.success) {
		return message;
	}

	return createSuccessResult({
		sessionId: value.sessionId,
		origin: value.origin,
		declaredLanguage: value.declaredLanguage,
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
		phase: value.phase,
		message: message === null ? null : message.data,
		snapshot: snapshot.data,
		autoEligible: value.autoEligible,
		autoTranslate: value.autoTranslate,
		revoked: value.revoked,
	});
}

export function validatePageControlStateResult(value: unknown): Result<PageControlStateResult> {
	if (!isRecord(value) || (value.tabId !== null && !isNonNegativeInteger(value.tabId))) {
		return invalidPayload('Invalid page tab.');
	}

	if (value.control === null) {
		return createSuccessResult({ tabId: value.tabId, control: null });
	}
	if (value.tabId === null) {
		return invalidPayload('A control state requires a tab.');
	}

	const control = validateControl(value.control);

	if (!control.success) {
		return control;
	}

	return createSuccessResult({ tabId: value.tabId, control: control.data });
}

export function validatePageRuntimeControlStateResult(
	value: unknown,
): Result<PageRuntimeControlStateResult> {
	const control = validateControl(isRecord(value) ? value.control : undefined);

	if (!control.success) {
		return control;
	}

	return createSuccessResult({ control: control.data });
}
