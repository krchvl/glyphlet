import {
	Combobox,
	ComboboxInput,
	ComboboxOption,
	ComboboxOptions,
	FocusTrap,
	FocusTrapFeatures,
} from '@headlessui/react';
import { Download, X } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';

import type { CatalogPairStatus } from '@/shared/messaging';
import { capitalizeLanguageName, getLanguageInfo, pairKey } from '@/shared/languages';
import type { LanguageOption } from '@/shared/languages';
import { formatBytes, formatInstalledDate } from '@/shared/format';
import { useLocale, useT } from '@/shared/i18n/react';
import type { MessageKey } from '@/shared/i18n/catalogs/en';
import { IconButton, cx } from '@/shared/ui';

import './language-picker.css';

export interface LanguagePickerProps {
	open: boolean;
	value: string;
	options: LanguageOption[];
	onPick: (value: string) => void;
	onClose: () => void;
	ariaLabel: string;
	searchPlaceholder?: string;
	noResultsLabel?: string;
	side?: PickerSide;
	oppositeValue?: string;
	pairStatuses?: Record<string, CatalogPairStatus>;
}

export type PickerSide = 'source' | 'target';

const RESTORE_ATTEMPT_DELAYS_MS = [0, 30, 80];

export const LanguagePicker = memo(function LanguagePicker({
	open,
	value,
	options,
	onPick,
	onClose,
	ariaLabel,
	searchPlaceholder,
	noResultsLabel,
	side,
	oppositeValue,
	pairStatuses,
}: LanguagePickerProps) {
	const t = useT();
	const placeholder = searchPlaceholder ?? t('language.search');
	const noResults = noResultsLabel ?? t('language.noResults');
	const [query, setQuery] = useState('');
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const previousFocusRef = useRef<HTMLElement | null>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const restoreTimersRef = useRef<Set<number>>(new Set());
	const installedLanguages = useMemo(() => getInstalledLanguageCodes(pairStatuses), [pairStatuses]);

	useEffect(() => {
		const timers = restoreTimersRef.current;

		return () => {
			for (const timer of timers) {
				window.clearTimeout(timer);
			}

			timers.clear();
		};
	}, []);

	// The picker is a full-surface dialog: returning focus to the element that
	// opened it keeps keyboard users anchored when it closes. The capture runs
	// as a layout effect declared before the search-focus one, so it records
	// the trigger before the picker moves focus into the search field. The
	// restore is deferred past Headless's own close-time refocus and only wins
	// when focus is still owned by the picker (or already lost to nothing),
	// so a caller's own focus restore is never undone.
	useLayoutEffect(() => {
		if (!open) {
			return;
		}

		const restoreTimers = restoreTimersRef.current;

		for (const timer of restoreTimers) {
			window.clearTimeout(timer);
		}

		restoreTimers.clear();

		const active = document.activeElement;
		const root = rootRef.current;

		previousFocusRef.current = active instanceof HTMLElement ? active : null;

		return () => {
			const previous = previousFocusRef.current;

			previousFocusRef.current = null;

			if (!previous?.isConnected) {
				return;
			}

			// Headless's own close-time refocus lands on the input a tick after
			// the close render (through a requestAnimationFrame), so the restore
			// is retried across a few macrotasks and stops as soon as focus no
			// longer belongs to the picker.
			for (const delay of RESTORE_ATTEMPT_DELAYS_MS) {
				const timer = window.setTimeout(() => {
					restoreTimers.delete(timer);

					const active = document.activeElement;
					const focusIsInside = root?.contains(active) ?? false;
					const focusIsLost = active === document.body || active === null;

					if ((focusIsInside || focusIsLost) && previous.isConnected) {
						previous.focus();
					}
				}, delay);

				restoreTimers.add(timer);
			}
		};
	}, [open]);

	const visibleOptions = options.filter((option) =>
		option.label.toLowerCase().includes(query.trim().toLowerCase()),
	);

	useLayoutEffect(() => {
		if (!open) {
			return;
		}

		searchRef.current?.focus({ preventScroll: true });

		const list = listRef.current;

		if (!list) {
			return;
		}

		// Headless UI scrolls the selected option into view with
		// `block: "nearest"` on the frame after the picker opens, landing it at
		// the bottom edge of the list. This layout effect runs before that
		// frame: the native scrollIntoView is disabled and the list starts at
		// its top, so the pane fades in without a jump. The patch is lifted on
		// close so keyboard navigation scrolls again.
		const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
		HTMLElement.prototype.scrollIntoView = function scrollIntoViewNoop() {};

		list.style.scrollBehavior = 'auto';
		list.scrollTop = 0;
		list.style.scrollBehavior = '';

		return () => {
			HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
		};
	}, [open]);

	useEffect(() => {
		if (!open) {
			return;
		}

		// Glide to the selected language immediately after the layout effect
		// pinned the list to its top; the smooth animation runs during the pane
		// fade-in.
		const list = listRef.current;
		const selected = list?.querySelector<HTMLElement>('.gl-language-picker__option[data-selected]');

		if (!list || !selected) {
			return;
		}

		const offset = selected.offsetTop - (list.clientHeight - selected.offsetHeight) / 2;

		list.scrollTo({ top: Math.max(0, offset), behavior: 'smooth' });
	}, [open]);

	function handleQueryChange(event: ChangeEvent<HTMLInputElement>) {
		setQuery(event.target.value);
	}

	function handleMachineClose() {
		setQuery('');
		onClose();
	}

	return (
		<div
			ref={rootRef}
			className={cx('gl-language-picker', open && 'gl-language-picker--open')}
			role="dialog"
			aria-label={ariaLabel}
			onClick={(event) => {
				// Clicks on the overlay background (not on the panes) close the
				// picker, mirroring how a dropdown closes on outside clicks.
				if (event.target === event.currentTarget) {
					handleMachineClose();
				}
			}}
		>
			<FocusTrap
				as="div"
				className="gl-language-picker__trap"
				features={open ? FocusTrapFeatures.TabLock : FocusTrapFeatures.None}
			>
				<IconButton
					tone="light"
					icon={<X size={18} />}
					label={t('common.close')}
					onClick={onClose}
					className="gl-language-picker__close"
				/>

				<Combobox
					value={value}
					onChange={(nextValue) => {
						if (nextValue !== null) {
							onPick(nextValue);
						}
					}}
					onClose={handleMachineClose}
					immediate
				>
					{({ activeOption }) => {
						const infoCode = typeof activeOption === 'string' ? activeOption : value;

						return (
							<>
								<div className="gl-language-picker__list-pane">
									<div className="gl-language-picker__search">
										<ComboboxInput
											ref={searchRef}
											className="gl-language-picker__search-input"
											placeholder={placeholder}
											aria-label={placeholder}
											displayValue={() => ''}
											onChange={handleQueryChange}
										/>
									</div>

									<ComboboxOptions
										ref={listRef}
										static
										modal={false}
										className="gl-language-picker__list"
										aria-label={ariaLabel}
									>
										{visibleOptions.map((option) => (
											<ComboboxOption
												key={option.value}
												value={option.value}
												disabled={option.disabled}
												className="gl-language-picker__option"
											>
												<span className="gl-language-picker__option-label">{option.label}</span>

												{installedLanguages.has(option.value) && (
													<Download
														className="gl-language-picker__option-download"
														size={14}
														aria-hidden="true"
													/>
												)}
											</ComboboxOption>
										))}

										{visibleOptions.length === 0 && (
											<div className="gl-language-picker__no-results">{noResults}</div>
										)}
									</ComboboxOptions>
								</div>

								<div className="gl-language-picker__info-pane" aria-live="polite">
									<LanguageInfoCard
										code={infoCode}
										pairStatus={readPairStatus(pairStatuses, side, oppositeValue, infoCode)}
									/>
								</div>
							</>
						);
					}}
				</Combobox>
			</FocusTrap>
		</div>
	);
});

