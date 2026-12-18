import { memo } from 'react';
import { cx } from '@/shared/ui';
import type {
	CatalogPairStatus,
	DictionaryRuleDeleteResult,
	DictionaryRuleListResult,
	DictionaryRuleSavePayload,
	DictionaryRuleSaveResult,
	DictionarySetToggleResult,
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
	availablePairs: LanguagePair[];
	getDictionaryRules?: (
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<DictionaryRuleListResult>;
	saveDictionaryRule?: (payload: DictionaryRuleSavePayload) => Promise<DictionaryRuleSaveResult>;
	deleteDictionaryRule?: (
		sourceLanguage: string,
		targetLanguage: string,
		id: string,
	) => Promise<DictionaryRuleDeleteResult>;
	toggleDictionarySet?: (setId: string, enabled: boolean) => Promise<DictionarySetToggleResult>;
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
					<DictionarySection
						currentPair={props.dictionaryPair}
						availablePairs={props.availablePairs}
						pairStatuses={props.pairStatuses}
						loadRules={props.getDictionaryRules}
						saveRule={props.saveDictionaryRule}
						deleteRule={props.deleteDictionaryRule}
						toggleSet={props.toggleDictionarySet}
					/>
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
