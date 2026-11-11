import {
	Combobox,
	ComboboxButton,
	ComboboxInput,
	ComboboxOption,
	ComboboxOptions,
	Listbox,
	ListboxButton,
	ListboxOption,
	ListboxOptions,
} from '@headlessui/react';
import { ChevronDown } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { ChangeEvent, ComponentPropsWithRef, KeyboardEvent } from 'react';

import { cx } from '../utils';

import './select.css';

function TriggerButton({ ref, ...props }: ComponentPropsWithRef<'button'>) {
	// Headless UI pins its own combobox trigger to tabIndex -1 because its
	// canonical pattern keeps the input mounted; this Select unmounts the input
	// when closed, so the trigger must remain the keyboard tab stop.
	return <button ref={ref} {...props} tabIndex={0} type="button" />;
}

export interface SelectOption {
	value: string;
	label: string;
	disabled?: boolean;
}

export interface SelectProps {
	value: string;
	options: SelectOption[];
	onChange: (value: string) => void;
	ariaLabel: string;
	placeholder?: string;
	searchable?: boolean;
	tone?: 'dark' | 'light';
	align?: 'left' | 'right';
	searchPlaceholder?: string;
	noResultsLabel?: string;
	disabled?: boolean;
}

export function Select({
	value,
	options,
	onChange,
	ariaLabel,
	placeholder,
	searchable = false,
	tone = 'light',
	align = 'left',
	searchPlaceholder = 'Search',
	noResultsLabel = 'No matches',
	disabled = false,
}: SelectProps) {
	const [query, setQuery] = useState('');
	const rootRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);

	const selectedLabel = options.find((option) => option.value === value)?.label;

	const visibleOptions = useMemo(() => {
		const normalizedQuery = query.trim().toLowerCase();
		if (!searchable || normalizedQuery === '') {
			return options;
		}

		return options.filter((option) => option.label.toLowerCase().includes(normalizedQuery));
	}, [options, query, searchable]);

	function handleQueryChange(event: ChangeEvent<HTMLInputElement>) {
		setQuery(event.target.value);
	}

	function handleComboboxClose() {
		setQuery('');

		// Closing from inside (Escape, selection) leaves focus on the unmounted
		// input, so it moves back to the trigger; an outside click has already
		// placed focus elsewhere and must not steal it back.
		if (rootRef.current?.contains(document.activeElement)) {
			triggerRef.current?.focus();
		}
	}

	function handleComboboxTabKey(event: KeyboardEvent<HTMLElement>) {
		if (event.key !== 'Tab') {
			return;
		}

		// Headless UI commits the active option on Tab; this Select closes
		// without selecting. The library Tab handling is bypassed and replaced
		// with its own Escape path, while the browser still moves focus.
		event.stopPropagation();
		event.target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	}

	const triggerContent = (
		<>
			<span className="gl-select__value">{selectedLabel ?? placeholder ?? ''}</span>

			<ChevronDown className="gl-select__chevron" size={16} aria-hidden="true" />
		</>
	);

	return (
		<div
			ref={rootRef}
			className={cx('gl-select', `gl-select--${tone}`, `gl-select--align-${align}`)}
			onKeyDownCapture={searchable ? handleComboboxTabKey : undefined}
		>
			{searchable ? (
				<Combobox
					value={value}
					onChange={(nextValue) => {
						if (nextValue !== null) {
							onChange(nextValue);
						}
					}}
					disabled={disabled}
					onClose={handleComboboxClose}
				>
					{({ open }) => (
						<>
							<ComboboxButton
								as={TriggerButton}
								ref={triggerRef}
								className="gl-select__trigger"
								aria-label={ariaLabel}
							>
								{triggerContent}
							</ComboboxButton>

							{open && (
								<div className="gl-select__popover">
									<div className="gl-select__search">
										<ComboboxInput
											className="gl-select__search-input"
											placeholder={searchPlaceholder}
											aria-label={searchPlaceholder}
											autoFocus
											displayValue={() => ''}
											onChange={handleQueryChange}
										/>
									</div>

									<ComboboxOptions className="gl-select__list" aria-label={ariaLabel}>
										{visibleOptions.map((option) => (
											<ComboboxOption
												key={option.value}
												value={option.value}
												disabled={option.disabled}
												className="gl-select__option"
											>
												<span className="gl-select__option-label">{option.label}</span>
											</ComboboxOption>
										))}

										{visibleOptions.length === 0 && (
											<div className="gl-select__no-results">{noResultsLabel}</div>
										)}
									</ComboboxOptions>
								</div>
							)}
						</>
					)}
				</Combobox>
			) : (
				<Listbox value={value} onChange={onChange} disabled={disabled}>
					{({ open }) => (
						<>
							<ListboxButton ref={triggerRef} className="gl-select__trigger" aria-label={ariaLabel}>
								{triggerContent}
							</ListboxButton>

							{open && (
								<div className="gl-select__popover">
									<ListboxOptions className="gl-select__list" aria-label={ariaLabel}>
										{options.map((option) => (
											<ListboxOption
												key={option.value}
												value={option.value}
												disabled={option.disabled}
												className="gl-select__option"
											>
												<span className="gl-select__option-label">{option.label}</span>
											</ListboxOption>
										))}
									</ListboxOptions>
								</div>
							)}
						</>
					)}
				</Listbox>
			)}
		</div>
	);
}