function readPairStatus(
	pairStatuses: Record<string, CatalogPairStatus> | undefined,
	side: PickerSide | undefined,
	oppositeValue: string | undefined,
	infoCode: string,
): CatalogPairStatus | undefined {
	if (pairStatuses === undefined || side === undefined || oppositeValue === undefined) {
		return undefined;
	}

	const key =
		side === 'source' ? pairKey(infoCode, oppositeValue) : pairKey(oppositeValue, infoCode);

	return pairStatuses[key];
}

// A language counts as downloaded when any executable pair involving it has
// its route models installed, in either direction.
function getInstalledLanguageCodes(pairStatuses?: Record<string, CatalogPairStatus>): Set<string> {
	const languages = new Set<string>();

	if (pairStatuses === undefined) {
		return languages;
	}

	for (const status of Object.values(pairStatuses)) {
		if (status.status === 'installed' || status.status === 'loaded') {
			languages.add(status.sourceLanguage);
			languages.add(status.targetLanguage);
		}
	}

	return languages;
}

const STATUS_TITLE_KEYS = {
	loaded: 'models.status.loaded',
	installed: 'models.status.installed',
	not_installed: 'models.status.available',
	downloading: 'models.status.downloading',
} as const satisfies Record<CatalogPairStatus['status'], MessageKey>;

