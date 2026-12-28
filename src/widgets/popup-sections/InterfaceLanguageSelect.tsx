import {
	Description,
	Field,
	Listbox,
	ListboxButton,
	ListboxLabel,
	ListboxOption,
	ListboxOptions,
} from '@headlessui/react';
import { Check, ChevronDown } from 'lucide-react';
import { useCallback, useMemo, useRef } from 'react';

import { useLocale, useT } from '@/shared/i18n/react';
import { SUPPORTED_LOCALES, SYSTEM_INTERFACE_LANGUAGE } from '@/shared/i18n/types';
import type { InterfaceLanguagePreference } from '@/shared/i18n/types';
import { capitalizeLanguageName, getLanguageInfo } from '@/shared/languages';

export interface InterfaceLanguageSelectProps {
	value: InterfaceLanguagePreference;
	onChange: (preference: InterfaceLanguagePreference) => void;
}

export function InterfaceLanguageSelect({ value, onChange }: InterfaceLanguageSelectProps) {
	const t = useT();
	const locale = useLocale();
	const options = useMemo(
		() => [
			{
				value: SYSTEM_INTERFACE_LANGUAGE,
				label: t('settings.interfaceLanguage.system'),
			},
			...SUPPORTED_LOCALES.map((code) => {
				const info = getLanguageInfo(code, locale);

				return {
					value: code,
					label: capitalizeLanguageName(info.nativeName || info.name),
				};
			}),
		],
		[t, locale],
	);
	const selectedLabel =
		options.find((option) => option.value === value)?.label ??
		t('settings.interfaceLanguage.system');

	// The Settings section is taller than the popup, and the options expand in
	// flow below the trigger. Scrolling the group to the top of the pane when
	// the list appears keeps the whole panel inside the popup instead of
	// opening past its clipped bottom edge.
	const groupRef = useRef<HTMLDivElement | null>(null);
	const revealOptions = useCallback((node: HTMLDivElement | null) => {
		if (node !== null) {
			groupRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
		}
	}, []);

	return (
		<div ref={groupRef}>
			<Field>
				<Listbox value={value} onChange={onChange}>
					<ListboxLabel className="gl-popup-section__label">
						{t('settings.interfaceLanguage.label')}
					</ListboxLabel>

					<div className="gl-popup-section__select-row">
						<ListboxButton className="gl-popup-section__select-trigger">
							<span className="gl-popup-section__select-value">{selectedLabel}</span>

							<ChevronDown
								size={16}
								aria-hidden="true"
								className="gl-popup-section__select-chevron"
							/>
						</ListboxButton>
					</div>

					<Description className="gl-popup-section__text gl-popup-section__select-description">
						{t(
							value === SYSTEM_INTERFACE_LANGUAGE
								? 'settings.interfaceLanguage.descriptionSystem'
								: 'settings.interfaceLanguage.descriptionExplicit',
						)}
					</Description>

					<ListboxOptions
						ref={revealOptions}
						transition
						modal={false}
						className="gl-popup-section__select-options"
					>
						{options.map((option) => (
							<ListboxOption
								key={option.value}
								value={option.value}
								className="gl-popup-section__select-option"
							>
								{({ selected: isSelected }) => (
									<>
										<span>{option.label}</span>

										{isSelected && <Check size={14} aria-hidden="true" />}
									</>
								)}
							</ListboxOption>
						))}
					</ListboxOptions>
				</Listbox>
			</Field>
		</div>
	);
}
