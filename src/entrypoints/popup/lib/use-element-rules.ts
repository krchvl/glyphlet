import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useT } from '@/shared/i18n/react';
import { ELEMENT_RULES_STORAGE_KEY } from '@/shared/site-element-rules';
import type { ElementRuleEntry } from '@/shared/messaging';
import type { PopupBackend } from './backend';

const LOAD_ERROR_KEY = 'exclusions.site.loadFailed';
const SAVE_ERROR_KEY = 'exclusions.site.saveFailed';
const PICKER_ERROR_KEY = 'exclusions.site.pickerFailed';

type ElementRuleBackend = Pick<
	PopupBackend,
	| 'getElementRules'
	| 'toggleElementRule'
	| 'removeElementRule'
	| 'startElementPicker'
	| 'previewElementRule'
>;

export type ElementRulesController = {
	rules: ElementRuleEntry[];
	busy: boolean;
	error: string | null;
	// Activates the page picker for the current document and returns once the
	// request was accepted; the popup closes itself afterwards.
	startPicker: (expectedTabId: number, sessionId: string) => Promise<boolean>;
	// Outlines the elements of one stored rule on the page while the pointer is
	// on it; an empty selector clears the outline.
	preview: (expectedTabId: number, sessionId: string, selector: string) => void;
	setEnabled: (id: string, enabled: boolean) => Promise<void>;
	remove: (id: string) => Promise<void>;
};

export function useElementRules(
	backend: ElementRuleBackend,
	origin: string | null,
): ElementRulesController {
	const [rules, setRules] = useState<ElementRuleEntry[]>([]);
	const [busy, setBusy] = useState(false);
	const t = useT();
	const [error, setError] = useState<string | null>(null);
	const alive = useRef(true);
	const revision = useRef(0);

	const load = useCallback(
		async (target: string, token: number) => {
			try {
				const result = await backend.getElementRules(target);

				if (alive.current && revision.current === token) {
					setRules(result.rules);
				}
			} catch {
				if (alive.current && revision.current === token) {
					setError(t(LOAD_ERROR_KEY));
				}
			}
		},
		[backend, t],
	);

	useEffect(() => {
		alive.current = true;
		revision.current += 1;

		if (origin === null) {
			setRules([]);

			return () => {
				alive.current = false;
			};
		}

		void load(origin, revision.current);

		// A picker in the page and another popup window both write through the
		// background, so the list follows the stored value instead of its own
		// optimistic copy.
		const onChanged = (changes: Record<string, unknown>) => {
			if (ELEMENT_RULES_STORAGE_KEY in changes) {
				revision.current += 1;
				void load(origin, revision.current);
			}
		};

		browser.storage.local.onChanged.addListener(onChanged);

		return () => {
			alive.current = false;
			revision.current += 1;
			browser.storage.local.onChanged.removeListener(onChanged);
		};
	}, [backend, origin, load]);

	const run = useCallback(
		async (operation: () => Promise<void>) => {
			setBusy(true);
			setError(null);

			try {
				await operation();
			} catch {
				setError(t(SAVE_ERROR_KEY));
			} finally {
				setBusy(false);
			}
		},
		[t],
	);

	const startPicker = useCallback(
		async (expectedTabId: number, sessionId: string): Promise<boolean> => {
			setError(null);

			try {
				const result = await backend.startElementPicker(expectedTabId, sessionId);

				return result.started;
			} catch {
				setError(t(PICKER_ERROR_KEY));

				return false;
			}
		},
		[backend, t],
	);

	// The preview is best effort: a page that is gone or a selector the page
	// rejects must not surface an error in the list.
	const preview = useCallback(
		(expectedTabId: number, sessionId: string, selector: string) => {
			void backend.previewElementRule(expectedTabId, sessionId, selector).catch(() => undefined);
		},
		[backend],
	);

	const setEnabled = useCallback(
		(id: string, enabled: boolean) =>
			run(async () => {
				if (origin === null) {
					return;
				}

				const result = await backend.toggleElementRule(origin, id, enabled);

				setRules(result.rules);
			}),
		[backend, origin, run],
	);

	const remove = useCallback(
		(id: string) =>
			run(async () => {
				if (origin === null) {
					return;
				}

				const result = await backend.removeElementRule(origin, id);

				setRules(result.rules);
			}),
		[backend, origin, run],
	);

	return useMemo(
		() => ({ rules, busy, error, startPicker, preview, setEnabled, remove }),
		[rules, busy, error, startPicker, preview, setEnabled, remove],
	);
}
