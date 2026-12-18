import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PageControlCommand, PageControlStateResult } from '@/shared/messaging';
import { describeTranslationError } from '@/shared/translation-errors';
import { PAGE_CARD_STORAGE_KEY } from '@/shared/page-controls';
import type { PopupBackend } from './backend';

export function usePageControls(backend: Pick<PopupBackend, 'getPageControl' | 'controlPage'>) {
	const [result, setResult] = useState<PageControlStateResult>({ tabId: null, control: null });
	const [expanded, setExpanded] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [loaded, setLoaded] = useState(false);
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
		const resultChanged = JSON.stringify(current.current) !== JSON.stringify(next);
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
			const stored = key ? await browser.storage.session.get(PAGE_CARD_STORAGE_KEY + key) : {};

			if (alive.current && identity.current === key && expansionRevision.current === token) {
				setExpanded(stored[PAGE_CARD_STORAGE_KEY + key] === true);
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
					setError('Couldn’t read the current page. Try again.');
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
			if (phase && ['preparing', 'downloading', 'translating', 'restoring'].includes(phase)) {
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
	}, [backend, apply]);

	const toggle = useCallback((value: boolean, expectedSession?: string) => {
		if (expectedSession && current.current.control?.sessionId !== expectedSession) {
			return;
		}

		expansionRevision.current += 1;
		setExpanded(value);
		const key = identity.current;

		if (key) {
			void browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + key]: value }).catch(() => {
				if (alive.current && identity.current === key) {
					setError('Couldn’t save the panel preference.');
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
					setError(describeTranslationError(error));
				}
			} finally {
				if (isCurrent()) {
					setBusy(false);
				}
			}
		},
		[backend, apply],
	);

	return useMemo(
		() => ({ ...result, expanded, toggle, command, busy, error, loaded }),
		[result, expanded, toggle, command, busy, error, loaded],
	);
}
