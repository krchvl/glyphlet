import { Combobox, ComboboxInput, ComboboxOption, ComboboxOptions } from '@headlessui/react';
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';

import { getLanguageInfo } from '@/shared/languages';
import type { LanguageInfo, LanguageOption } from '@/shared/languages';
import { Button, cx } from '@/shared/ui';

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

	const visibleOptions = options.filter((option) =>
		option.label.toLowerCase().includes(query.trim().toLowerCase()),
	);

	useEffect(() => {
		if (!open) {
			return;
		}

		searchRef.current?.focus();

		// Headless UI only scrolls on user navigation; opening the picker should
		// reveal where the current selection sits in the list.
		document
			.querySelector('.gl-language-picker__option[data-selected]')
			?.scrollIntoView({ block: 'center', behavior: 'smooth' });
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
			<Button
				variant="secondary"
				aria-label="Close"
				onClick={onClose}
				className="gl-language-picker__close"
			>
				<X size={18} aria-hidden="true" />
			</Button>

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
