import { Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button, IconButton, Switch, cx } from '@/shared/ui';
import { DICTIONARY_RULE_TEXT_MAX_LENGTH } from '@/shared/messaging';
import type { LanguagePair } from '@/shared/languages';
import type {
	DictionaryBuiltinSetEntry,
	DictionaryBuiltinWord,
	DictionaryRuleDeleteResult,
	DictionaryRuleEntry,
	DictionaryRuleListResult,
	DictionaryRuleSavePayload,
	DictionaryRuleSaveResult,
	DictionarySetToggleResult,
} from '@/shared/messaging';

import { WordEditDialog } from './WordEditDialog';

export type BuiltinDictionaryDetailProps = {
	setId: string;
	currentPair: LanguagePair;
	loadRules: (sourceLanguage: string, targetLanguage: string) => Promise<DictionaryRuleListResult>;
	saveRule: (payload: DictionaryRuleSavePayload) => Promise<DictionaryRuleSaveResult>;
	deleteRule: (
		sourceLanguage: string,
		targetLanguage: string,
		id: string,
	) => Promise<DictionaryRuleDeleteResult>;
	toggleSet: (setId: string, enabled: boolean) => Promise<DictionarySetToggleResult>;
};

type EditorDraft = {
	rowKey: string;
	id: string | null;
	source: string;
	target: string;
	lockedSource: boolean;
};

function wordRowKey(word: DictionaryBuiltinWord): string {
	return `word:${word.setId}:${word.source}`;
}

function ruleRowKey(rule: DictionaryRuleEntry): string {
	return `rule:${rule.id}`;
}

