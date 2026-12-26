import type {
	ElementPickerCapturePayload,
	ElementPickerCaptureResult,
	ElementPickerRunPayload,
	ElementPickerRunResult,
	ElementRulePreviewPayload,
	ElementRulePreviewResult,
	ElementRuleEntry,
	ElementRuleListPayload,
	ElementRuleListResult,
	ElementRuleRemovePayload,
	ElementRuleRemoveResult,
	ElementRuleSavePayload,
	ElementRuleSiteEntry,
	ElementRuleSitesResult,
	ElementRuleSaveResult,
	ElementRuleTogglePayload,
	ElementRuleToggleResult,
	UiElementPickerStartPayload,
	UiElementPickerStartResult,
	UiElementPickerStopPayload,
	UiElementPickerStopResult,
	UiElementRulePreviewPayload,
	UiElementRulePreviewResult,
} from '../messages';
import { createSuccessResult } from '../protocol';
import type { Result } from '../protocol';
import { ELEMENT_RULES_LIMITS } from '@/shared/site-element-rules';
import { invalidPayload, isBoolean, isNonEmptyString, isRecord } from './common';

export function validateElementRuleEntry(value: unknown): Result<ElementRuleEntry> {
	if (
		!isRecord(value) ||
		!isNonEmptyString(value.id) ||
		!isNonEmptyString(value.selector) ||
		value.selector.length > ELEMENT_RULES_LIMITS.maxSelectorLength ||
		typeof value.label !== 'string' ||
		value.label.length > ELEMENT_RULES_LIMITS.maxLabelLength ||
		!isBoolean(value.enabled) ||
		typeof value.createdAt !== 'number' ||
		!Number.isFinite(value.createdAt)
	) {
		return invalidPayload('Invalid element rule.');
	}

	return createSuccessResult({
		id: value.id,
		selector: value.selector,
		label: value.label,
		enabled: value.enabled,
		createdAt: value.createdAt,
	});
}

export function validateElementRuleListPayload(value: unknown): Result<ElementRuleListPayload> {
	if (!isRecord(value) || !isNonEmptyString(value.origin)) {
		return invalidPayload('An origin is required.');
	}

	return createSuccessResult({ origin: value.origin });
}

export function validateElementRuleSitesResult(value: unknown): Result<ElementRuleSitesResult> {
	if (!isRecord(value) || !Array.isArray(value.sites)) {
		return invalidPayload('Invalid element rule sites.');
	}

	const sites: ElementRuleSiteEntry[] = [];

	for (const entry of value.sites) {
		if (
			!isRecord(entry) ||
			!isNonEmptyString(entry.origin) ||
			typeof entry.enabled !== 'number' ||
			!Number.isSafeInteger(entry.enabled) ||
			entry.enabled < 0 ||
			typeof entry.total !== 'number' ||
			!Number.isSafeInteger(entry.total) ||
			entry.total < entry.enabled
		) {
			return invalidPayload('Invalid element rule site entry.');
		}

		sites.push({ origin: entry.origin, enabled: entry.enabled, total: entry.total });
	}

	return createSuccessResult({ sites });
}

export function validateElementRuleSavePayload(value: unknown): Result<ElementRuleSavePayload> {
	if (
		!isRecord(value) ||
		!isNonEmptyString(value.origin) ||
		!isNonEmptyString(value.selector) ||
		value.selector.length > ELEMENT_RULES_LIMITS.maxSelectorLength ||
		typeof value.label !== 'string' ||
		value.label.length > ELEMENT_RULES_LIMITS.maxLabelLength
	) {
		return invalidPayload('An origin, selector and label are required.');
	}

	return createSuccessResult({
		origin: value.origin,
		selector: value.selector,
		label: value.label,
	});
}

export function validateElementRuleTogglePayload(value: unknown): Result<ElementRuleTogglePayload> {
	if (!isRecord(value) || !isNonEmptyString(value.origin) || !isNonEmptyString(value.id)) {
		return invalidPayload('An origin and rule id are required.');
	}

	if (!isBoolean(value.enabled)) {
		return invalidPayload('enabled must be a boolean.');
	}

	return createSuccessResult({ origin: value.origin, id: value.id, enabled: value.enabled });
}

export function validateElementRuleRemovePayload(value: unknown): Result<ElementRuleRemovePayload> {
	if (!isRecord(value) || !isNonEmptyString(value.origin) || !isNonEmptyString(value.id)) {
		return invalidPayload('An origin and rule id are required.');
	}

	return createSuccessResult({ origin: value.origin, id: value.id });
}

function validatePickerTarget(
	value: unknown,
): Result<{ expectedTabId: number; sessionId: string }> {
	if (
		!isRecord(value) ||
		typeof value.expectedTabId !== 'number' ||
		!Number.isSafeInteger(value.expectedTabId) ||
		value.expectedTabId < 0 ||
		!isNonEmptyString(value.sessionId)
	) {
		return invalidPayload('An expected tab and document session are required.');
	}

	return createSuccessResult({ expectedTabId: value.expectedTabId, sessionId: value.sessionId });
}

export function validateUiElementPickerStartPayload(
	value: unknown,
): Result<UiElementPickerStartPayload> {
	return validatePickerTarget(value);
}

export function validateUiElementPickerStopPayload(
	value: unknown,
): Result<UiElementPickerStopPayload> {
	return validatePickerTarget(value);
}

export function validateElementPickerRunPayload(value: unknown): Result<ElementPickerRunPayload> {
	if (
		!isRecord(value) ||
		typeof value.tabId !== 'number' ||
		!Number.isSafeInteger(value.tabId) ||
		value.tabId < 0 ||
		!isNonEmptyString(value.sessionId) ||
		(value.action !== 'start' && value.action !== 'stop')
	) {
		return invalidPayload('A tab, document session and action are required.');
	}

	return createSuccessResult({
		tabId: value.tabId,
		sessionId: value.sessionId,
		action: value.action,
	});
}

