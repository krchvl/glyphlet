import { cx } from '@/shared/ui';
import type {
	CatalogPairStatus,
	ModelCancelPairDownloadResult,
	ModelDeletePairResult,
} from '@/shared/messaging';
import type { ThemePreference } from '@/shared/settings';

import { ModelsSection } from './ModelsSection';
import { AboutSection, AdvancedSection, DictionarySection, HelpSection } from './InfoSections';
import { PrivacySection } from './PrivacySection';
import { SettingsSection } from './SettingsSection';

import './popup-sections.css';

export type PopupSectionId =
	'settings' | 'dictionary' | 'models' | 'privacy' | 'advanced' | 'about' | 'help';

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
	onClearBannerPreferences: () => Promise<void>;
	onClearTypedText: () => void;
}

export function PopupSections(props: PopupSectionsProps) {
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

				{props.section === 'dictionary' && <DictionarySection />}

				{props.section === 'models' && (
					<ModelsSection
						pairStatuses={props.pairStatuses}
						onDeletePair={props.onDeletePair}
						onCancelPairDownload={props.onCancelPairDownload}
					/>
				)}

				{props.section === 'privacy' && (
					<PrivacySection
						onClearBannerPreferences={props.onClearBannerPreferences}
						onClearTypedText={props.onClearTypedText}
					/>
				)}

				{props.section === 'advanced' && <AdvancedSection />}

				{props.section === 'about' && <AboutSection version={props.version} />}

				{props.section === 'help' && <HelpSection />}
			</div>
		</div>
	);
}
