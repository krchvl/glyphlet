import { useEffect, useState } from 'react';

import { useT } from '@/shared/i18n/react';
import { Switch, cx } from '@/shared/ui';
import type { LanguagePair } from '@/shared/languages';
import type {
	DictionaryBuiltinSetEntry,
	DictionaryBuiltinWord,
	DictionaryRuleListResult,
	DictionarySetToggleResult,
} from '@/shared/messaging';

export interface DictionarySectionProps {
	currentPair: LanguagePair;
	refreshToken?: number;
	loadRules?: (sourceLanguage: string, targetLanguage: string) => Promise<DictionaryRuleListResult>;
	toggleSet?: (setId: string, enabled: boolean) => Promise<DictionarySetToggleResult>;
	onSelectBuiltin: (setId: string) => void;
}

export function DictionarySection({
	currentPair,
	refreshToken,
	loadRules,
	toggleSet,
	onSelectBuiltin,
}: DictionarySectionProps) {
	const t = useT();
	const [sets, setSets] = useState<DictionaryBuiltinSetEntry[]>([]);
	const [words, setWords] = useState<DictionaryBuiltinWord[]>([]);
	const [diagnostics, setDiagnostics] = useState<string[]>([]);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [pendingId, setPendingId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(loadRules === undefined);

	useEffect(() => {
		let alive = true;

		if (loadRules === undefined) {
			return () => {
				alive = false;
			};
		}

		void loadRules(currentPair.sourceLanguage, currentPair.targetLanguage).then(
			(result) => {
				if (alive) {
					setSets(result.sets);
					setWords(result.words);
					setDiagnostics(result.diagnostics);
					setLoadError(null);
					setLoaded(true);
				}
			},
			() => {
				if (alive) {
					setLoadError(t('dictionary.loadFailed'));
					setLoaded(true);
				}
			},
		);

		return () => {
			alive = false;
		};
	}, [currentPair.sourceLanguage, currentPair.targetLanguage, loadRules, refreshToken, t]);

	async function toggleDictionary(set: DictionaryBuiltinSetEntry, enabled: boolean) {
		if (toggleSet === undefined || pendingId !== null) return;

		setActionError(null);
		setPendingId(set.id);
		try {
			const result = await toggleSet(set.id, enabled);
			setSets(result.sets);
		} catch {
			setActionError(t('dictionary.toggleFailed'));
		} finally {
			setPendingId(null);
		}
	}

	function visibleWordCount(set: DictionaryBuiltinSetEntry): number {
		const setWords = words.filter((word) => word.setId === set.id);

		if (setWords.length === 0) {
			return set.entryCount;
		}

		return setWords.filter((word) => word.overriddenBy?.suppressed !== true).length;
	}

	return (
		<>
			{loadError !== null && (
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{loadError}
				</p>
			)}
			{!loaded && <p className="gl-popup-section__empty">{t('dictionary.builtin.loading')}</p>}
			{loaded && sets.length === 0 && loadError === null && (
				<p className="gl-popup-section__empty">{t('dictionary.builtin.none')}</p>
			)}
			{sets.map((set) => {
				const wordCount = visibleWordCount(set);

				return (
					<article
						className={cx(
							'gl-keep-words__dictionary',
							!set.enabled && 'gl-popup-section__row--muted',
						)}
						key={set.id}
					>
						<div className="gl-keep-words__heading">
							<button
								className="gl-keep-words__open"
								type="button"
								onClick={() => onSelectBuiltin(set.id)}
							>
								<div>
									<strong>{set.name}</strong>
									<span>
										{t('dictionary.builtin.summary', {
											source: set.sourceLanguage.toUpperCase(),
											target: set.targetLanguage.toUpperCase(),
											words: t('dictionary.words.count', { count: wordCount }),
										})}
									</span>
								</div>
							</button>
							<Switch
								checked={set.enabled}
								label={t('dictionary.builtin.switch', { name: set.name })}
								disabled={toggleSet === undefined}
								busy={pendingId === set.id || pendingId !== null}
								onChange={(enabled) => void toggleDictionary(set, enabled)}
							/>
						</div>
					</article>
				);
			})}
			{actionError !== null && (
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{actionError}
				</p>
			)}
			{diagnostics.length > 0 && (
				<p className="gl-popup-section__text">{t('dictionary.builtin.unreadable')}</p>
			)}
		</>
	);
}
