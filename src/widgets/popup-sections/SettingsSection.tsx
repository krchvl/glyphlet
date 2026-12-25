import { AutomaticPageSetting } from './AutomaticPageSetting';
import { Check, ChevronRight } from 'lucide-react';

import { cx } from '@/shared/ui';
import { getLanguageInfo } from '@/shared/languages';
import { THEME_PREFERENCES } from '@/shared/settings';
import type { DefaultLanguages, ThemePreference } from '@/shared/settings';
import type { LanguageDefaultSide } from '@/entrypoints/popup/lib/use-popup-settings';

const THEME_LABELS: Record<ThemePreference, string> = {
	system: 'System',
	light: 'Light',
	dark: 'Dark',
};

const DEFAULT_SECTIONS: {
	side: LanguageDefaultSide;
	label: string;
	description: string;
}[] = [
	{
		side: 'sourceLanguage',
		label: 'Default source language',
		description: 'Used when a page does not say which language it is in',
	},
	{
		side: 'targetLanguage',
		label: 'Default target language',
		description: 'Used when no language was chosen before',
	},
];

export interface SettingsSectionProps {
	theme: ThemePreference;
	onThemeChange: (theme: ThemePreference) => void;
	defaults: DefaultLanguages;
	onOpenDefaultLanguagePicker: (side: LanguageDefaultSide) => void;
}

export function SettingsSection({
	theme,
	onThemeChange,
	defaults,
	onOpenDefaultLanguagePicker,
}: SettingsSectionProps) {
	return (
		<section className="gl-popup-section" aria-label="Settings">
			<h2 className="gl-popup-section__title">Settings</h2>

			<p className="gl-popup-section__label">Theme</p>

			<div className="gl-popup-section__theme-cards" role="group" aria-label="Theme">
				{THEME_PREFERENCES.map((option) => {
					const selected = theme === option;

					return (
						<button
							key={option}
							type="button"
							className={cx(
								'gl-popup-section__theme-card',
								selected && 'gl-popup-section__theme-card--selected',
							)}
							aria-pressed={selected}
							onClick={() => onThemeChange(option)}
						>
							<span className="gl-popup-section__theme-thumb">
								<ThemeThumbnail variant={option} />

								{selected && (
									<span className="gl-popup-section__theme-check">
										<Check size={10} aria-hidden="true" />
									</span>
								)}
							</span>

							<span className="gl-popup-section__theme-label">{THEME_LABELS[option]}</span>
						</button>
					);
				})}
			</div>

			<div className="gl-popup-section__divider" role="separator" />

			{DEFAULT_SECTIONS.map((section) => {
				const language = defaults[section.side];

				return (
					<div key={section.side}>
						<p className="gl-popup-section__label">{section.label}</p>

						<button
							type="button"
							className="gl-popup-section__row gl-popup-section__navigate"
							aria-label={`${section.label}: ${language === null ? 'Not set' : getLanguageInfo(language).name}`}
							onClick={() => onOpenDefaultLanguagePicker(section.side)}
						>
							<span className="gl-popup-section__row-text">
								<span className="gl-popup-section__row-title">
									{language === null ? 'Not set' : getLanguageInfo(language).name}
								</span>
								<span className="gl-popup-section__row-meta">{section.description}</span>
							</span>

							<ChevronRight
								size={16}
								aria-hidden="true"
								className="gl-popup-section__row-chevron"
							/>
						</button>

						<div className="gl-popup-section__divider" role="separator" />
					</div>
				);
			})}
			<AutomaticPageSetting />
		</section>
	);
}

function ThemeThumbnail({ variant }: { variant: ThemePreference }) {
	const light = <ThemeComposition dark={false} />;
	const dark = <ThemeComposition dark />;

	if (variant === 'light') {
		return light;
	}

	if (variant === 'dark') {
		return dark;
	}

	return (
		<>
			{light}

			<span className="gl-popup-section__theme-fold">{dark}</span>
		</>
	);
}

function ThemeComposition({ dark }: { dark: boolean }) {
	return (
		<span
			className={cx(
				'gl-popup-section__theme-composition',
				dark && 'gl-popup-section__theme-composition--dark',
			)}
			aria-hidden="true"
		>
			<span className="gl-popup-section__theme-header" />

			<span className="gl-popup-section__theme-body">
				<span className="gl-popup-section__theme-card-sample" />

				<span className="gl-popup-section__theme-card-sample gl-popup-section__theme-card-sample--secondary" />
			</span>
		</span>
	);
}
