import { Check, CloudDownload, Languages, Palette, Plus, X } from 'lucide-react';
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
import type { StarterPackLanguage } from '@/shared/onboarding';
import { THEME_PREFERENCES } from '@/shared/settings';
import type { ThemePreference } from '@/shared/settings';
import { cx, ThemePreview } from '@/shared/ui';

import { languageDisplayName, starterLanguageBytes } from './onboarding-languages';

const THEME_LABEL_KEYS = {
	system: 'theme.system',
	light: 'theme.light',
	dark: 'theme.dark',
} as const satisfies Record<ThemePreference, MessageKey>;

interface StepHeadingProps {
	titleId: string;
	glyph?: ReactNode;
	title: string;
	text: string;
}

function StepHeading({ titleId, glyph, title, text }: StepHeadingProps) {
	return (
		<>
			{glyph !== undefined && (
				<span className="gl-onboarding__art">
					<span className="gl-onboarding__glyph" aria-hidden="true">
						{glyph}
					</span>
				</span>
			)}

			<h2 id={titleId} className="gl-onboarding__title">
				{title}
			</h2>

			<p className="gl-onboarding__text">{text}</p>
		</>
	);
}

export function WelcomeStep({ titleId }: { titleId: string }) {
	const t = useT();

	return (
		<div className="gl-onboarding__step">
			<StepHeading
				titleId={titleId}
				title={t('onboarding.welcome.title')}
				text={t('onboarding.welcome.text')}
			/>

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

export function InterfaceLanguageStep({ titleId, value, onChange }: InterfaceLanguageStepProps) {
	const t = useT();
	const options = useMemo(
		() => [
			{
				value: SYSTEM_INTERFACE_LANGUAGE as InterfaceLanguagePreference,
				label: t('settings.interfaceLanguage.system'),
				meta: t('settings.interfaceLanguage.descriptionSystem'),
			},
			...SUPPORTED_LOCALES.map((code) => ({
				value: code as InterfaceLanguagePreference,
				// Each language is named in itself here: a user who cannot read the
				// current copy still finds their own language in the list.
				label: capitalizeLanguageName(getLanguageInfo(code, code).nativeName),
				meta: '',
			})),
		],
		[t],
	);

	return (
		<div className="gl-onboarding__step">
			<StepHeading
				titleId={titleId}
				glyph={<Languages size={19} />}
				title={t('onboarding.language.title')}
				text={t('onboarding.language.text')}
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
							<span className="gl-onboarding__choice-labels">
								<span className="gl-onboarding__choice-label">{option.label}</span>

								{option.meta !== '' && (
									<span className="gl-onboarding__choice-meta">{option.meta}</span>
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
				glyph={<Palette size={19} />}
				title={t('onboarding.theme.title')}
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
	included: StarterPackLanguage | null;
	onToggle: (language: string) => void;
	onAddLanguage: () => void;
	onRemoveLanguage: (language: string) => void;
	pairStatuses: Record<string, CatalogPairStatus>;
}

export function LanguagesStep({
	titleId,
	selected,
	included,
	onToggle,
	onAddLanguage,
	onRemoveLanguage,
	pairStatuses,
}: LanguagesStepProps) {
	const t = useT();
	const locale = useLocale();
	const extras = selected.filter(
		(language) => !(STARTER_PACK_LANGUAGES as readonly string[]).includes(language),
	);

	return (
		<div className="gl-onboarding__step">
			<StepHeading
				titleId={titleId}
				glyph={<CloudDownload size={19} />}
				title={t('onboarding.languages.title')}
				text={t('onboarding.languages.text')}
			/>

			<div
				className="gl-onboarding__tiles"
				role="group"
				aria-label={t('onboarding.languages.title')}
			>
				{STARTER_PACK_LANGUAGES.map((language) => {
					const isSelected = selected.includes(language);
					const bytes = starterLanguageBytes(language, pairStatuses);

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
								{included === language && isSelected
									? t('onboarding.languages.included')
									: bytes === undefined
										? ''
										: formatBytes(bytes, locale)}
							</span>

							{isSelected && (
								<span className="gl-onboarding__tile-check" aria-hidden="true">
									<Check size={11} />
								</span>
							)}
						</button>
					);
				})}
			</div>

			<button type="button" className="gl-onboarding__add" onClick={onAddLanguage}>
				<Plus size={14} aria-hidden="true" />

				{t('onboarding.languages.add')}
			</button>

			{extras.length > 0 && (
				<div className="gl-onboarding__chips">
					{extras.map((language) => (
						<span key={language} className="gl-onboarding__chip">
							{languageDisplayName(language)}

							<button
								type="button"
								className="gl-onboarding__chip-remove"
								aria-label={t('onboarding.languages.remove', {
									language: languageDisplayName(language),
								})}
								onClick={() => onRemoveLanguage(language)}
							>
								<X size={11} aria-hidden="true" />
							</button>
						</span>
					))}
				</div>
			)}
		</div>
	);
}

export function DoneStep({ titleId, selected }: { titleId: string; selected: readonly string[] }) {
	const t = useT();

	return (
		<div className="gl-onboarding__step">
			<StepHeading
				titleId={titleId}
				glyph={<Check size={19} />}
				title={t('onboarding.done.title')}
				text={t('onboarding.done.text')}
			/>

			{selected.length > 0 && (
				<p className="gl-onboarding__hint">{t('onboarding.done.downloading')}</p>
			)}
		</div>
	);
}
