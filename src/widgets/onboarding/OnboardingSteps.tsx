import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { useMemo } from 'react';
import { formatBytes } from '@/shared/format';
import type { MessageKey } from '@/shared/i18n/catalogs/en';
import { useLocale, useT } from '@/shared/i18n/react';
import { SUPPORTED_LOCALES, SYSTEM_INTERFACE_LANGUAGE } from '@/shared/i18n/types';
import type { InterfaceLanguagePreference } from '@/shared/i18n/types';
import { capitalizeLanguageName, getLanguageInfo } from '@/shared/languages';
import type { CatalogPairStatus } from '@/shared/messaging';
import { STARTER_PACK_LANGUAGES } from '@/shared/onboarding';
import { THEME_PREFERENCES } from '@/shared/settings';
import type { ThemePreference } from '@/shared/settings';
import { cx, ThemePreview } from '@/shared/ui';

import { DoneArt, LanguageTitleArt, LanguagesArt, ThemeArt, WelcomeArt } from './OnboardingArt';
import { languageBytes, languageDisplayName } from './onboarding-languages';

const THEME_LABEL_KEYS = {
	system: 'theme.system',
	light: 'theme.light',
	dark: 'theme.dark',
} as const satisfies Record<ThemePreference, MessageKey>;

interface StepHeadingProps {
	titleId: string;
	art?: ReactNode;
	title: string;
	titleAccent?: string;
	text: string;
	artAsTitle?: boolean;
}

// The accented part of a heading is a separate catalog key rather than markup
// inside the title: the title stays one translatable sentence, and a locale
// whose grammar changes the word (Russian "язык" → "тему") says which form it
// highlights.
function StepHeading({ titleId, art, title, titleAccent, text, artAsTitle }: StepHeadingProps) {
	const index = titleAccent === undefined ? -1 : title.indexOf(titleAccent);

	return (
		<>
			{art !== undefined && (
				<span className={cx('gl-onboarding__art', !artAsTitle && 'gl-onboarding__art--spaced')}>
					{art}
				</span>
			)}

			<h2
				id={titleId}
				className={artAsTitle ? 'gl-onboarding__visually-hidden' : 'gl-onboarding__title'}
			>
				{titleAccent === undefined || index < 0 ? (
					title
				) : (
					<>
						{title.slice(0, index)}
						<span className="gl-onboarding__title-accent">
							{title.slice(index, index + titleAccent.length)}
						</span>
						{title.slice(index + titleAccent.length)}
					</>
				)}
			</h2>

			<p className="gl-onboarding__text">{text}</p>
		</>
	);
}

export function WelcomeStep({ titleId }: { titleId: string }) {
	const t = useT();

	return (
		<div className="gl-onboarding__step">
			{/* The welcome sentence is the illustration itself, so the heading is
			 * kept for assistive technology only and the animated title takes its
			 * place on screen. */}
			<h2 id={titleId} className="gl-onboarding__visually-hidden">
				{t('onboarding.welcome.title')}
			</h2>

			<span className="gl-onboarding__art">
				<WelcomeArt />
			</span>

			<p className="gl-onboarding__text">{t('onboarding.welcome.text')}</p>

			<div className="gl-onboarding__points">
				<span className="gl-onboarding__point">
					<span className="gl-onboarding__point-icon" aria-hidden="true">
						<Check size={13} />
					</span>
					{t('onboarding.welcome.onDevice')}
				</span>

				<span className="gl-onboarding__point">
					<span className="gl-onboarding__point-icon" aria-hidden="true">
						<Check size={13} />
					</span>
					{t('onboarding.welcome.languages')}
				</span>
			</div>
		</div>
	);
}

interface InterfaceLanguageStepProps {
	titleId: string;
	value: InterfaceLanguagePreference;
	onChange: (preference: InterfaceLanguagePreference) => void;
}

interface InterfaceLanguageOption {
	value: InterfaceLanguagePreference;
	label: string;
	detail: string;
}

export function InterfaceLanguageStep({ titleId, value, onChange }: InterfaceLanguageStepProps) {
	const t = useT();
	const locale = useLocale();
	const options = useMemo<InterfaceLanguageOption[]>(
		() => [
			{
				value: SYSTEM_INTERFACE_LANGUAGE,
				label: t('settings.interfaceLanguage.system'),
				// System has no name of its own, so the second line names the
				// language the preference currently resolves to.
				detail: capitalizeLanguageName(getLanguageInfo(locale, locale).name),
			},
			...SUPPORTED_LOCALES.map((code) => {
				// Each language is named in itself here: a user who cannot read the
				// current copy still finds their own language in the list. The second
				// line gives that name in the interface language, the way the picker
				// pairs the two, and stays empty when both names are the same.
				const label = capitalizeLanguageName(getLanguageInfo(code, code).nativeName);
				const name = capitalizeLanguageName(getLanguageInfo(code, locale).name);
				const detail = name.toLowerCase() === label.toLowerCase() ? '' : name;

				return { value: code, label, detail };
			}),
		],
		[t, locale],
	);

	return (
		<div className="gl-onboarding__step">
			<StepHeading
				titleId={titleId}
				art={<LanguageTitleArt />}
				title={t('onboarding.language.title')}
				titleAccent={t('onboarding.language.titleAccent')}
				text={t('onboarding.language.text')}
				artAsTitle
			/>

			<div
				className="gl-onboarding__choice-grid gl-onboarding__choice-grid--languages"
				role="radiogroup"
				aria-label={t('onboarding.language.title')}
			>
				{options.map((option) => {
					const selected = option.value === value;

					return (
						<button
							key={option.value}
							type="button"
							role="radio"
							aria-checked={selected}
							className={cx('gl-onboarding__choice', selected && 'gl-onboarding__choice--selected')}
							onClick={() => onChange(option.value)}
						>
							<span className="gl-onboarding__choice-text">
								<span className="gl-onboarding__choice-label">{option.label}</span>

								{option.detail !== '' && (
									<span className="gl-onboarding__choice-detail" aria-hidden="true">
										{option.detail}
									</span>
								)}
							</span>

							<span className="gl-onboarding__radio" aria-hidden="true">
								{selected && <span className="gl-onboarding__radio-dot" />}
							</span>
						</button>
					);
				})}
			</div>
		</div>
	);
}

