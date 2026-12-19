import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';

import { Button, IconButton, Switch } from '@/shared/ui';
import { KEEP_WORD_MAX_LENGTH } from '@/shared/messaging';
import type {
	KeepDictionaryEntry,
	KeepDictionaryListResult,
	KeepDictionaryToggleResult,
	KeepWordAddResult,
	KeepWordDeleteResult,
	KeepWordUpdateResult,
} from '@/shared/messaging';

export type GlobalDictionaryDetailProps = {
	id: string;
	load: () => Promise<KeepDictionaryListResult>;
	toggle: (id: string, enabled: boolean) => Promise<KeepDictionaryToggleResult>;
	addWord: (dictionaryId: string, word: string) => Promise<KeepWordAddResult>;
	updateWord: (dictionaryId: string, id: string, word: string) => Promise<KeepWordUpdateResult>;
	removeWord: (dictionaryId: string, id: string) => Promise<KeepWordDeleteResult>;
};

export function GlobalDictionaryDetail(props: GlobalDictionaryDetailProps) {
	const [dictionary, setDictionary] = useState<KeepDictionaryEntry | null>(null);
	const [loaded, setLoaded] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [newWord, setNewWord] = useState('');
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editingWord, setEditingWord] = useState('');
	const [busy, setBusy] = useState(false);
	const { id, load } = props;

	useEffect(() => {
		let alive = true;

		void load().then(
			(result) => {
				if (alive) {
					const entry = result.dictionaries.find((d) => d.id === id) ?? null;

					setDictionary(entry);
					setLoaded(true);
				}
			},
			() => {
				if (alive) {
					setError('Couldn’t load the dictionary. Try again.');
					setLoaded(true);
				}
			},
		);

		return () => {
			alive = false;
		};
	}, [id, load]);

	if (!loaded) {
		return <p className="gl-popup-section__empty">Loading dictionary…</p>;
	}

	if (dictionary === null) {
		return (
			<section className="gl-popup-section" aria-label="Dictionary detail">
				<p className="gl-popup-section__empty">Dictionary not found.</p>
			</section>
		);
	}

	const dict = dictionary;

	async function handleToggle(enabled: boolean) {
		setBusy(true);
		setError(null);
		try {
			const result = await props.toggle(dict.id, enabled);
			setDictionary(result.dictionary);
		} catch {
			setError('Couldn’t change this dictionary.');
		} finally {
			setBusy(false);
		}
	}

	async function handleAddWord(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (newWord.trim().length === 0) return;

		setBusy(true);
		setError(null);
		try {
			const result = await props.addWord(dict.id, newWord);
			setDictionary(result.dictionary);
			setNewWord('');
		} catch {
			setError('Couldn’t add this word. It may already be in the dictionary.');
		} finally {
			setBusy(false);
		}
	}

	async function handleUpdateWord(event: FormEvent<HTMLFormElement>, id: string) {
		event.preventDefault();
		if (editingWord.trim().length === 0) return;

		setBusy(true);
		setError(null);
		try {
			const result = await props.updateWord(dict.id, id, editingWord);
			setDictionary(result.dictionary);
			setEditingId(null);
			setEditingWord('');
		} catch {
			setError('Couldn’t update this word. It may already be in the dictionary.');
		} finally {
			setBusy(false);
		}
	}

	async function handleRemoveWord(id: string) {
		setBusy(true);
		setError(null);
		try {
			const result = await props.removeWord(dict.id, id);
			setDictionary(result.dictionary);
		} catch {
			setError('Couldn’t remove this word.');
		} finally {
			setBusy(false);
		}
	}

	return (
		<section className="gl-popup-section" aria-label={dict.name}>
			<div className="gl-keep-words__detail-heading">
				<div>
					<h2 className="gl-popup-section__title">{dict.name}</h2>
					<p className="gl-popup-section__text">
						{dict.words.length} {dict.words.length === 1 ? 'word' : 'words'}
					</p>
				</div>
				<Switch
					checked={dict.enabled}
					label={`${dict.name} global dictionary`}
					disabled={busy}
					onChange={(enabled) => void handleToggle(enabled)}
				/>
			</div>

			<form className="gl-keep-words__add" onSubmit={(event) => void handleAddWord(event)}>
				<label className="gl-keep-words__sr-only" htmlFor="gl-keep-word-new">
					New word
				</label>
				<input
					id="gl-keep-word-new"
					value={newWord}
					maxLength={KEEP_WORD_MAX_LENGTH}
					placeholder="Add a word"
					onChange={(event) => setNewWord(event.target.value)}
					disabled={busy}
				/>
				<Button type="submit" variant="secondary" disabled={busy || newWord.trim().length === 0}>
					<Plus size={16} aria-hidden="true" /> Add
				</Button>
			</form>

			{error !== null && (
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{error}
				</p>
			)}

			{dict.words.length === 0 && (
				<p className="gl-popup-section__empty">No words in this dictionary yet.</p>
			)}

			{dict.words.map((entry) => (
				<div className="gl-keep-words__word" key={entry.id}>
					{editingId === entry.id ? (
						<form
							className="gl-keep-words__edit"
							onSubmit={(event) => void handleUpdateWord(event, entry.id)}
						>
							<label className="gl-keep-words__sr-only" htmlFor={`gl-keep-word-edit-${entry.id}`}>
								Edit {entry.word}
							</label>
							<input
								id={`gl-keep-word-edit-${entry.id}`}
								value={editingWord}
								maxLength={KEEP_WORD_MAX_LENGTH}
								onChange={(event) => setEditingWord(event.target.value)}
								disabled={busy}
							/>
							<Button type="submit" disabled={busy || editingWord.trim().length === 0}>
								Save
							</Button>
							<Button
								type="button"
								variant="secondary"
								disabled={busy}
								onClick={() => setEditingId(null)}
							>
								Cancel
							</Button>
						</form>
					) : (
						<>
							<button
								type="button"
								className="gl-keep-words__word-open"
								aria-label={`Edit ${entry.word}`}
								disabled={busy}
								onClick={() => {
									setEditingId(entry.id);
									setEditingWord(entry.word);
								}}
							>
								<span>{entry.word}</span>
								<Pencil size={16} aria-hidden="true" className="gl-keep-words__word-edit-icon" />
							</button>
							<IconButton
								label={`Remove ${entry.word}`}
								tone="danger"
								disabled={busy}
								onClick={() => void handleRemoveWord(entry.id)}
								icon={<Trash2 size={16} aria-hidden="true" />}
							/>
						</>
					)}
				</div>
			))}
		</section>
	);
}
