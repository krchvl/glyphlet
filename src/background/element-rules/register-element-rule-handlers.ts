import { createProtocolError } from '@/shared/messaging/protocol';
import type {
	ElementPickerCapturePayload,
	ElementPickerCaptureResult,
	ElementRuleEntry,
	ElementRuleListPayload,
	ElementRuleListResult,
	ElementRuleRemovePayload,
	ElementRuleRemoveResult,
	ElementRuleSavePayload,
	ElementRuleSaveResult,
	ElementRuleSitesResult,
	ElementRuleTogglePayload,
	ElementRuleToggleResult,
	UiElementPickerStartPayload,
	UiElementPickerStartResult,
	UiElementPickerStopPayload,
	UiElementPickerStopResult,
	UiElementRulePreviewPayload,
} from '@/shared/messaging';
import { generateIdentifier } from '@/shared/messaging/protocol';
import { createTabTransport } from '@/shared/transport';
import type { RequestContext, TabsMessageSender } from '@/shared/transport';
import { ELEMENT_RULES_LIMITS, createElementRuleStore } from '@/shared/site-element-rules';
import type { ElementRule, ElementRuleStore } from '@/shared/site-element-rules';
import type { MessageRouter } from '@/background/message-router';
import type { DocumentSessionRegistry } from '@/background/ui/document-session-registry';

export type ElementRuleHandlerDependencies = {
	sessions: DocumentSessionRegistry;
	store?: ElementRuleStore;
	sendMessage?: TabsMessageSender;
	// The popup closes itself to hand the page to the picker, and reopening it is
	// what returns the user to the controls they started from. The window is the
	// one that shows the tab, so the popup reopens where the tab lives.
	openPopup?: (tabId: number) => Promise<void>;
};

async function openPopupInTabWindow(tabId: number): Promise<void> {
	const tab = await browser.tabs.get(tabId);

	// The popup always describes the active tab, so a pick reported by a tab the
	// user already left must not reopen it over a different page.
	if (!tab.active) {
		return;
	}

	await browser.action.openPopup({ windowId: tab.windowId });
}

function toEntry(rule: ElementRule): ElementRuleEntry {
	return {
		id: rule.id,
		selector: rule.selector,
		label: rule.label,
		enabled: rule.enabled,
		createdAt: rule.createdAt,
	};
}

function toEntries(rules: readonly ElementRule[]): ElementRuleEntry[] {
	return rules.map(toEntry);
}

// The origin is the page's own origin, sent by the popup from the page control
// state. It is never derived from a page-provided URL here, so a rule can only
// be stored under an origin the popup is already acting for.
function requireOrigin(value: string): string {
	if (value === '' || value === '__proto__') {
		throw createProtocolError('INVALID_PAYLOAD', 'A page origin is required.', {
			retryable: false,
		});
	}

	return value;
}