interface ThemeStepProps {
	titleId: string;
	value: ThemePreference;
	onChange: (theme: ThemePreference) => void;
}

export function ThemeStep({ titleId, value, onChange }: ThemeStepProps) {
	const t = useT();

	return (
		<div className="gl-onboarding__step">
			<StepHeading
				titleId={titleId}
				art={<ThemeArt />}
				title={t('onboarding.theme.title')}
				titleAccent={t('onboarding.theme.titleAccent')}
				text={t('onboarding.theme.text')}
			/>

			<div
				className="gl-onboarding__choice-grid gl-onboarding__choice-grid--themes"
				role="radiogroup"
				aria-label={t('onboarding.theme.title')}
			>
				{THEME_PREFERENCES.map((option) => {
					const selected = option === value;

					return (
						<button
							key={option}
							type="button"
							role="radio"
							aria-checked={selected}
							className={cx(
								'gl-onboarding__theme-card',
								selected && 'gl-onboarding__theme-card--selected',
							)}
							onClick={() => onChange(option)}
						>
							<span className="gl-onboarding__theme-thumb">
								<ThemePreview variant={option} />
							</span>

							<span className="gl-onboarding__theme-label">{t(THEME_LABEL_KEYS[option])}</span>
						</button>
					);
				})}
			</div>
		</div>
	);
}

interface LanguagesStepProps {
	titleId: string;
	selected: readonly string[];
	onToggle: (language: string) => void;
	onAddLanguage: () => void;
	pairStatuses: Record<string, CatalogPairStatus>;
}

export function LanguagesStep({
	titleId,
	selected,
	onToggle,
	onAddLanguage,
	pairStatuses,
}: LanguagesStepProps) {
	const t = useT();
	const locale = useLocale();
	const extras = selected.filter(
		(language) => !(STARTER_PACK_LANGUAGES as readonly string[]).includes(language),
	);
	// A starter language always has a tile; an extra joins the same grid once
	// picked, so every chosen language reads as one kind of card.
	const languages = [...STARTER_PACK_LANGUAGES, ...extras];

	return (
		<div className="gl-onboarding__step">
			<StepHeading
				titleId={titleId}
				art={<LanguagesArt languages={languages} selected={selected} />}
				title={t('onboarding.languages.title')}
				titleAccent={t('onboarding.languages.titleAccent')}
				text={t('onboarding.languages.text')}
			/>

			<div
				className="gl-onboarding__tiles"
				role="group"
				aria-label={t('onboarding.languages.title')}
			>
				{languages.map((language) => {
					const isSelected = selected.includes(language);
					const bytes = languageBytes(language, pairStatuses);

					return (
						<button
							key={language}
							type="button"
							aria-pressed={isSelected}
							className={cx('gl-onboarding__tile', isSelected && 'gl-onboarding__tile--selected')}
							onClick={() => onToggle(language)}
						>
							<span className="gl-onboarding__tile-native">{languageDisplayName(language)}</span>

							<span className="gl-onboarding__tile-meta">
								<span className="gl-onboarding__tile-meta-text">
									{bytes === undefined ? '' : formatBytes(bytes, locale)}
								</span>

								{isSelected && (
									<span className="gl-onboarding__tile-check" aria-hidden="true">
										<Check size={11} />
									</span>
								)}
							</span>
						</button>
					);
				})}
			</div>

			<button type="button" className="gl-onboarding__add" onClick={onAddLanguage}>
				{t('onboarding.languages.add')}
			</button>
		</div>
	);
}

export function DoneStep({ titleId, selected }: { titleId: string; selected: readonly string[] }) {
	const t = useT();

	return (
		<div className="gl-onboarding__step">
			<StepHeading
				titleId={titleId}
				art={<DoneArt />}
				title={t('onboarding.done.title')}
				text={t('onboarding.done.text')}
			/>

			{selected.length > 0 && (
				<p className="gl-onboarding__hint">{t('onboarding.done.downloading')}</p>
			)}
		</div>
	);
}
