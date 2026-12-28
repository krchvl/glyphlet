import { ArrowRightLeft, ChevronDown } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';

import { useT } from '@/shared/i18n/react';
import { IconButton } from '@/shared/ui';
import { cx } from '@/shared/ui';
import type { CatalogPairStatus } from '@/shared/messaging';
import { AUTO_SOURCE } from '@/shared/languages';
import type { LanguageOption } from '@/shared/languages';

import { LanguagePicker } from '@/widgets/language-picker';
import type { PickerSide } from '@/widgets/language-picker';

import './language-bar.css';

export interface LanguageBarProps {
	sourceValue: string;
	targetValue: string;
	sourceOptions: LanguageOption[];
	targetOptions: LanguageOption[];
	onSourceChange: (value: string) => void;
	onTargetChange: (value: string) => void;
	onSwap: () => void;
	swapDisabled?: boolean;
	pairStatuses?: Record<string, CatalogPairStatus>;
}

export const LanguageBar = memo(function LanguageBar({
	sourceValue,
	targetValue,
	sourceOptions,
	targetOptions,
	onSourceChange,
	onTargetChange,
	onSwap,
	swapDisabled = false,
	pairStatuses,
}: LanguageBarProps) {
	const t = useT();
	const [pickerSide, setPickerSide] = useState<PickerSide | null>(null);
	const [lastPickerSide, setLastPickerSide] = useState<PickerSide>('source');
	const [swapCount, setSwapCount] = useState(0);
	const pickerSideRef = useRef<PickerSide | null>(null);
	const sourceChipRef = useRef<HTMLButtonElement>(null);
	const targetChipRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		pickerSideRef.current = pickerSide;
	}, [pickerSide]);

	const sourceLabel = useMemo(
		() => optionLabel(sourceOptions, sourceValue),
		[sourceOptions, sourceValue],
	);
	const targetLabel = useMemo(
		() => optionLabel(targetOptions, targetValue),
		[targetOptions, targetValue],
	);
	const side = pickerSide ?? lastPickerSide;
	const sourcePickerOptions = useMemo(
		() => pickerOptionsFor(sourceOptions, targetValue),
		[sourceOptions, targetValue],
	);
	const targetPickerOptions = useMemo(
		() => pickerOptionsFor(targetOptions, sourceValue),
		[targetOptions, sourceValue],
	);

	// The language already chosen on the opposite side is disabled so source and
	// target can never hold the same language.
	function togglePicker(side: PickerSide) {
		// The picker can also be closed by Headless UI's own outside-click
		// handling before this handler runs, so the latest side is read from a
		// ref instead of the possibly stale state.
		if (pickerSideRef.current === side) {
			pickerSideRef.current = null;
			setPickerSide(null);
		} else {
			pickerSideRef.current = side;
			setLastPickerSide(side);
			setPickerSide(side);
		}
	}

	function closePicker() {
		const activeElement = document.activeElement;
		const focusWasInside =
			activeElement instanceof Element && activeElement.closest('.gl-language-picker') != null;

		setPickerSide(null);
		pickerSideRef.current = null;

		if (focusWasInside) {
			const chip = pickerSide === 'source' ? sourceChipRef.current : targetChipRef.current;
			chip?.focus();
		}
	}

	function handleSwap() {
		onSwap();

		// Remounting the icon wrapper restarts the arrows-spread keyframes on
		// every swap, including rapid consecutive clicks.
		setSwapCount((count) => count + 1);
	}

	return (
		<div className="gl-language-bar">
			<LanguageChip
				ref={sourceChipRef}
				label={t('language.source')}
				value={sourceLabel}
				expanded={pickerSide === 'source'}
				onClick={() => togglePicker('source')}
			/>

			<IconButton
				tone="dark"
				icon={
					<span
						key={swapCount}
						className={cx('gl-swap-icon', swapCount > 0 && 'gl-swap-icon--animate')}
					>
						<ArrowRightLeft size={16} />
					</span>
				}
				label={t('language.swap')}
				onClick={handleSwap}
				disabled={swapDisabled || sourceValue === AUTO_SOURCE}
			/>

			<LanguageChip
				ref={targetChipRef}
				label={t('language.target')}
				value={targetLabel}
				expanded={pickerSide === 'target'}
				onClick={() => togglePicker('target')}
			/>

			<LanguagePicker
				open={pickerSide !== null}
				value={side === 'source' ? sourceValue : targetValue}
				options={side === 'source' ? sourcePickerOptions : targetPickerOptions}
				onPick={(picked) => {
					if (side === 'source') {
						onSourceChange(picked);
					} else {
						onTargetChange(picked);
					}

					closePicker();
				}}
				onClose={closePicker}
				ariaLabel={side === 'source' ? t('language.chooseSource') : t('language.chooseTarget')}
				side={side}
				oppositeValue={side === 'source' ? targetValue : sourceValue}
				pairStatuses={pairStatuses}
			/>
		</div>
	);
});

function pickerOptionsFor(options: LanguageOption[], oppositeValue: string): LanguageOption[] {
	return options.map((option) => ({
		...option,
		disabled: option.disabled || option.value === oppositeValue,
	}));
}

function optionLabel(options: LanguageOption[], value: string): string {
	return options.find((option) => option.value === value)?.label ?? '';
}

export interface LanguageChipProps {
	label: string;
	value: string;
	expanded: boolean;
	onClick: () => void;
	disabled?: boolean;
	tone?: 'dark' | 'light';
	ref?: Ref<HTMLButtonElement>;
}

export function LanguageChip({
	label,
	value,
	expanded,
	onClick,
	disabled = false,
	tone = 'dark',
	ref,
}: LanguageChipProps) {
	return (
		<button
			ref={ref}
			type="button"
			className={cx(
				'gl-language-chip',
				tone === 'light' && 'gl-language-chip--light',
				expanded && 'gl-language-chip--expanded',
			)}
			aria-label={label}
			aria-haspopup="dialog"
			aria-expanded={expanded}
			onClick={onClick}
			disabled={disabled}
		>
			{renderChipContent(value)}
		</button>
	);
}

function renderChipContent(value: string): ReactNode {
	return (
		<>
			<span className="gl-language-chip__value">{value}</span>

			<ChevronDown className="gl-language-chip__chevron" size={18} aria-hidden="true" />
		</>
	);
}