export function registerElementRuleHandlers(
	router: MessageRouter,
	deps: ElementRuleHandlerDependencies,
): void {
	const store = deps.store ?? createElementRuleStore();

	router.registerHandler('elementRule.list', async (payload: ElementRuleListPayload) => {
		const origin = requireOrigin(payload.origin);
		const rules = await store.readOrigin(origin);

		return { origin, rules: toEntries(rules) } satisfies ElementRuleListResult;
	});

	// The settings screen lists every site that still holds rules, so it does not
	// depend on the tab the popup happens to be open for.
	router.registerHandler('elementRule.sites', async () => {
		const sites = await store.list();

		return {
			sites: Object.entries(sites)
				.map(([origin, rules]) => ({
					origin,
					enabled: rules.filter((rule) => rule.enabled).length,
					total: rules.length,
				}))
				.sort((left, right) => left.origin.localeCompare(right.origin)),
		} satisfies ElementRuleSitesResult;
	});

	router.registerHandler('elementRule.save', async (payload: ElementRuleSavePayload) => {
		const origin = requireOrigin(payload.origin);
		const selector = payload.selector.trim();
		const label = payload.label.trim().slice(0, ELEMENT_RULES_LIMITS.maxLabelLength);

		if (selector === '' || selector.length > ELEMENT_RULES_LIMITS.maxSelectorLength) {
			throw createProtocolError('INVALID_PAYLOAD', 'The selector is empty or too long.', {
				retryable: false,
			});
		}

		const existing = await store.readOrigin(origin);

		if (
			existing.length >= ELEMENT_RULES_LIMITS.maxRulesPerOrigin &&
			!existing.some((rule) => rule.selector === selector)
		) {
			throw createProtocolError(
				'RESOURCE_UNAVAILABLE',
				'This site already has the maximum number of excluded elements.',
				{ retryable: false },
			);
		}

		const rule: ElementRule = {
			id: generateIdentifier(),
			selector,
			label,
			enabled: true,
			createdAt: Date.now(),
		};
		const rules = await store.add(origin, rule);

		return { origin, rule: toEntry(rule), rules: toEntries(rules) } satisfies ElementRuleSaveResult;
	});

	router.registerHandler('elementRule.toggle', async (payload: ElementRuleTogglePayload) => {
		const origin = requireOrigin(payload.origin);
		const before = await store.readOrigin(origin);

		if (!before.some((rule) => rule.id === payload.id)) {
			throw createProtocolError('RESOURCE_UNAVAILABLE', 'The rule no longer exists.', {
				retryable: false,
			});
		}

		const rules = await store.setEnabled(origin, payload.id, payload.enabled);

		return { origin, rules: toEntries(rules) } satisfies ElementRuleToggleResult;
	});

	router.registerHandler('elementRule.remove', async (payload: ElementRuleRemovePayload) => {
		const origin = requireOrigin(payload.origin);
		const rules = await store.remove(origin, payload.id);

		return { origin, rules: toEntries(rules) } satisfies ElementRuleRemoveResult;
	});

	async function sendPickerCommand(
		payload: UiElementPickerStartPayload | UiElementPickerStopPayload,
		action: 'start' | 'stop',
	): Promise<{ active: boolean }> {
		const tabId = payload.expectedTabId;
		const session = await deps.sessions.get(tabId);

		if (session?.sessionId !== payload.sessionId) {
			throw createProtocolError(
				'STALE_DOCUMENT_SESSION',
				'The page changed. Open the page controls again.',
			);
		}

		const transport = createTabTransport({ tabId, frameId: 0 }, { sendMessage: deps.sendMessage });

		try {
			return await transport.send('elementPicker.run', {
				tabId,
				sessionId: payload.sessionId,
				action,
			});
		} finally {
			transport.destroy();
		}
	}

	router.registerHandler('ui.elementPicker.start', async (payload) => {
		const result = await sendPickerCommand(payload, 'start');

		return { started: result.active } satisfies UiElementPickerStartResult;
	});

	router.registerHandler('ui.elementPicker.stop', async (payload) => {
		const result = await sendPickerCommand(payload, 'stop');

		return { stopped: !result.active } satisfies UiElementPickerStopResult;
	});

	// The popup cannot reach the page itself, so a preview of a stored rule is
	// forwarded to the document session that applies it.
	router.registerHandler('ui.elementRule.preview', async (payload: UiElementRulePreviewPayload) => {
		const session = await deps.sessions.get(payload.expectedTabId);

		if (session?.sessionId !== payload.sessionId) {
			throw createProtocolError(
				'STALE_DOCUMENT_SESSION',
				'The page changed. Open the page controls again.',
			);
		}

		const transport = createTabTransport(
			{ tabId: payload.expectedTabId, frameId: 0 },
			{ sendMessage: deps.sendMessage },
		);

		try {
			return await transport.send('elementRule.preview', {
				tabId: payload.expectedTabId,
				sessionId: payload.sessionId,
				selector: payload.selector,
			});
		} finally {
			transport.destroy();
		}
	});

	// The document that ran the picker stores its own capture: the sender's tab
	// is authoritative, so a page cannot store rules for another site.
	router.registerHandler(
		'elementPicker.capture',
		async (payload: ElementPickerCapturePayload, context: RequestContext) => {
			const tabId = context.sender?.tabId;

			if (tabId === undefined) {
				throw createProtocolError('INVALID_PAYLOAD', 'The capture carries no tab.', {
					retryable: false,
				});
			}

			const stored = await deps.sessions.get(tabId);

			if (stored?.sessionId !== payload.sessionId) {
				throw createProtocolError(
					'STALE_DOCUMENT_SESSION',
					'The picker belongs to a previous document.',
				);
			}

			const origin = context.sender?.origin ?? '';

			if (origin === '' || origin === 'null') {
				throw createProtocolError('RESOURCE_UNAVAILABLE', 'The page has no site origin.', {
					retryable: false,
				});
			}

			const rule: ElementRule = {
				id: generateIdentifier(),
				selector: payload.selector.trim(),
				label: payload.label.trim().slice(0, ELEMENT_RULES_LIMITS.maxLabelLength),
				enabled: true,
				createdAt: Date.now(),
			};
			const rules = await store.add(origin, rule);

			// The picker ended the popup that started it, so the stored rule is
			// shown by reopening that popup; a failed reopen leaves the rule saved
			// and the capture successful.
			const openPopup = deps.openPopup ?? openPopupInTabWindow;

			await openPopup(tabId).catch(() => undefined);

			return {
				origin,
				rule: toEntry(rule),
				rules: toEntries(rules),
			} satisfies ElementPickerCaptureResult;
		},
	);
}
