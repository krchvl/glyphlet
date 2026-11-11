import { ArrowRightLeft } from 'lucide-react';

import { IconButton, Select } from '@/shared/ui';
import type { SelectOption } from '@/shared/ui';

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
				icon={<ArrowRightLeft size={14} />}
				label="Swap languages"
				onClick={onSwap}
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
