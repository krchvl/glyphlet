import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

import { cx } from '@/shared/ui';
import type {
	CatalogModelInfoResult,
	CatalogPairStatus,
	DictionaryRuleDeleteResult,
	DictionaryRuleListResult,
	DictionaryRuleSavePayload,
	DictionaryRuleSaveResult,
	DictionarySetToggleResult,
	UserDictionaryCreateResult,
	UserDictionaryDeleteResult,
	UserDictionaryListResult,
	UserDictionaryToggleResult,
	UserDictionaryWordAddResult,
	UserDictionaryWordUpdateResult,
	UserDictionaryWordDeleteResult,
	ModelCancelPairDownloadResult,
	ModelCheckResult,
	ModelDeletePairResult,
	ModelDownloadResult,
} from '@/shared/messaging';
import { pairKey } from '@/shared/languages';
import type { LanguageOption, LanguagePair } from '@/shared/languages';
import type { DefaultLanguages } from '@/shared/settings';
import type { LanguageDefaultSide } from '@/entrypoints/popup/lib/use-popup-settings';
import type { ThemePreference } from '@/shared/settings';

import { ModelDetail } from './ModelDetail';
import { ModelsSection } from './ModelsSection';
import type { ModelDownloadStart } from './AddModelsDialog';
import { BuiltinDictionaryDetail } from './BuiltinDictionaryDetail';
import { DictionaryFlow } from './DictionaryFlow';
import { UserDictionaryDetail } from './UserDictionaryDetail';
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
	defaults: DefaultLanguages;
	onOpenDefaultLanguagePicker: (side: LanguageDefaultSide) => void;
	pairStatuses: Record<string, CatalogPairStatus>;
	onDeletePair?: (sourceLanguage: string, targetLanguage: string) => Promise<ModelDeletePairResult>;
	onCancelPairDownload?: (
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<ModelCancelPairDownloadResult>;
	onRefreshPairStatuses?: () => Promise<void>;
	getModelInfo?: (modelId: string) => Promise<CatalogModelInfoResult>;
	checkModel?: (modelId: string) => Promise<ModelCheckResult>;
	downloadModel?: (modelId: string) => Promise<ModelDownloadResult>;
	onModelDownloadsStarted?: (download: ModelDownloadStart) => void;
	onModelsAlreadyDownloaded?: (sourceLanguage: string, targetLanguage: string) => void;
	dictionaryPair: LanguagePair;
	languageOptions: LanguageOption[];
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
	getUserDictionaries?: () => Promise<UserDictionaryListResult>;
	createUserDictionary?: (
		name: string,
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<UserDictionaryCreateResult>;
	deleteUserDictionary?: (id: string) => Promise<UserDictionaryDeleteResult>;
	toggleUserDictionary?: (id: string, enabled: boolean) => Promise<UserDictionaryToggleResult>;
	addUserDictionaryWord?: (
		dictionaryId: string,
		source: string,
		target: string,
	) => Promise<UserDictionaryWordAddResult>;
	updateUserDictionaryWord?: (
		dictionaryId: string,
		id: string,
		source: string,
		target: string,
	) => Promise<UserDictionaryWordUpdateResult>;
	deleteUserDictionaryWord?: (
		dictionaryId: string,
		id: string,
	) => Promise<UserDictionaryWordDeleteResult>;
	onClearBannerPreferences: () => Promise<void>;
	onClearTypedText: () => void;
	detailBackRef?: RefObject<(() => boolean) | null>;
	renderedSection: PopupSectionId | null;
}

type DictionarySelection = { kind: 'user' | 'builtin'; id: string };

const DETAIL_CLOSE_MS = 320;

export const PopupSections = function PopupSections(props: PopupSectionsProps) {
	const open = props.section !== null;
	const visibleSection = props.section ?? props.renderedSection;
	const [dictionaryDetail, setDictionaryDetail] = useState<DictionarySelection | null>(null);
	const [renderedDetail, setRenderedDetail] = useState<DictionarySelection | null>(null);
	const [modelDetail, setModelDetail] = useState<{
		sourceLanguage: string;
		targetLanguage: string;
	} | null>(null);
	const [renderedModelDetail, setRenderedModelDetail] = useState<{
		sourceLanguage: string;
		targetLanguage: string;
	} | null>(null);
	const [listRefreshToken, setListRefreshToken] = useState(0);
	const detailCloseTimerRef = useRef<number | null>(null);
	const { detailBackRef } = props;
	const detailOpen = dictionaryDetail !== null || modelDetail !== null;
	const userDetailReady =
		props.getUserDictionaries !== undefined &&
		props.toggleUserDictionary !== undefined &&
		props.addUserDictionaryWord !== undefined &&
		props.updateUserDictionaryWord !== undefined &&
		props.deleteUserDictionaryWord !== undefined;
	const builtinDetailReady =
		props.getDictionaryRules !== undefined &&
		props.saveDictionaryRule !== undefined &&
		props.deleteDictionaryRule !== undefined &&
		props.toggleDictionarySet !== undefined;
	const modelDetailReady = props.getModelInfo !== undefined && props.checkModel !== undefined;
	const renderedModelStatus =
		renderedModelDetail === null
			? undefined
			: props.pairStatuses[
					pairKey(renderedModelDetail.sourceLanguage, renderedModelDetail.targetLanguage)
				];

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
		setListRefreshToken((current) => current + 1);
		detailCloseTimerRef.current = window.setTimeout(() => {
			setRenderedDetail(null);
			detailCloseTimerRef.current = null;
		}, DETAIL_CLOSE_MS);
	}, [clearDetailCloseTimer]);

	const openModelDetail = useCallback(
		(sourceLanguage: string, targetLanguage: string) => {
			clearDetailCloseTimer();
			setRenderedModelDetail({ sourceLanguage, targetLanguage });
			setModelDetail({ sourceLanguage, targetLanguage });
		},
		[clearDetailCloseTimer],
	);

	const closeModelDetail = useCallback(() => {
		clearDetailCloseTimer();
		setModelDetail(null);
		detailCloseTimerRef.current = window.setTimeout(() => {
			setRenderedModelDetail(null);
			detailCloseTimerRef.current = null;
		}, DETAIL_CLOSE_MS);
	}, [clearDetailCloseTimer]);

	useEffect(() => clearDetailCloseTimer, [clearDetailCloseTimer]);

	useEffect(() => {
		if (detailBackRef === undefined) {
			return;
		}

		if (dictionaryDetail !== null) {
			detailBackRef.current = () => {
				closeDictionaryDetail();

				return true;
			};

			return () => {
				detailBackRef.current = null;
			};
		}

		if (modelDetail !== null) {
			detailBackRef.current = () => {
				closeModelDetail();

				return true;
			};

			return () => {
				detailBackRef.current = null;
			};
		}

		detailBackRef.current = null;

		return () => {
			detailBackRef.current = null;
		};
	}, [detailBackRef, dictionaryDetail, modelDetail, closeDictionaryDetail, closeModelDetail]);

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
						defaults={props.defaults}
						onOpenDefaultLanguagePicker={props.onOpenDefaultLanguagePicker}
					/>
				)}

				{visibleSection === 'dictionary' && (
					<DictionaryFlow
						dictionaryPair={props.dictionaryPair}
						languageOptions={props.languageOptions}
						defaults={props.defaults}
						refreshToken={listRefreshToken}
						getDictionaryRules={props.getDictionaryRules}
						toggleDictionarySet={props.toggleDictionarySet}
						getUserDictionaries={props.getUserDictionaries}
						createUserDictionary={props.createUserDictionary}
						deleteUserDictionary={props.deleteUserDictionary}
						toggleUserDictionary={props.toggleUserDictionary}
						onSelectUser={(id) => openDictionaryDetail({ kind: 'user', id })}
						onSelectBuiltin={(id) => openDictionaryDetail({ kind: 'builtin', id })}
					/>
				)}

				{visibleSection === 'models' && (
					<ModelsSection
						pairStatuses={props.pairStatuses}
						languageOptions={props.languageOptions}
						onDeletePair={props.onDeletePair}
						onCancelPairDownload={props.onCancelPairDownload}
						onRefreshPairStatuses={props.onRefreshPairStatuses}
						defaults={props.defaults}
						onSelect={modelDetailReady ? openModelDetail : undefined}
						checkModel={props.checkModel}
						downloadModel={props.downloadModel}
						onDownloadsStarted={props.onModelDownloadsStarted}
						onAlreadyDownloaded={props.onModelsAlreadyDownloaded}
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
					{renderedDetail?.kind === 'user' && userDetailReady && (
						<UserDictionaryDetail
							id={renderedDetail.id}
							load={props.getUserDictionaries!}
							toggle={props.toggleUserDictionary!}
							addWord={props.addUserDictionaryWord!}
							updateWord={props.updateUserDictionaryWord!}
							removeWord={props.deleteUserDictionaryWord!}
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

			{visibleSection === 'models' && modelDetailReady && (
				<div
					className={cx(
						'gl-popup-sections__detail',
						modelDetail !== null && 'gl-popup-sections__detail--open',
					)}
					aria-hidden={modelDetail !== null ? undefined : true}
					inert={modelDetail !== null ? undefined : true}
				>
					{renderedModelDetail !== null &&
						props.getModelInfo !== undefined &&
						props.checkModel !== undefined && (
							<ModelDetail
								key={pairKey(
									renderedModelDetail.sourceLanguage,
									renderedModelDetail.targetLanguage,
								)}
								sourceLanguage={renderedModelDetail.sourceLanguage}
								targetLanguage={renderedModelDetail.targetLanguage}
								modelIds={renderedModelStatus?.modelIds ?? []}
								routeKind={renderedModelStatus?.viaLanguage !== undefined ? 'pivot' : 'direct'}
								viaLanguage={renderedModelStatus?.viaLanguage}
								getModelInfo={props.getModelInfo}
								checkModel={props.checkModel}
							/>
						)}
				</div>
			)}
		</div>
	);
};
