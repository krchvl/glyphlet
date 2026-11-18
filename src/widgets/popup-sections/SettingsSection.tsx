import { Check, ChevronRight } from 'lucide-react';

import { cx } from '@/shared/ui';
import { getLanguageInfo } from '@/shared/languages';
import { THEME_PREFERENCES } from '@/shared/settings';
import type { ThemePreference } from '@/shared/settings';

const THEME_LABELS: Record<ThemePreference, string> = {
	system: 'System',
	light: 'Light',
	dark: 'Dark',
};

export interface SettingsSectionProps {
	theme: ThemePreference;
	onThemeChange: (theme: ThemePreference) => void;
	defaultTargetLanguage: string | null;
	onOpenDefaultLanguagePicker: () => void;
}

export function SettingsSection({
	theme,
	onThemeChange,
	defaultTargetLanguage,
	onOpenDefaultLanguagePicker,
}: SettingsSectionProps) {
	return (
		<section className="gl-popup-section" aria-label="Settings">
			<h2 className="gl-popup-section__title">Settings</h2>

			<p className="gl-popup-section__label">Theme</p>

			{THEME_PREFERENCES.map((option) => (
				<button
					key={option}
					type="button"
					className={cx(
						'gl-popup-section__option',
						theme === option && 'gl-popup-section__option--selected',
					)}
					aria-pressed={theme === option}
					onClick={() => onThemeChange(option)}
				>
					<span className="gl-popup-section__option-label">{THEME_LABELS[option]}</span>

					{theme === option && (
						<Check size={16} aria-hidden="true" className="gl-popup-section__option-check" />
					)}
				</button>
			))}

			<div className="gl-popup-section__divider" role="separator" />

			<p className="gl-popup-section__label">Default target language</p>

			<button
				type="button"
				className="gl-popup-section__navigate"
				onClick={onOpenDefaultLanguagePicker}
			>
				<span className="gl-popup-section__row-text">
					<span className="gl-popup-section__row-title">
						{defaultTargetLanguage === null
							? 'Not set'
							: getLanguageInfo(defaultTargetLanguage).name}
					</span>
					<span className="gl-popup-section__row-meta">
						Used when no language was chosen before
					</span>
				</span>

				<ChevronRight size={16} aria-hidden="true" className="gl-popup-section__row-chevron" />
			</button>
		</section>
	);
}
