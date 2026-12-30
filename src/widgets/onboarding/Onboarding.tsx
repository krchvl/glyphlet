import { ArrowLeft, SkipForward } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { resolveUiLocale } from '@/shared/i18n/browser-locale';
import { useT } from '@/shared/i18n/react';
import type { InterfaceLanguagePreference } from '@/shared/i18n/types';
import { buildLanguageOptions } from '@/shared/languages';
import type { CatalogPairStatus } from '@/shared/messaging';
import { STARTER_PACK_LANGUAGES, starterLanguageForLocale } from '@/shared/onboarding';
import type { StarterPackLanguage } from '@/shared/onboarding';
import type { ThemePreference } from '@/shared/settings';
import { BrandMark, Button, cx, IconButton } from '@/shared/ui';
import { LanguagePicker } from '@/widgets/language-picker';
import type { ModelDownloadBatch } from '@/entrypoints/popup/lib/use-model-download-progress';
import type { LanguageDownload } from '@/entrypoints/popup/lib/onboarding-downloads';

import {
	DoneStep,
	InterfaceLanguageStep,
	LanguagesStep,
	ThemeStep,
	WelcomeStep,
} from './OnboardingSteps';

import './onboarding.css';

type Step = 'welcome' | 'language' | 'theme' | 'languages' | 'done';

const STEPS: readonly Step[] = ['welcome', 'language', 'theme', 'languages', 'done'];

const TITLE_ID = 'gl-onboarding-title';

export interface OnboardingProps {
	interfaceLanguage: InterfaceLanguagePreference;
	theme: ThemePreference;
	onInterfaceLanguageChange: (preference: InterfaceLanguagePreference) => void;
	onThemeChange: (theme: ThemePreference) => void;
	pairStatuses: Record<string, CatalogPairStatus>;
	languageCodes: readonly string[];
	downloadLanguages: (languages: readonly string[]) => Promise<LanguageDownload>;
	onDownloadStarted: (batch: ModelDownloadBatch) => void;
	onComplete: () => void;
}

