import { useEffect, useState } from 'react';

import { Switch } from '@/shared/ui';
import type { LanguagePair } from '@/shared/languages';
import type {
	DictionaryBuiltinSetEntry,
	DictionaryRuleListResult,
	DictionarySetToggleResult,
} from '@/shared/messaging';

export interface DictionarySectionProps {
	currentPair: LanguagePair;
	loadRules?: (sourceLanguage: string, targetLanguage: string) => Promise<DictionaryRuleListResult>;
	toggleSet?: (setId: string, enabled: boolean) => Promise<DictionarySetToggleResult>;
}

export function DictionarySection({ currentPair, loadRules, toggleSet }: DictionarySectionProps) {
	const [sets, setSets] = useState<DictionaryBuiltinSetEntry[]>([]);
	const [diagnostics, setDiagnostics] = useState<string[]>([]);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [pendingId, setPendingId] = useState<string | null>(null);
	const [toggleError, setToggleError] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);

	useEffect(() => {
		let alive = true;
		const request =
			loadRules === undefined
				? Promise.resolve(null)
				: loadRules(currentPair.sourceLanguage, currentPair.targetLanguage);

		void request.then(
			(result) => {
				if (alive) {
					setSets(result?.sets ?? []);
					setDiagnostics(result?.diagnostics ?? []);
					setLoadError(null);
					setLoaded(true);
				}
			},
			() => {
				if (alive) {
					setLoadError('Couldn’t load the built-in dictionaries. Try again.');
					setLoaded(true);
				}
			},
		);

		return () => {
			alive = false;
		};
	}, [currentPair.sourceLanguage, currentPair.targetLanguage, loadRules]);

	async function toggleDictionary(set: DictionaryBuiltinSetEntry, enabled: boolean) {
		if (toggleSet === undefined || pendingId !== null) return;

		setToggleError(null);
		setPendingId(set.id);
		try {
			const result = await toggleSet(set.id, enabled);
			setSets(result.sets);
		} catch {
			setToggleError('Couldn’t change this dictionary. Try again.');
		} finally {
			setPendingId(null);
		}
	}

	return (
		<section className="gl-popup-section" aria-labelledby="gl-dictionary-title">
			<h2 className="gl-popup-section__title" id="gl-dictionary-title">
				Built-in dictionaries
			</h2>
			{loadError !== null && (
				<p className="gl-popup-section__row-error" role="alert">
					{loadError}
				</p>
			)}
			{!loaded && <p className="gl-popup-section__empty">Loading dictionaries…</p>}
			{loaded && sets.length === 0 && loadError === null && (
				<p className="gl-popup-section__empty">No built-in dictionaries for this language pair.</p>
			)}
			{sets.map((set) => (
				<div className="gl-popup-section__row" key={set.id}>
					<span className="gl-popup-section__row-text">
						<span className="gl-popup-section__row-title">{set.name}</span>
						<span className="gl-popup-section__row-meta">
							{set.sourceLanguage.toUpperCase()} → {set.targetLanguage.toUpperCase()} ·{' '}
							{set.entryCount} {set.entryCount === 1 ? 'phrase' : 'phrases'}
						</span>
					</span>
					<Switch
						checked={set.enabled}
						label={`${set.name} built-in dictionary`}
						disabled={toggleSet === undefined}
						busy={pendingId === set.id || pendingId !== null}
						onChange={(enabled) => void toggleDictionary(set, enabled)}
					/>
				</div>
			))}
			{toggleError !== null && (
				<p className="gl-popup-section__row-error" role="alert">
					{toggleError}
				</p>
			)}
			{diagnostics.length > 0 && (
				<p className="gl-popup-section__text">
					A built-in dictionary could not be read, so its phrases are not applied.
				</p>
			)}
		</section>
	);
}
