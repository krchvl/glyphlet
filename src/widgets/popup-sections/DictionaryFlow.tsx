import type {
	DictionaryRuleListResult,
	DictionarySetToggleResult,
	UserDictionaryCreateResult,
	UserDictionaryDeleteResult,
	UserDictionaryListResult,
	UserDictionaryToggleResult,
} from '@/shared/messaging';
import { useT } from '@/shared/i18n/react';
import type { LanguageOption, LanguagePair } from '@/shared/languages';
import type { DefaultLanguages } from '@/shared/settings';

import { DictionarySection } from './DictionarySection';
import { UserDictionariesSection } from './UserDictionariesSection';

export type DictionaryFlowProps = {
	dictionaryPair: LanguagePair;
	languageOptions: LanguageOption[];
	defaults: DefaultLanguages;
	refreshToken?: number;
	getDictionaryRules?: (
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<DictionaryRuleListResult>;
	toggleDictionarySet?: (setId: string, enabled: boolean) => Promise<DictionarySetToggleResult>;
	getUserDictionaries?: () => Promise<UserDictionaryListResult>;
	createUserDictionary?: (
		name: string,
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<UserDictionaryCreateResult>;
	deleteUserDictionary?: (id: string) => Promise<UserDictionaryDeleteResult>;
	toggleUserDictionary?: (id: string, enabled: boolean) => Promise<UserDictionaryToggleResult>;
	onSelectUser: (id: string) => void;
	onSelectBuiltin: (id: string) => void;
};

export function DictionaryFlow(props: DictionaryFlowProps) {
	const t = useT();

	return (
		<section className="gl-popup-section gl-keep-words" aria-labelledby="gl-dictionaries-title">
			<h2 className="gl-popup-section__title" id="gl-dictionaries-title">
				{t('dictionary.section.title')}
			</h2>
			<p className="gl-popup-section__text">{t('dictionary.section.description')}</p>
			<div className="gl-keep-words__list">
				{props.getUserDictionaries !== undefined &&
					props.createUserDictionary !== undefined &&
					props.deleteUserDictionary !== undefined &&
					props.toggleUserDictionary !== undefined && (
						<UserDictionariesSection
							languageOptions={props.languageOptions}
							defaults={props.defaults}
							refreshToken={props.refreshToken}
							load={props.getUserDictionaries}
							create={props.createUserDictionary}
							remove={props.deleteUserDictionary}
							toggle={props.toggleUserDictionary}
							onSelect={props.onSelectUser}
						/>
					)}
				<DictionarySection
					key={`${props.dictionaryPair.sourceLanguage}:${props.dictionaryPair.targetLanguage}`}
					currentPair={props.dictionaryPair}
					refreshToken={props.refreshToken}
					loadRules={props.getDictionaryRules}
					toggleSet={props.toggleDictionarySet}
					onSelectBuiltin={props.onSelectBuiltin}
				/>
			</div>
		</section>
	);
}
