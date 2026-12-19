import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

import { cx } from '@/shared/ui';
import type {
	CatalogPairStatus,
	DictionaryRuleDeleteResult,
	DictionaryRuleListResult,
	DictionaryRuleSavePayload,
	DictionaryRuleSaveResult,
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
import { BuiltinDictionaryDetail } from './BuiltinDictionaryDetail';
import { DictionaryFlow } from './DictionaryFlow';
import { GlobalDictionaryDetail } from './GlobalDictionaryDetail';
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
	detailBackRef?: RefObject<(() => boolean) | null>;
	renderedSection: PopupSectionId | null;
}

type DictionarySelection = { kind: 'global' | 'builtin'; id: string };

const DETAIL_CLOSE_MS = 320;

export const PopupSections = function PopupSections(props: PopupSectionsProps) {
	const open = props.section !== null;
	const visibleSection = props.section ?? props.renderedSection;
	const [dictionaryDetail, setDictionaryDetail] = useState<DictionarySelection | null>(null);
	const [renderedDetail, setRenderedDetail] = useState<DictionarySelection | null>(null);
	const detailCloseTimerRef = useRef<number | null>(null);
	const { detailBackRef } = props;
	const detailOpen = dictionaryDetail !== null;
	const keepDetailReady =
		props.getKeepDictionaries !== undefined &&
		props.toggleKeepDictionary !== undefined &&
		props.addKeepWord !== undefined &&
		props.updateKeepWord !== undefined &&
		props.deleteKeepWord !== undefined;
	const builtinDetailReady =
		props.getDictionaryRules !== undefined &&
		props.saveDictionaryRule !== undefined &&
		props.deleteDictionaryRule !== undefined &&
		props.toggleDictionarySet !== undefined;

	const clearDetailCloseTimer = useCallback(() => {
		if (detailCloseTimerRef.current !== null) {
			window.clearTimeout(detailCloseTimerRef.current);
			detailCloseTimerRef.current = null;
		}
	}, []);

	const openDictionaryDetail = useCallback(
		(selection: DictionarySelection) => {
			clearDetailCloseTimer();
			setRenderedDetail(selection);
			setDictionaryDetail(selection);
		},
		[clearDetailCloseTimer],
	);

	const closeDictionaryDetail = useCallback(() => {
		clearDetailCloseTimer();
		setDictionaryDetail(null);
		detailCloseTimerRef.current = window.setTimeout(() => {
			setRenderedDetail(null);
			detailCloseTimerRef.current = null;
		}, DETAIL_CLOSE_MS);
	}, [clearDetailCloseTimer]);

	useEffect(() => clearDetailCloseTimer, [clearDetailCloseTimer]);

	useEffect(() => {
		if (detailBackRef === undefined) {
			return;
		}

		if (dictionaryDetail === null) {
			detailBackRef.current = null;

			return;
		}

		detailBackRef.current = () => {
			closeDictionaryDetail();

			return true;
		};

		return () => {
			detailBackRef.current = null;
		};
	}, [detailBackRef, dictionaryDetail, closeDictionaryDetail]);

	return (
		<div
			className={cx('gl-popup-sections', open && 'gl-popup-sections--open')}
			aria-hidden={open ? undefined : true}
		>
			<div
				className={cx('gl-popup-sections__body', detailOpen && 'gl-popup-sections__body--pushed')}
				aria-hidden={detailOpen || undefined}
				inert={detailOpen || undefined}
			>
				{visibleSection === 'settings' && (
					<SettingsSection
						theme={props.theme}
						onThemeChange={props.onThemeChange}
						defaultTargetLanguage={props.defaultTargetLanguage}
						onOpenDefaultLanguagePicker={props.onOpenDefaultLanguagePicker}
					/>
				)}

				{visibleSection === 'dictionary' && (
					<DictionaryFlow
						dictionaryPair={props.dictionaryPair}
						getDictionaryRules={props.getDictionaryRules}
						toggleDictionarySet={props.toggleDictionarySet}
						getKeepDictionaries={props.getKeepDictionaries}
						createKeepDictionary={props.createKeepDictionary}
						deleteKeepDictionary={props.deleteKeepDictionary}
						toggleKeepDictionary={props.toggleKeepDictionary}
						onSelectGlobal={(id) => openDictionaryDetail({ kind: 'global', id })}
						onSelectBuiltin={(id) => openDictionaryDetail({ kind: 'builtin', id })}
					/>
				)}

				{visibleSection === 'models' && (
					<ModelsSection
						pairStatuses={props.pairStatuses}
						onDeletePair={props.onDeletePair}
						onCancelPairDownload={props.onCancelPairDownload}
						onRefreshPairStatuses={props.onRefreshPairStatuses}
					/>
				)}

				{visibleSection === 'privacy' && (
					<PrivacySection
						onClearBannerPreferences={props.onClearBannerPreferences}
						onClearTypedText={props.onClearTypedText}
					/>
				)}

				{visibleSection === 'about' && <AboutSection version={props.version} />}

				{visibleSection === 'help' && <HelpSection />}
			</div>

			{visibleSection === 'dictionary' && (
				<div
					className={cx(
						'gl-popup-sections__detail',
						detailOpen && 'gl-popup-sections__detail--open',
					)}
					aria-hidden={detailOpen ? undefined : true}
					inert={detailOpen ? undefined : true}
				>
					{renderedDetail?.kind === 'global' && keepDetailReady && (
						<GlobalDictionaryDetail
							id={renderedDetail.id}
							load={props.getKeepDictionaries!}
							toggle={props.toggleKeepDictionary!}
							addWord={props.addKeepWord!}
							updateWord={props.updateKeepWord!}
							removeWord={props.deleteKeepWord!}
						/>
					)}
					{renderedDetail?.kind === 'builtin' && builtinDetailReady && (
						<BuiltinDictionaryDetail
							setId={renderedDetail.id}
							currentPair={props.dictionaryPair}
							loadRules={props.getDictionaryRules!}
							saveRule={props.saveDictionaryRule!}
							deleteRule={props.deleteDictionaryRule!}
							toggleSet={props.toggleDictionarySet!}
						/>
					)}
				</div>
			)}
		</div>
	);
};
