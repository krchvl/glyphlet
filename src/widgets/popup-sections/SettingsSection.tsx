import { AutomaticPageSetting } from './AutomaticPageSetting';
import { InterfaceLanguageSelect } from './InterfaceLanguageSelect';
import { Check, ChevronRight } from 'lucide-react';

import { useLocale, useT } from '@/shared/i18n/react';
import type { MessageKey } from '@/shared/i18n/catalogs/en';
import type { InterfaceLanguagePreference } from '@/shared/i18n/types';
import { cx } from '@/shared/ui';
import { capitalizeLanguageName, getLanguageInfo } from '@/shared/languages';
import { THEME_PREFERENCES } from '@/shared/settings';
import type { DefaultLanguages, ThemePreference } from '@/shared/settings';
import type { LanguageDefaultSide } from '@/entrypoints/popup/lib/use-popup-settings';

const THEME_LABEL_KEYS = {
	system: 'theme.system',
	light: 'theme.light',
	dark: 'theme.dark',
} as const satisfies Record<ThemePreference, MessageKey>;

const DEFAULT_SECTIONS: {
	side: LanguageDefaultSide;
	label: MessageKey;
	description: MessageKey;
}[] = [
	{
		side: 'sourceLanguage',
		label: 'settings.defaultSource.label',
		description: 'settings.defaultSource.description',
	},
	{
		side: 'targetLanguage',
		label: 'settings.defaultTarget.label',
		description: 'settings.defaultTarget.description',
	},
];

export interface SettingsSectionProps {
	theme: ThemePreference;
	onThemeChange: (theme: ThemePreference) => void;
	interfaceLanguage: InterfaceLanguagePreference;
	onInterfaceLanguageChange: (preference: InterfaceLanguagePreference) => void;
	defaults: DefaultLanguages;
	onOpenDefaultLanguagePicker: (side: LanguageDefaultSide) => void;
}

export function SettingsSection({
	theme,
	onThemeChange,
	interfaceLanguage,
	onInterfaceLanguageChange,
	defaults,
	onOpenDefaultLanguagePicker,
}: SettingsSectionProps) {
	const t = useT();
	const locale = useLocale();

	return (
		<section className="gl-popup-section" aria-label={t('settings.title')}>
			<h2 className="gl-popup-section__title">{t('settings.title')}</h2>

			<p className="gl-popup-section__label">{t('settings.theme')}</p>

			<div
				className="gl-popup-section__theme-cards"
				role="group"
				aria-label={t('settings.theme.aria')}
			>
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

							<span className="gl-popup-section__theme-label">{t(THEME_LABEL_KEYS[option])}</span>
						</button>
					);
				})}
			</div>

			<div className="gl-popup-section__divider" role="separator" />

			<InterfaceLanguageSelect value={interfaceLanguage} onChange={onInterfaceLanguageChange} />

			<div className="gl-popup-section__divider" role="separator" />

			{DEFAULT_SECTIONS.map((section) => {
				const language = defaults[section.side];
				const label = t(section.label);
				const languageName =
					language === null
						? t('common.notSet')
						: capitalizeLanguageName(getLanguageInfo(language, locale).name);

				return (
					<div key={section.side}>
						<p className="gl-popup-section__label">{label}</p>

						<button
							type="button"
							className="gl-popup-section__navigate"
							aria-label={t('settings.defaultLanguage.option', {
								label,
								language: languageName,
							})}
							onClick={() => onOpenDefaultLanguagePicker(section.side)}
						>
							<span className="gl-popup-section__row-text">
								<span className="gl-popup-section__row-title">{languageName}</span>
								<span className="gl-popup-section__row-meta">{t(section.description)}</span>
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