const STATUS_DOT_CLASSES: Record<CatalogPairStatus['status'], string> = {
	loaded: 'gl-language-info__dot--loaded',
	installed: 'gl-language-info__dot--installed',
	not_installed: 'gl-language-info__dot--pending',
	downloading: 'gl-language-info__dot--pending',
};

function statusLines(
	pair: CatalogPairStatus,
	t: (key: MessageKey, params?: Record<string, string | number>) => string,
	locale: string,
): string[] {
	if (pair.status === 'downloading') {
		return [];
	}

	const onDevice = pair.status === 'installed' || pair.status === 'loaded';
	const lines: string[] = [];

	if (onDevice && pair.installedAt !== undefined) {
		lines.push(t('models.downloaded', { date: formatInstalledDate(pair.installedAt, locale) }));
	}

	const size = onDevice
		? pair.installedBytes !== undefined
			? t('language.info.sizeOnDevice', { size: formatBytes(pair.installedBytes, locale) })
			: null
		: pair.downloadBytes !== undefined
			? t('language.info.sizeToDownload', { size: formatBytes(pair.downloadBytes, locale) })
			: null;

	if (size !== null) {
		lines.push(size);
	}

	return lines;
}

function LanguageInfoCard({ code, pairStatus }: { code: string; pairStatus?: CatalogPairStatus }) {
	const t = useT();
	const locale = useLocale();
	const info = getLanguageInfo(code, locale);
	const name = capitalizeLanguageName(info.name);
	const nativeName = capitalizeLanguageName(info.nativeName);
	const nativeNameShown = nativeName !== '' && nativeName.toLowerCase() !== name.toLowerCase();
	const dotClass =
		pairStatus === undefined
			? 'gl-language-info__dot--pending'
			: STATUS_DOT_CLASSES[pairStatus.status];
	const metaLines = pairStatus === undefined ? [] : statusLines(pairStatus, t, locale);

	return (
		<div className="gl-language-info" data-testid="language-info">
			<p className="gl-language-info__name">{name}</p>

			{nativeNameShown && <p className="gl-language-info__native-name">{nativeName}</p>}

			<dl className="gl-language-info__list">
				<div className="gl-language-info__row">
					<dt className="gl-language-info__term">{t('language.info.code')}</dt>
					<dd className="gl-language-info__value">{info.code}</dd>
				</div>

				{info.script && (
					<div className="gl-language-info__row">
						<dt className="gl-language-info__term">{t('language.info.script')}</dt>
						<dd className="gl-language-info__value">{info.script}</dd>
					</div>
				)}

				<div className="gl-language-info__row">
					<dt className="gl-language-info__term">{t('language.info.onDevice')}</dt>
					<dd className="gl-language-info__value">
						<span className="gl-language-info__status">
							<span className={cx('gl-language-info__dot', dotClass)} aria-hidden="true" />

							{t(STATUS_TITLE_KEYS[pairStatus?.status ?? 'not_installed'])}
						</span>
					</dd>
				</div>
			</dl>

			{metaLines.length > 0 && (
				<div className="gl-language-info__meta">
					{metaLines.map((line) => (
						<span key={line}>{line}</span>
					))}
				</div>
			)}
		</div>
	);
}
