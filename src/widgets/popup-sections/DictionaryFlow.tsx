import type {
	DictionaryRuleListResult,
	DictionarySetToggleResult,
	KeepDictionaryCreateResult,
	KeepDictionaryDeleteResult,
	KeepDictionaryListResult,
	KeepDictionaryToggleResult,
} from '@/shared/messaging';
import type { LanguagePair } from '@/shared/languages';

import { DictionarySection } from './DictionarySection';
import { KeepWordsSection } from './KeepWordsSection';

export type DictionaryFlowProps = {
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
	onSelectGlobal: (id: string) => void;
	onSelectBuiltin: (id: string) => void;
};

export function DictionaryFlow(props: DictionaryFlowProps) {
	return (
		<>
			{props.getKeepDictionaries !== undefined &&
				props.createKeepDictionary !== undefined &&
				props.deleteKeepDictionary !== undefined &&
				props.toggleKeepDictionary !== undefined && (
					<KeepWordsSection
						load={props.getKeepDictionaries}
						create={props.createKeepDictionary}
						remove={props.deleteKeepDictionary}
						toggle={props.toggleKeepDictionary}
						onSelect={props.onSelectGlobal}
					/>
				)}
			<DictionarySection
				key={`${props.dictionaryPair.sourceLanguage}:${props.dictionaryPair.targetLanguage}`}
				currentPair={props.dictionaryPair}
				loadRules={props.getDictionaryRules}
				toggleSet={props.toggleDictionarySet}
				onSelectBuiltin={props.onSelectBuiltin}
			/>
		</>
	);
}
