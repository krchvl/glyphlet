import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
	PageControlCommand,
	PageControlPhase,
	PageControlState,
	PageControlStateResult,
} from '@/shared/messaging';
import { sameLocalizedMessage } from '@/shared/i18n/protocol-messages';
import { useT } from '@/shared/i18n/react';
import { translationErrorKey } from '@/shared/translation-errors';
import { PAGE_CARD_STORAGE_KEY, PAGE_OFFER_DISMISSED_STORAGE_KEY } from '@/shared/page-controls';
import type { PopupBackend } from './backend';

const WORKING_PHASES = new Set<PageControlPhase>([
	'preparing',
	'downloading',
	'translating',
	'restoring',
]);

export function usePageControls(backend: Pick<PopupBackend, 'getPageControl' | 'controlPage'>) {
	const [result, setResult] = useState<PageControlStateResult>({ tabId: null, control: null });
	const [expanded, setExpanded] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [loaded, setLoaded] = useState(false);
	const t = useT();
	const identity = useRef('');
	const expansionRevision = useRef(0);
	const alive = useRef(true);
	const revision = useRef(0);
	const commandRevision = useRef(0);
	const current = useRef(result);

	const apply = useCallback(async (next: PageControlStateResult) => {
		if (!alive.current) {
			return;
		}

		const key = next.control ? `${next.tabId}:${next.control.sessionId}` : '';
		const resultChanged = !samePageControlResult(current.current, next);
		current.current = next;

		if (resultChanged) {
			setResult(next);
		}

		setLoaded(true);

		if (key !== identity.current) {
			identity.current = key;
			commandRevision.current += 1;
			setBusy(false);
			setExpanded(false);
			setError(null);
			const token = ++expansionRevision.current;
			const storageKey = PAGE_CARD_STORAGE_KEY + key;
			const stored = key ? await browser.storage.session.get(storageKey) : {};

			if (alive.current && identity.current === key && expansionRevision.current === token) {
				const page = next.control;
				// The offer expands one popup session only; consuming its marker keeps
				// later opens of the same document on the compact launcher.
				const offeredExpansion = stored[storageKey] === true;
				// A settled translation reopens on the compact launcher: the stored
				// expansion would hide the translated state behind the page screen.
				const hasSettledTranslation =
					page?.snapshot.hasAppliedContent === true && !WORKING_PHASES.has(page.phase);

				if (offeredExpansion) {
					void browser.storage.session.remove(storageKey).catch(() => undefined);
				}

				setExpanded(offeredExpansion && !hasSettledTranslation);
			}
		}
	}, []);

	useEffect(() => {
		alive.current = true;
		let inFlight = false;
		let requested = false;

		const refresh = async () => {
			if (inFlight) {
				requested = true;
				return;
			}

			inFlight = true;
			const token = revision.current;

			try {
				const next = await backend.getPageControl();

				if (token === revision.current) {
					await apply(next);
				}
			} catch {
				if (alive.current && token === revision.current) {
					setLoaded(true);
					setError(t('page.currentFailed'));
				}
			} finally {
				inFlight = false;
				if (requested && alive.current) {
					requested = false;
					void refresh();
				}
			}
		};

		void refresh();
		const onTabChanged = () => {
			revision.current += 1;
			void refresh();
		};
		browser.tabs.onActivated.addListener(onTabChanged);
		browser.tabs.onUpdated.addListener(onTabChanged);
		browser.tabs.onRemoved.addListener(onTabChanged);
		const timer = window.setInterval(() => {
			const phase = current.current.control?.phase;
			if (phase && WORKING_PHASES.has(phase)) {
				void refresh();
			}
		}, 1000);

		return () => {
			alive.current = false;
			revision.current += 1;
			commandRevision.current += 1;
			window.clearInterval(timer);
			browser.tabs.onActivated.removeListener(onTabChanged);
			browser.tabs.onUpdated.removeListener(onTabChanged);
			browser.tabs.onRemoved.removeListener(onTabChanged);
		};
	}, [backend, apply, t]);

	const toggle = useCallback((value: boolean, expectedSession?: string) => {
		if (expectedSession && current.current.control?.sessionId !== expectedSession) {
			return;
		}

		expansionRevision.current += 1;
		setExpanded(value);

		if (!value) {
			void browser.storage.local.set({ [PAGE_OFFER_DISMISSED_STORAGE_KEY]: true }).catch(() => {
				if (alive.current) {
					setError(t('page.offerSaveFailed'));
				}
			});
		}
	}, []);

	const command = useCallback(
		async (input: PageControlCommand) => {
			const page = current.current;

			if (!page.control || page.tabId === null) {
				return;
			}

			revision.current += 1;
			const token = ++commandRevision.current;
			const key = `${page.tabId}:${page.control.sessionId}`;
			const isCurrent = () =>
				alive.current && commandRevision.current === token && identity.current === key;

			setBusy(true);
			setError(null);

			try {
				const next = await backend.controlPage({
					...input,
					expectedTabId: page.tabId,
					sessionId: page.control.sessionId,
				});

				if (isCurrent()) {
					await apply(next);
				}
			} catch (error) {
				if (isCurrent()) {
					setError(t(translationErrorKey(error)));
				}
			} finally {
				if (isCurrent()) {
					setBusy(false);
				}
			}
		},
		[backend, apply, t],
	);

	return useMemo(
		() => ({ ...result, expanded, toggle, command, busy, error, loaded }),
		[result, expanded, toggle, command, busy, error, loaded],
	);
}