// A full-surface replacement for the popup until the last step. Every step has a
// default answer, so Continue always advances; the final button finishes, and the
// welcome step can skip straight to the defaults (system language, system theme,
// no language pack).
export function Onboarding({
	interfaceLanguage,
	theme,
	onInterfaceLanguageChange,
	onThemeChange,
	pairStatuses,
	languageCodes,
	downloadLanguages,
	onDownloadStarted,
	onComplete,
}: OnboardingProps) {
	const t = useT();
	const [step, setStep] = useState<Step>('welcome');
	const [starterSelection, setStarterSelection] = useState<StarterPackLanguage[]>([]);
	const [extraSelection, setExtraSelection] = useState<string[]>([]);
	const [pickerOpen, setPickerOpen] = useState(false);
	const [finishing, setFinishing] = useState(false);
	const seededRef = useRef(false);
	const bodyRef = useRef<HTMLDivElement>(null);

	// The flow replaces the whole popup, so focus starts outside it. Moving it to
	// the step body on every change both anchors the keyboard there and reads the
	// new heading out.
	useEffect(() => {
		const body = bodyRef.current;

		if (!body) {
			return;
		}

		body.scrollTop = 0;
		body.focus({ preventScroll: true });
	}, [step]);

	const stepIndex = STEPS.indexOf(step);
	const goNext = useCallback(() => {
		if (step === 'language' && !seededRef.current) {
			seededRef.current = true;

			// The pack starts with the interface language the user just chose, so
			// the first language is already one they read. It is seeded once, when
			// this step is left, so a later change cannot reorder a choice already
			// made on the next step.
			const starter = starterLanguageForLocale(resolveUiLocale(interfaceLanguage));

			if (starter !== null) {
				setStarterSelection([starter]);
			}
		}

		const next = STEPS[stepIndex + 1];

		if (next !== undefined) {
			setStep(next);
		}
	}, [interfaceLanguage, step, stepIndex]);

	const goBack = useCallback(() => {
		const previous = STEPS[stepIndex - 1];

		if (previous !== undefined) {
			setStep(previous);
		}
	}, [stepIndex]);

	// Skipping keeps every default: the system interface language, the system
	// theme, and no language pack, so nothing is downloaded.
	const skip = useCallback(() => {
		onComplete();
	}, [onComplete]);

	const selectedLanguages = useMemo(
		() => [...starterSelection, ...extraSelection],
		[starterSelection, extraSelection],
	);
	const included = useMemo(
		() => starterLanguageForLocale(resolveUiLocale(interfaceLanguage)),
		[interfaceLanguage],
	);
	const pickerOptions = useMemo(
		() =>
			buildLanguageOptions(languageCodes).filter(
				(option) => !selectedLanguages.includes(option.value),
			),
		[languageCodes, selectedLanguages],
	);

	const toggleLanguage = useCallback((language: string) => {
		if (STARTER_PACK_LANGUAGES.includes(language as StarterPackLanguage)) {
			const starter = language as StarterPackLanguage;

			setStarterSelection((current) =>
				current.includes(starter)
					? current.filter((entry) => entry !== starter)
					: [...current, starter],
			);

			return;
		}

		// An extra language has no permanent tile: turning its card off removes it
		// from the grid and the picker can offer it again.
		setExtraSelection((current) =>
			current.includes(language) ? current.filter((entry) => entry !== language) : current,
		);
	}, []);

	const addLanguage = useCallback((language: string) => {
		setPickerOpen(false);

		if (STARTER_PACK_LANGUAGES.includes(language as StarterPackLanguage)) {
			setStarterSelection((current) =>
				current.includes(language as StarterPackLanguage)
					? current
					: [...current, language as StarterPackLanguage],
			);

			return;
		}

		setExtraSelection((current) => (current.includes(language) ? current : [...current, language]));
	}, []);

	const finish = useCallback(async () => {
		setFinishing(true);

		try {
			if (selectedLanguages.length > 0) {
				const download = await downloadLanguages(selectedLanguages);

				if (download.batch.operations.length > 0) {
					onDownloadStarted(download.batch);
				}
			}
		} catch {
			// The pack is a convenience rather than a requirement: a download that
			// cannot start must not trap the user here. The models stay available
			// from the Models section.
		}

		setFinishing(false);
		onComplete();
	}, [downloadLanguages, onComplete, onDownloadStarted, selectedLanguages]);

	const isFirst = stepIndex === 0;
	const isLast = step === 'done';
	const progressSteps = STEPS.slice(1, -1);

	return (
		<div className="gl-onboarding" role="dialog" aria-modal="true" aria-labelledby={TITLE_ID}>
			<div className="gl-onboarding__backdrop" aria-hidden="true" />

			<div className="gl-onboarding__bar">
				<span className="gl-onboarding__brand">
					<BrandMark variant="light" size={28} />

					<span className="gl-onboarding__brand-name">Glyphlet</span>
				</span>

				{!isFirst && !isLast && (
					<span className="gl-onboarding__steps" role="status">
						<span className="gl-onboarding__visually-hidden">
							{t('onboarding.step', { current: stepIndex, total: progressSteps.length })}
						</span>

						{progressSteps.map((entry, index) => (
							<span
								key={entry}
								className={cx(
									'gl-onboarding__step-dot',
									index + 1 < stepIndex && 'gl-onboarding__step-dot--done',
									entry === step && 'gl-onboarding__step-dot--current',
								)}
								aria-hidden="true"
							/>
						))}
					</span>
				)}

				{isFirst ? (
					<IconButton
						tone="dark"
						icon={<SkipForward size={18} />}
						label={t('onboarding.skip')}
						className="gl-onboarding__skip"
						onClick={skip}
					/>
				) : isLast ? (
					<span className="gl-onboarding__bar-spacer" aria-hidden="true" />
				) : (
					<IconButton
						tone="dark"
						icon={<ArrowLeft size={18} />}
						label={t('common.back')}
						className="gl-onboarding__back"
						onClick={goBack}
					/>
				)}
			</div>

			<div className="gl-onboarding__body" ref={bodyRef} tabIndex={-1}>
				{step === 'welcome' && <WelcomeStep titleId={TITLE_ID} />}

				{step === 'language' && (
					<InterfaceLanguageStep
						titleId={TITLE_ID}
						value={interfaceLanguage}
						onChange={onInterfaceLanguageChange}
					/>
				)}

				{step === 'theme' && (
					<ThemeStep titleId={TITLE_ID} value={theme} onChange={onThemeChange} />
				)}

				{step === 'languages' && (
					<LanguagesStep
						titleId={TITLE_ID}
						selected={selectedLanguages}
						included={included}
						onToggle={toggleLanguage}
						onAddLanguage={() => setPickerOpen(true)}
						pairStatuses={pairStatuses}
					/>
				)}

				{step === 'done' && <DoneStep titleId={TITLE_ID} selected={selectedLanguages} />}
			</div>

			<div className="gl-onboarding__footer">
				<Button fullWidth loading={finishing} onClick={isLast ? () => void finish() : goNext}>
					{isLast ? t('onboarding.done.start') : t('onboarding.next')}
				</Button>
			</div>

			<LanguagePicker
				open={pickerOpen}
				value=""
				options={pickerOptions}
				onPick={addLanguage}
				onClose={() => setPickerOpen(false)}
				ariaLabel={t('onboarding.languages.add')}
				searchPlaceholder={t('language.search')}
				noResultsLabel={t('language.noResults')}
			/>
		</div>
	);
}
