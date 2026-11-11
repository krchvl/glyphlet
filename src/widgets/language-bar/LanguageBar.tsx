import { ArrowRightLeft } from 'lucide-react';
import { useState } from 'react';

import { IconButton, Select } from '@/shared/ui';
import type { SelectOption } from '@/shared/ui';
import { cx } from '@/shared/ui';

import './language-bar.css';

export const AUTO_DETECT_VALUE = 'auto';

export interface LanguageBarProps {
	sourceValue: string;
	targetValue: string;
	sourceOptions: SelectOption[];
	targetOptions: SelectOption[];
	onSourceChange: (value: string) => void;
	onTargetChange: (value: string) => void;
	onSwap: () => void;
}

export function LanguageBar({
	sourceValue,
	targetValue,
	sourceOptions,
	targetOptions,
	onSourceChange,
	onTargetChange,
	onSwap,
}: LanguageBarProps) {
	const [swapCount, setSwapCount] = useState(0);

	function handleSwap() {
		onSwap();

		// Remounting the icon wrapper restarts the arrows-spread keyframes on
		// every swap, including rapid consecutive clicks.
		setSwapCount((count) => count + 1);
	}

	return (
		<div className="gl-language-bar">
			<Select
				tone="dark"
				value={sourceValue}
				options={sourceOptions}
				onChange={onSourceChange}
				ariaLabel="Source language"
				searchable
				searchPlaceholder="Search languages"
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
				label="Swap languages"
				onClick={handleSwap}
				disabled={sourceValue === AUTO_DETECT_VALUE}
			/>

			<Select
				tone="dark"
				align="right"
				value={targetValue}
				options={targetOptions}
				onChange={onTargetChange}
				ariaLabel="Target language"
				searchable
				searchPlaceholder="Search languages"
			/>
		</div>
	);
}
