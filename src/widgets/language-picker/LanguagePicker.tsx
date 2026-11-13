import { Combobox, ComboboxInput, ComboboxOption, ComboboxOptions } from '@headlessui/react';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';

import { getLanguageInfo } from '@/shared/languages';
import type { LanguageInfo, LanguageOption } from '@/shared/languages';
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
}

export function LanguagePicker({
	open,
	value,
	options,
	onPick,
	onClose,
	ariaLabel,
	searchPlaceholder = 'Search languages',
	noResultsLabel = 'No matches',
}: LanguagePickerProps) {
	const [query, setQuery] = useState('');
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);

	const visibleOptions = options.filter((option) =>
		option.label.toLowerCase().includes(query.trim().toLowerCase()),
	);

	useEffect(() => {
		if (!open) {
			return;
		}

		searchRef.current?.focus();

		// Headless UI only scrolls on user navigation; opening the picker should
		// reveal where the current selection sits in the list, centered in the
		// scroll viewport. scrollIntoView would also scroll outer containers and
		// lands unpredictably while the pane is still transitioning, so the list
		// is scrolled explicitly after the layout settles.
		// The picker pane becomes visible with a short transition; scrolling
		// immediately can be reset by the layout settling, so the centering
		// runs after the pane is revealed, with smooth behavior overridden to
		// land exactly on the centered offset.
		const timer = window.setTimeout(() => {
			const list = listRef.current;
			const selected = list?.querySelector<HTMLElement>(
				'.gl-language-picker__option[data-selected]',
			);

			if (!list || !selected) {
				return;
			}

			const offset = selected.offsetTop - (list.clientHeight - selected.offsetHeight) / 2;

			list.style.scrollBehavior = 'auto';
			list.scrollTop = Math.max(0, offset);
			list.style.scrollBehavior = '';
		}, 200);

		return () => window.clearTimeout(timer);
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
										</ComboboxOption>
									))}

									{visibleOptions.length === 0 && (
										<div className="gl-language-picker__no-results">{noResultsLabel}</div>
									)}
								</ComboboxOptions>
							</div>

							<div className="gl-language-picker__info-pane" aria-live="polite">
								<LanguageInfoCard info={getLanguageInfo(infoCode)} />
							</div>
						</>
					);
				}}
			</Combobox>
		</div>
	);
}

function LanguageInfoCard({ info }: { info: LanguageInfo }) {
	const nativeNameShown = info.nativeName !== '' && info.nativeName !== info.name;

	return (
		<div className="gl-language-info" data-testid="language-info">
			<p className="gl-language-info__name">{info.name}</p>

			{nativeNameShown && <p className="gl-language-info__native-name">{info.nativeName}</p>}

			<span className="gl-language-info__code">{info.code}</span>

			<div className="gl-language-info__details">
				<p className="gl-language-info__details-line">Available for on-device translation</p>
			</div>
		</div>
	);
}