function samePageControlResult(
	left: PageControlStateResult,
	right: PageControlStateResult,
): boolean {
	if (left.tabId !== right.tabId) {
		return false;
	}

	if (left.control === null || right.control === null) {
		return left.control === right.control;
	}

	return samePageControl(left.control, right.control);
}

function samePageControl(left: PageControlState, right: PageControlState): boolean {
	const leftSnapshot = left.snapshot;
	const rightSnapshot = right.snapshot;
	const leftProgress = leftSnapshot.progress;
	const rightProgress = rightSnapshot.progress;
	const leftError = leftSnapshot.error;
	const rightError = rightSnapshot.error;

	return (
		left.sessionId === right.sessionId &&
		left.origin === right.origin &&
		left.declaredLanguage === right.declaredLanguage &&
		left.sourceLanguage === right.sourceLanguage &&
		left.targetLanguage === right.targetLanguage &&
		left.phase === right.phase &&
		sameLocalizedMessage(left.message, right.message) &&
		left.autoEligible === right.autoEligible &&
		left.autoTranslate === right.autoTranslate &&
		left.revoked === right.revoked &&
		leftSnapshot.state === rightSnapshot.state &&
		leftSnapshot.sourceLanguage === rightSnapshot.sourceLanguage &&
		leftSnapshot.targetLanguage === rightSnapshot.targetLanguage &&
		leftSnapshot.counts.applied === rightSnapshot.counts.applied &&
		leftSnapshot.counts.failed === rightSnapshot.counts.failed &&
		leftSnapshot.counts.skipped === rightSnapshot.counts.skipped &&
		leftSnapshot.counts.deferred === rightSnapshot.counts.deferred &&
		leftSnapshot.hasAppliedContent === rightSnapshot.hasAppliedContent &&
		leftSnapshot.hasRestorationConflicts === rightSnapshot.hasRestorationConflicts &&
		((leftProgress === undefined && rightProgress === undefined) ||
			(leftProgress !== undefined &&
				rightProgress !== undefined &&
				leftProgress.completed === rightProgress.completed &&
				leftProgress.total === rightProgress.total &&
				leftProgress.percentage === rightProgress.percentage)) &&
		((leftError === null && rightError === null) ||
			(leftError !== null &&
				rightError !== null &&
				leftError.code === rightError.code &&
				JSON.stringify(leftError.details) === JSON.stringify(rightError.details)))
	);
}
