import { memo } from 'react';
import { cx } from '@/shared/ui';
import type {
	CatalogPairStatus,
	DictionaryRuleListResult,
	DictionarySetToggleResult,
	KeepDictionaryCreateResult,
	KeepDictionaryDeleteResult,
	KeepDictionaryListResult,
	KeepDictionaryToggleResult,
	KeepWordAddResult,
	KeepWordUpdateResult,
	KeepWordDeleteResult,
	ModelCancelPairDownloadResult,
	ModelDeletePairResult,
} from '@/shared/messaging';
import type { LanguagePair } from '@/shared/languages';
import type { ThemePreference } from '@/shared/settings';

import { ModelsSection } from './ModelsSection';
import { DictionarySection } from './DictionarySection';
import { AboutSection, HelpSection } from './InfoSections';
import { PrivacySection } from './PrivacySection';
import { SettingsSection } from './SettingsSection';
import { KeepWordsSection } from './KeepWordsSection';

import './popup-sections.css';

export type PopupSectionId = 'settings' | 'dictionary' | 'models' | 'privacy' | 'about' | 'help';

export interface PopupSectionsProps {
	section: PopupSectionId | null;
	version: string;
	theme: ThemePreference;
	onThemeChange: (theme: ThemePreference) => void;
	defaultTargetLanguage: string | null;
	onOpenDefaultLanguagePicker: () => void;
	pairStatuses: Record<string, CatalogPairStatus>;
	onDeletePair?: (sourceLanguage: string, targetLanguage: string) => Promise<ModelDeletePairResult>;
	onCancelPairDownload?: (
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<ModelCancelPairDownloadResult>;
	onRefreshPairStatuses?: () => Promise<void>;
	dictionaryPair: LanguagePair;
	getDictionaryRules?: (
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<DictionaryRuleListResult>;
	toggleDictionarySet?: (setId: string, enabled: boolean) => Promise<DictionarySetToggleResult>;
	getKeepDictionaries?: () => Promise<KeepDictionaryListResult>;
	createKeepDictionary?: (name: string) => Promise<KeepDictionaryCreateResult>;
	deleteKeepDictionary?: (id: string) => Promise<KeepDictionaryDeleteResult>;
	toggleKeepDictionary?: (id: string, enabled: boolean) => Promise<KeepDictionaryToggleResult>;
	addKeepWord?: (dictionaryId: string, word: string) => Promise<KeepWordAddResult>;
	updateKeepWord?: (
		dictionaryId: string,
		id: string,
		word: string,
	) => Promise<KeepWordUpdateResult>;
	deleteKeepWord?: (dictionaryId: string, id: string) => Promise<KeepWordDeleteResult>;
	onClearBannerPreferences: () => Promise<void>;
	onClearTypedText: () => void;
}

export const PopupSections = memo(function PopupSections(props: PopupSectionsProps) {
	const open = props.section !== null;

	return (
		<div
			className={cx('gl-popup-sections', open && 'gl-popup-sections--open')}
			aria-hidden={open ? undefined : true}
		>
			<div className="gl-popup-sections__body">
				{props.section === 'settings' && (
					<SettingsSection
						theme={props.theme}
						onThemeChange={props.onThemeChange}
						defaultTargetLanguage={props.defaultTargetLanguage}
						onOpenDefaultLanguagePicker={props.onOpenDefaultLanguagePicker}
					/>
				)}

				{props.section === 'dictionary' && (
					<>
						{props.getKeepDictionaries !== undefined &&
							props.createKeepDictionary !== undefined &&
							props.deleteKeepDictionary !== undefined &&
							props.toggleKeepDictionary !== undefined &&
							props.addKeepWord !== undefined &&
							props.updateKeepWord !== undefined &&
							props.deleteKeepWord !== undefined && (
								<KeepWordsSection
									load={props.getKeepDictionaries}
									create={props.createKeepDictionary}
									remove={props.deleteKeepDictionary}
									toggle={props.toggleKeepDictionary}
									addWord={props.addKeepWord}
									updateWord={props.updateKeepWord}
									removeWord={props.deleteKeepWord}
								/>
							)}
						<DictionarySection
							currentPair={props.dictionaryPair}
							loadRules={props.getDictionaryRules}
							toggleSet={props.toggleDictionarySet}
						/>
					</>
				)}

				{props.section === 'models' && (
					<ModelsSection
						pairStatuses={props.pairStatuses}
						onDeletePair={props.onDeletePair}
						onCancelPairDownload={props.onCancelPairDownload}
						onRefreshPairStatuses={props.onRefreshPairStatuses}
					/>
				)}

				{props.section === 'privacy' && (
					<PrivacySection
						onClearBannerPreferences={props.onClearBannerPreferences}
						onClearTypedText={props.onClearTypedText}
					/>
				)}

				{props.section === 'about' && <AboutSection version={props.version} />}

				{props.section === 'help' && <HelpSection />}
			</div>
		</div>
	);
});
