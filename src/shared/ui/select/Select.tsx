import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';

import { cx } from '../utils';

import './select.css';

export interface SelectOption {
	value: string;
	label: string;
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

const SEARCH_NAVIGATION_KEYS = new Set([
	'ArrowDown',
	'ArrowUp',
	'Home',
	'End',
	'Enter',
	'Escape',
	'Tab',
]);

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
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState('');
	const [activeIndex, setActiveIndex] = useState(-1);

	const rootRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const searchRef = useRef<HTMLInputElement>(null);

	const listId = useId();

	const selectedLabel = options.find((option) => option.value === value)?.label;

	const visibleOptions = useMemo(() => {
		const normalizedQuery = query.trim().toLowerCase();
		if (!searchable || normalizedQuery === '') {
			return options;
		}

		return options.filter((option) => option.label.toLowerCase().includes(normalizedQuery));
	}, [options, query, searchable]);

	const activeIndexInRange = activeIndex >= 0 && activeIndex < visibleOptions.length;
	const activeOptionId = activeIndexInRange ? `${listId}-option-${activeIndex}` : undefined;

	useEffect(() => {
		if (!open) {
			return;
		}

		const handlePointerDown = (event: PointerEvent) => {
			if (!rootRef.current?.contains(event.target as Node)) {
				setOpen(false);
				setQuery('');
				setActiveIndex(-1);
			}
		};

		document.addEventListener('pointerdown', handlePointerDown);

		return () => document.removeEventListener('pointerdown', handlePointerDown);
	}, [open]);

	useEffect(() => {
		if (open && searchable) {
			searchRef.current?.focus();
		}
	}, [open, searchable]);

	useEffect(() => {
		if (!open || !activeIndexInRange) {
			return;
		}

		document
			.getElementById(`${listId}-option-${activeIndex}`)
			?.scrollIntoView({ block: 'nearest' });
	}, [activeIndex, activeIndexInRange, open, listId]);

	function openList() {
		setOpen(true);
		setQuery('');
		setActiveIndex(
			Math.max(
				0,
				options.findIndex((option) => option.value === value),
			),
		);
	}

	function close(returnFocus: boolean) {
		setOpen(false);
		setQuery('');
		setActiveIndex(-1);

		if (returnFocus) {
			triggerRef.current?.focus();
		}
	}

	function selectOption(option: SelectOption) {
		onChange(option.value);
		close(true);
	}

	function moveActive(delta: number) {
		const count = visibleOptions.length;
		if (count === 0) {
			return;
		}

		setActiveIndex((current) => {
			const next = current + delta;

			if (next < 0) {
				return 0;
			}

			if (next >= count) {
				return count - 1;
			}

			return next;
		});
	}

	function moveActiveToEdge(edge: 'first' | 'last') {
		if (visibleOptions.length === 0) {
			return;
		}

		setActiveIndex(edge === 'first' ? 0 : visibleOptions.length - 1);
	}

	function selectActiveOption() {
		const option = visibleOptions[activeIndex];
		if (option) {
			selectOption(option);
		}
	}

	function handleListNavigation(event: KeyboardEvent<HTMLElement>) {
		switch (event.key) {
			case 'ArrowDown':
				event.preventDefault();
				moveActive(1);
				break;

			case 'ArrowUp':
				event.preventDefault();
				moveActive(-1);
				break;

			case 'Home':
				event.preventDefault();
				moveActiveToEdge('first');
				break;

			case 'End':
				event.preventDefault();
				moveActiveToEdge('last');
				break;

			case 'Enter':
			case ' ':
				event.preventDefault();
				selectActiveOption();
				break;

			case 'Escape':
				event.preventDefault();
				close(true);
				break;

			case 'Tab':
				close(false);
				break;
		}
	}

	function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
		if (!open) {
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault();
				openList();
			}

			return;
		}

		if (
			event.key.length === 1 &&
			event.key !== ' ' &&
			!event.altKey &&
			!event.ctrlKey &&
			!event.metaKey
		) {
			const char = event.key.toLowerCase();
			const index = visibleOptions.findIndex((option) =>
				option.label.toLowerCase().startsWith(char),
			);

			if (index >= 0) {
				setActiveIndex(index);
			}

			return;
		}

		handleListNavigation(event);
	}

	function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		if (SEARCH_NAVIGATION_KEYS.has(event.key)) {
			handleListNavigation(event);
		}
	}

	function handleSearchChange(newQuery: string) {
		setQuery(newQuery);
		setActiveIndex(newQuery.trim() === '' ? -1 : 0);
	}

	return (
		<div
			ref={rootRef}
			className={cx('gl-select', `gl-select--${tone}`, `gl-select--align-${align}`)}
		>
			<button
				ref={triggerRef}
				type="button"
				className="gl-select__trigger"
				role="combobox"
				aria-expanded={open}
				aria-haspopup="listbox"
				aria-controls={open ? listId : undefined}
				aria-activedescendant={open && !searchable ? activeOptionId : undefined}
				aria-label={ariaLabel}
				disabled={disabled}
				onClick={() => (open ? close(false) : openList())}
				onKeyDown={handleTriggerKeyDown}
			>
				<span className="gl-select__value">{selectedLabel ?? placeholder ?? ''}</span>

				<ChevronDown className="gl-select__chevron" size={16} aria-hidden="true" />
			</button>

			{open && (
				<div className="gl-select__popover">
					{searchable && (
						<div className="gl-select__search">
							<input
								ref={searchRef}
								type="text"
								className="gl-select__search-input"
								value={query}
								placeholder={searchPlaceholder}
								aria-label={searchPlaceholder}
								aria-controls={listId}
								aria-activedescendant={activeOptionId}
								onChange={(event) => handleSearchChange(event.target.value)}
								onKeyDown={handleSearchKeyDown}
							/>
						</div>
					)}

					<ul id={listId} className="gl-select__list" role="listbox" aria-label={ariaLabel}>
						{visibleOptions.map((option, index) => (
							<li
								key={option.value}
								id={`${listId}-option-${index}`}
								className={cx(
									'gl-select__option',
									option.value === value && 'gl-select__option--selected',
									index === activeIndex && 'gl-select__option--active',
								)}
								role="option"
								aria-selected={option.value === value}
								onMouseEnter={() => setActiveIndex(index)}
								onClick={() => selectOption(option)}
							>
								{option.label}
							</li>
						))}

						{visibleOptions.length === 0 && (
							<li className="gl-select__no-results">{noResultsLabel}</li>
						)}
					</ul>
				</div>
			)}
		</div>
	);
}
