import { Combobox, ComboboxInput, ComboboxOption, ComboboxOptions } from '@headlessui/react';
import { Download, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';

import type { CatalogPairStatus } from '@/shared/messaging';
import { getLanguageInfo, pairKey } from '@/shared/languages';
import type { LanguageInfo, LanguageOption } from '@/shared/languages';
import { formatBytes, formatInstalledDate } from '@/shared/format';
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

export function LanguagePicker({
	open,
	value,
	options,
	onPick,
	onClose,
	ariaLabel,
	searchPlaceholder = 'Search languages',
	noResultsLabel = 'No matches',
	side,
	oppositeValue,
	pairStatuses,
}: LanguagePickerProps) {
	const [query, setQuery] = useState('');
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);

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
			<IconButton
				tone="light"
				icon={<X size={18} />}
				label="Close"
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
										placeholder={searchPlaceholder}
										aria-label={searchPlaceholder}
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

											{isLanguageInstalled(option.value, pairStatuses) && (
												<Download
													className="gl-language-picker__option-download"
													size={14}
													aria-hidden="true"
												/>
											)}
										</ComboboxOption>
									))}

									{visibleOptions.length === 0 && (
										<div className="gl-language-picker__no-results">{noResultsLabel}</div>
									)}
								</ComboboxOptions>
							</div>

							<div className="gl-language-picker__info-pane" aria-live="polite">
								<LanguageInfoCard
									info={getLanguageInfo(infoCode)}
									pairStatus={readPairStatus(pairStatuses, side, oppositeValue, infoCode)}
								/>
							</div>
						</>
					);
				}}
			</Combobox>
		</div>
	);
}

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
function isLanguageInstalled(
	code: string,
	pairStatuses?: Record<string, CatalogPairStatus>,
): boolean {
	if (pairStatuses === undefined) {
		return false;
	}

	return Object.values(pairStatuses).some(
		(status) =>
			status.status === 'installed' &&
			(status.sourceLanguage === code || status.targetLanguage === code),
	);
}

const STATUS_TITLES: Record<CatalogPairStatus['status'], string> = {
	installed: 'Installed',
	not_installed: 'Needs download',
	downloading: 'Downloading…',
};

function statusLines(pair: CatalogPairStatus): string[] {
	if (pair.status === 'downloading') {
		return [];
	}

	const lines: string[] = [];

	if (pair.status === 'installed' && pair.installedAt !== undefined) {
		lines.push(`Downloaded ${formatInstalledDate(pair.installedAt)}`);
	}

	const size =
		pair.status === 'installed'
			? pair.installedBytes !== undefined
				? `${formatBytes(pair.installedBytes)} on this device`
				: null
			: pair.downloadBytes !== undefined
				? `${formatBytes(pair.downloadBytes)} to download`
				: null;

	if (size !== null) {
		lines.push(size);
	}

	return lines;
}

function LanguageInfoCard({
	info,
	pairStatus,
}: {
	info: LanguageInfo;
	pairStatus?: CatalogPairStatus;
}) {
	const nativeNameShown = info.nativeName !== '' && info.nativeName !== info.name;
	const installed = pairStatus?.status === 'installed';
	const metaLines = pairStatus === undefined ? [] : statusLines(pairStatus);

	return (
		<div className="gl-language-info" data-testid="language-info">
			<p className="gl-language-info__name">{info.name}</p>

			{nativeNameShown && <p className="gl-language-info__native-name">{info.nativeName}</p>}

			<dl className="gl-language-info__list">
				<div className="gl-language-info__row">
					<dt className="gl-language-info__term">Code</dt>
					<dd className="gl-language-info__value">{info.code}</dd>
				</div>

				{info.script && (
					<div className="gl-language-info__row">
						<dt className="gl-language-info__term">Script</dt>
						<dd className="gl-language-info__value">{info.script}</dd>
					</div>
				)}

				<div className="gl-language-info__row">
					<dt className="gl-language-info__term">Direction</dt>
					<dd className="gl-language-info__value">
						{info.rightToLeft ? 'Right-to-left' : 'Left-to-right'}
					</dd>
				</div>

				<div className="gl-language-info__row">
					<dt className="gl-language-info__term">On this device</dt>
					<dd className="gl-language-info__value">
						{pairStatus === undefined ? (
							'Available for on-device translation'
						) : (
							<span className="gl-language-info__status">
								<span
									className={cx(
										'gl-language-info__dot',
										installed
											? 'gl-language-info__dot--installed'
											: 'gl-language-info__dot--pending',
									)}
									aria-hidden="true"
								/>

								{STATUS_TITLES[pairStatus.status]}
							</span>
						)}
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
