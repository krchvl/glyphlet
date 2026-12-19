import { useEffect, useState } from 'react';

import { Switch, cx } from '@/shared/ui';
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
	onSelectBuiltin: (setId: string) => void;
}

export function DictionarySection({
	currentPair,
	loadRules,
	toggleSet,
	onSelectBuiltin,
}: DictionarySectionProps) {
	const [sets, setSets] = useState<DictionaryBuiltinSetEntry[]>([]);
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
					setDiagnostics(result.diagnostics);
					setLoadError(null);
					setLoaded(true);
				}
			},
			() => {
				if (alive) {
					setLoadError('Couldn’t load the dictionaries. Try again.');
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

		setActionError(null);
		setPendingId(set.id);
		try {
			const result = await toggleSet(set.id, enabled);
			setSets(result.sets);
		} catch {
			setActionError('Couldn’t change this dictionary. Try again.');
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
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{loadError}
				</p>
			)}
			{!loaded && <p className="gl-popup-section__empty">Loading dictionaries…</p>}
			{loaded && sets.length === 0 && loadError === null && (
				<p className="gl-popup-section__empty">No built-in dictionaries for this language pair.</p>
			)}
			{sets.map((set) => (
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
									{set.sourceLanguage.toUpperCase()} → {set.targetLanguage.toUpperCase()} ·{' '}
									{set.entryCount} {set.entryCount === 1 ? 'word' : 'words'}
								</span>
							</div>
						</button>
						<Switch
							checked={set.enabled}
							label={`${set.name} built-in dictionary`}
							disabled={toggleSet === undefined}
							busy={pendingId === set.id || pendingId !== null}
							onChange={(enabled) => void toggleDictionary(set, enabled)}
						/>
					</div>
				</article>
			))}
			{actionError !== null && (
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{actionError}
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