export function validateUiElementRulePreviewPayload(
	value: unknown,
): Result<UiElementRulePreviewPayload> {
	const target = validatePickerTarget(value);

	if (!target.success) {
		return target;
	}

	const selector = isRecord(value) ? value.selector : undefined;

	if (typeof selector !== 'string' || selector.length > ELEMENT_RULES_LIMITS.maxSelectorLength) {
		return invalidPayload('A selector is required to preview a rule.');
	}

	return createSuccessResult({ ...target.data, selector });
}

export function validateElementRulePreviewPayload(
	value: unknown,
): Result<ElementRulePreviewPayload> {
	if (
		!isRecord(value) ||
		typeof value.tabId !== 'number' ||
		!Number.isSafeInteger(value.tabId) ||
		value.tabId < 0 ||
		!isNonEmptyString(value.sessionId) ||
		typeof value.selector !== 'string' ||
		value.selector.length > ELEMENT_RULES_LIMITS.maxSelectorLength
	) {
		return invalidPayload('A tab, document session and selector are required.');
	}

	return createSuccessResult({
		tabId: value.tabId,
		sessionId: value.sessionId,
		selector: value.selector,
	});
}

export function validateElementPickerCapturePayload(
	value: unknown,
): Result<ElementPickerCapturePayload> {
	if (
		!isRecord(value) ||
		!isNonEmptyString(value.sessionId) ||
		!isNonEmptyString(value.selector) ||
		value.selector.length > ELEMENT_RULES_LIMITS.maxSelectorLength ||
		typeof value.label !== 'string' ||
		value.label.length > ELEMENT_RULES_LIMITS.maxLabelLength ||
		typeof value.matches !== 'number' ||
		!Number.isSafeInteger(value.matches) ||
		value.matches < 0
	) {
		return invalidPayload('Invalid element picker capture.');
	}

	return createSuccessResult({
		sessionId: value.sessionId,
		selector: value.selector,
		label: value.label,
		matches: value.matches,
	});
}

export function validateElementRuleListResult(value: unknown): Result<ElementRuleListResult> {
	if (!isRecord(value) || !isNonEmptyString(value.origin) || !Array.isArray(value.rules)) {
		return invalidPayload('Invalid element rule list.');
	}

	const rules: ElementRuleEntry[] = [];

	for (const entry of value.rules) {
		const rule = validateElementRuleEntry(entry);

		if (!rule.success) {
			return rule;
		}

		rules.push(rule.data);
	}

	return createSuccessResult({ origin: value.origin, rules });
}

export function validateElementRuleSaveResult(value: unknown): Result<ElementRuleSaveResult> {
	if (!isRecord(value) || !isNonEmptyString(value.origin)) {
		return invalidPayload('Invalid element rule save result.');
	}

	const rule = validateElementRuleEntry(value.rule);
	const rules = validateElementRuleListResult({ origin: value.origin, rules: value.rules });

	if (!rule.success) {
		return rule;
	}

	if (!rules.success) {
		return rules;
	}

	return createSuccessResult({ origin: value.origin, rule: rule.data, rules: rules.data.rules });
}

function validateRuleListResult<T extends { origin: string; rules: ElementRuleEntry[] }>(
	value: unknown,
	wrap: (origin: string, rules: ElementRuleEntry[]) => T,
): Result<T> {
	const list = validateElementRuleListResult(value);

	if (!list.success) {
		return list;
	}

	return createSuccessResult(wrap(list.data.origin, list.data.rules));
}

export function validateElementRuleToggleResult(value: unknown): Result<ElementRuleToggleResult> {
	return validateRuleListResult(value, (origin, rules) => ({ origin, rules }));
}

export function validateElementRuleRemoveResult(value: unknown): Result<ElementRuleRemoveResult> {
	return validateRuleListResult(value, (origin, rules) => ({ origin, rules }));
}

export function validateUiElementPickerStartResult(
	value: unknown,
): Result<UiElementPickerStartResult> {
	if (!isRecord(value) || !isBoolean(value.started)) {
		return invalidPayload('Invalid picker start result.');
	}

	return createSuccessResult({ started: value.started });
}

export function validateUiElementPickerStopResult(
	value: unknown,
): Result<UiElementPickerStopResult> {
	if (!isRecord(value) || !isBoolean(value.stopped)) {
		return invalidPayload('Invalid picker stop result.');
	}

	return createSuccessResult({ stopped: value.stopped });
}

export function validateElementPickerRunResult(value: unknown): Result<ElementPickerRunResult> {
	if (!isRecord(value) || !isBoolean(value.active)) {
		return invalidPayload('Invalid picker run result.');
	}

	return createSuccessResult({ active: value.active });
}

export function validateUiElementRulePreviewResult(
	value: unknown,
): Result<UiElementRulePreviewResult> {
	if (!isRecord(value) || !isBoolean(value.previewing)) {
		return invalidPayload('Invalid rule preview result.');
	}

	return createSuccessResult({ previewing: value.previewing });
}

export function validateElementRulePreviewResult(value: unknown): Result<ElementRulePreviewResult> {
	if (!isRecord(value) || !isBoolean(value.previewing)) {
		return invalidPayload('Invalid rule preview result.');
	}

	return createSuccessResult({ previewing: value.previewing });
}

export function validateElementPickerCaptureResult(
	value: unknown,
): Result<ElementPickerCaptureResult> {
	const saved = validateElementRuleSaveResult(value);

	if (!saved.success) {
		return saved;
	}

	return createSuccessResult(saved.data);
}
