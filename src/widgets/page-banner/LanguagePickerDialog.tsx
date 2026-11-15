import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';

import type { LanguageOption } from '@/shared/languages';
import { LanguagePicker } from '@/widgets/language-picker';

export interface LanguagePickerDialogProps {
	open: boolean;
	value: string;
	options: LanguageOption[];
	onPick: (value: string) => void;
	onClose: () => void;
	ariaLabel: string;
}

export function LanguagePickerDialog({
	open,
	value,
	options,
	onPick,
	onClose,
	ariaLabel,
}: LanguagePickerDialogProps) {
	return (
		<Dialog open={open} onClose={onClose}>
			<DialogBackdrop transition className="gl-page-banner__picker-backdrop" />

			<DialogPanel transition className="gl-page-banner__picker-panel">
				<DialogTitle className="gl-page-banner__visually-hidden">Choose a language</DialogTitle>

				<LanguagePicker
					open
					value={value}
					options={options}
					onPick={onPick}
					onClose={onClose}
					ariaLabel={ariaLabel}
				/>
			</DialogPanel>
		</Dialog>
	);
}