export function BuiltinDictionaryDetail({
	setId,
	currentPair,
	loadRules,
	saveRule,
	deleteRule,
	toggleSet,
}: BuiltinDictionaryDetailProps) {
	const [sets, setSets] = useState<DictionaryBuiltinSetEntry[]>([]);
	const [words, setWords] = useState<DictionaryBuiltinWord[]>([]);
	const [rules, setRules] = useState<DictionaryRuleEntry[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [pendingId, setPendingId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [editing, setEditing] = useState<EditorDraft | null>(null);
	const [editorMode, setEditorMode] = useState<'add' | 'edit'>('edit');
	const [editError, setEditError] = useState<string | null>(null);
	const [editorOpen, setEditorOpen] = useState(false);
	const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

	useEffect(() => {
		let alive = true;

		void loadRules(currentPair.sourceLanguage, currentPair.targetLanguage).then(
			(result) => {
				if (alive) {
					setSets(result.sets);
					setWords(result.words);
					setRules(result.rules);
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

	const set = sets.find((s) => s.id === setId) ?? null;
	const selectedWords = words.filter((word) => word.setId === setId);
	const customRules = rules.filter(
		(rule) =>
			rule.dictionaryId === null && !words.some((word) => word.overriddenBy?.id === rule.id),
	);

	async function refresh() {
		try {
			const result = await loadRules(currentPair.sourceLanguage, currentPair.targetLanguage);
			setSets(result.sets);
			setWords(result.words);
			setRules(result.rules);
		} catch {
			// keep current listing
		}
	}

	async function toggleDictionary(enabled: boolean) {
		if (set === null || pendingId !== null) return;

		setActionError(null);
		setPendingId(set.id);
		try {
			const result = await toggleSet(set.id, enabled);
			setSets(result.sets);
			await refresh();
		} catch {
			setActionError('Couldn’t change this dictionary. Try again.');
		} finally {
			setPendingId(null);
		}
	}

	function startAdding() {
		setActionError(null);
		setEditError(null);
		setConfirmDeleteKey(null);
		setEditorMode('add');
		setEditing({
			rowKey: 'new',
			id: null,
			source: '',
			target: '',
			lockedSource: false,
		});
		setEditorOpen(true);
	}

	function startEditing(word: DictionaryBuiltinWord) {
		const override = word.overriddenBy;
		setActionError(null);
		setEditError(null);
		setConfirmDeleteKey(null);
		setEditorMode('edit');
		setEditing(
			override === null
				? {
						rowKey: wordRowKey(word),
						id: null,
						source: word.source,
						target: word.target,
						lockedSource: true,
					}
				: {
						rowKey: wordRowKey(word),
						id: override.id,
						source: override.source,
						target: override.target,
						lockedSource: true,
					},
		);
		setEditorOpen(true);
	}

	function startEditingRule(rule: DictionaryRuleEntry) {
		setActionError(null);
		setEditError(null);
		setConfirmDeleteKey(null);
		setEditorMode('edit');
		setEditing({
			rowKey: ruleRowKey(rule),
			id: rule.id,
			source: rule.source,
			target: rule.target,
			lockedSource: false,
		});
		setEditorOpen(true);
	}

	function cancelEditing() {
		if (pendingId !== null) return;

		setEditorOpen(false);
	}

	async function saveEdit() {
		if (pendingId !== null || editing === null) return;

		const source = editing.source.trim();
		const target = editing.target.trim();

		if (source.length === 0 || target.length === 0) {
			setEditError('Enter both the word and its translation.');
			return;
		}

		setEditError(null);
		setPendingId(editing.id ?? editing.rowKey);

		try {
			await saveRule({
				...(editing.id === null ? {} : { id: editing.id }),
				sourceLanguage: currentPair.sourceLanguage,
				targetLanguage: currentPair.targetLanguage,
				source,
				target,
			});
			setEditorOpen(false);
			await refresh();
		} catch {
			setEditError('Couldn’t save this word.');
		} finally {
			setPendingId(null);
		}
	}

	async function removeEntry(rule: DictionaryRuleEntry) {
		if (pendingId !== null) return;

		setActionError(null);
		setPendingId(rule.id);

		try {
			await deleteRule(rule.sourceLanguage, rule.targetLanguage, rule.id);
			setConfirmDeleteKey(null);
			await refresh();
		} catch {
			setActionError('Couldn’t remove this word.');
		} finally {
			setPendingId(null);
		}
	}

	async function suppressWord(word: DictionaryBuiltinWord) {
		if (pendingId !== null) return;

		setActionError(null);
		setPendingId(wordRowKey(word));

		try {
			await saveRule({
				sourceLanguage: currentPair.sourceLanguage,
				targetLanguage: currentPair.targetLanguage,
				source: word.source,
				target: word.target,
				suppressed: true,
			});
			setConfirmDeleteKey(null);
			await refresh();
		} catch {
			setActionError('Couldn’t remove this word.');
		} finally {
			setPendingId(null);
		}
	}

	if (!loaded) {
		return <p className="gl-popup-section__empty">Loading dictionary…</p>;
	}

	if (loadError !== null) {
		return (
			<section className="gl-popup-section" aria-label="Dictionary detail">
				<p className="gl-popup-section__row-error">{loadError}</p>
			</section>
		);
	}

	if (set === null) {
		return (
			<section className="gl-popup-section" aria-label="Dictionary detail">
				<p className="gl-popup-section__empty">Dictionary not found.</p>
			</section>
		);
	}

	return (
		<section className="gl-popup-section gl-keep-words" aria-label={set.name}>
			<div className="gl-keep-words__detail-heading">
				<div>
					<h2 className="gl-popup-section__title">{set.name}</h2>
					<p className="gl-popup-section__text">
						{set.sourceLanguage.toUpperCase()} → {set.targetLanguage.toUpperCase()} ·{' '}
						{selectedWords.length} {selectedWords.length === 1 ? 'word' : 'words'}
					</p>
				</div>
				<Switch
					checked={set.enabled}
					label={`${set.name} built-in dictionary`}
					disabled={pendingId !== null}
					onChange={(enabled) => void toggleDictionary(enabled)}
				/>
			</div>

			<div className="gl-keep-words__add-actions">
				<Button variant="secondary" fullWidth disabled={pendingId !== null} onClick={startAdding}>
					<Plus size={16} aria-hidden="true" /> Add word
				</Button>
			</div>

			{actionError !== null && (
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{actionError}
				</p>
			)}

			{selectedWords.length === 0 && (
				<p className="gl-popup-section__empty">No built-in words in this dictionary.</p>
			)}

			{selectedWords.map((word) => {
				const override = word.overriddenBy;
				const removed = override?.suppressed === true;
				const key = wordRowKey(word);
				const isPending =
					override !== null && (pendingId === override.id || confirmDeleteKey === key);

				return (
					<div
						className={cx('gl-keep-words__word', removed && 'gl-popup-section__row--muted')}
						key={key}
					>
						<button
							type="button"
							className="gl-keep-words__word-text"
							aria-label={override === null ? `Override ${word.source}` : `Edit ${word.source}`}
							disabled={removed || pendingId !== null || isPending}
							onClick={() => startEditing(word)}
						>
							<span className="gl-keep-words__word-copy">
								<span>{word.source}</span>
								<span className="gl-keep-words__word-meta">
									{removed
										? 'Removed'
										: override === null
											? word.target
											: `${override.target}${override.enabled ? '' : ' · Turned off'}`}
								</span>
							</span>
							<Pencil size={16} aria-hidden="true" className="gl-keep-words__word-edit-icon" />
						</button>
						{removed && override !== null ? (
							<IconButton
								label={`Restore ${word.source}`}
								disabled={pendingId !== null}
								onClick={() => void removeEntry(override)}
								icon={<RotateCcw size={16} aria-hidden="true" />}
							/>
						) : confirmDeleteKey === key ? (
							<div
								className="gl-keep-words__confirm"
								role="group"
								aria-label={`Remove ${word.source}`}
							>
								<Button
									variant="secondary"
									disabled={pendingId !== null}
									onClick={() => setConfirmDeleteKey(null)}
								>
									Cancel
								</Button>
								<Button
									variant="danger"
									disabled={pendingId !== null}
									onClick={() =>
										void (override === null ? suppressWord(word) : removeEntry(override))
									}
								>
									Delete
								</Button>
							</div>
						) : (
							<IconButton
								label={`Remove ${word.source}`}
								tone="danger"
								disabled={pendingId !== null || isPending}
								onClick={() => setConfirmDeleteKey(key)}
								icon={<Trash2 size={16} aria-hidden="true" />}
							/>
						)}
					</div>
				);
			})}

			{customRules.length > 0 && <p className="gl-popup-section__label">Custom words</p>}

			{customRules.map((rule) => {
				const key = ruleRowKey(rule);
				const isPending = pendingId === rule.id || confirmDeleteKey === key;

				return (
					<div
						className={cx('gl-keep-words__word', !rule.enabled && 'gl-popup-section__row--muted')}
						key={key}
					>
						<button
							type="button"
							className="gl-keep-words__word-text"
							aria-label={`Edit ${rule.source}`}
							disabled={pendingId !== null || isPending}
							onClick={() => startEditingRule(rule)}
						>
							<span className="gl-keep-words__word-copy">
								<span>{rule.source}</span>
								<span className="gl-keep-words__word-meta">
									{rule.target}
									{rule.enabled ? '' : ' · Turned off'}
								</span>
							</span>
							<Pencil size={16} aria-hidden="true" className="gl-keep-words__word-edit-icon" />
						</button>
						{confirmDeleteKey === key ? (
							<div
								className="gl-keep-words__confirm"
								role="group"
								aria-label={`Remove ${rule.source}`}
							>
								<Button
									variant="secondary"
									disabled={pendingId !== null}
									onClick={() => setConfirmDeleteKey(null)}
								>
									Cancel
								</Button>
								<Button
									variant="danger"
									disabled={pendingId !== null}
									onClick={() => void removeEntry(rule)}
								>
									Delete
								</Button>
							</div>
						) : (
							<IconButton
								label={`Remove ${rule.source}`}
								tone="danger"
								disabled={pendingId !== null || isPending}
								onClick={() => setConfirmDeleteKey(key)}
								icon={<Trash2 size={16} aria-hidden="true" />}
							/>
						)}
					</div>
				);
			})}

			<WordEditDialog
				open={editorOpen}
				title={
					editorMode === 'add'
						? 'Add word'
						: editing?.lockedSource === true
							? 'Override word'
							: 'Edit word'
				}
				fields={
					editing === null
						? []
						: [
								{
									id: 'gl-detail-word-edit-source',
									label: 'Word',
									value: editing.source,
									maxLength: DICTIONARY_RULE_TEXT_MAX_LENGTH,
									readOnly: editing.lockedSource,
									onChange: (value) =>
										setEditing((prev) => (prev === null ? prev : { ...prev, source: value })),
								},
								{
									id: 'gl-detail-word-edit-target',
									label: 'Translation',
									value: editing.target,
									maxLength: DICTIONARY_RULE_TEXT_MAX_LENGTH,
									onChange: (value) =>
										setEditing((prev) => (prev === null ? prev : { ...prev, target: value })),
								},
							]
				}
				error={editError}
				busy={pendingId !== null}
				canSubmit={
					editing !== null && editing.source.trim().length > 0 && editing.target.trim().length > 0
				}
				onSubmit={() => void saveEdit()}
				onClose={cancelEditing}
			/>
		</section>
	);
}
