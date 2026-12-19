import { ArrowLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';

import { Button, IconButton, Switch } from '@/shared/ui';
import { KEEP_DICTIONARY_NAME_MAX_LENGTH, KEEP_WORD_MAX_LENGTH } from '@/shared/messaging';
import type {
	KeepDictionaryEntry,
	KeepDictionaryListResult,
	KeepDictionaryCreateResult,
	KeepDictionaryDeleteResult,
	KeepDictionaryToggleResult,
	KeepWordAddResult,
	KeepWordDeleteResult,
	KeepWordUpdateResult,
} from '@/shared/messaging';

export type KeepWordsSectionProps = {
	load: () => Promise<KeepDictionaryListResult>;
	create: (name: string) => Promise<KeepDictionaryCreateResult>;
	remove: (id: string) => Promise<KeepDictionaryDeleteResult>;
	toggle: (id: string, enabled: boolean) => Promise<KeepDictionaryToggleResult>;
	addWord: (dictionaryId: string, word: string) => Promise<KeepWordAddResult>;
	updateWord: (dictionaryId: string, id: string, word: string) => Promise<KeepWordUpdateResult>;
	removeWord: (dictionaryId: string, id: string) => Promise<KeepWordDeleteResult>;
};

export function KeepWordsSection(props: KeepWordsSectionProps) {
	const { load } = props;
	const [dictionaries, setDictionaries] = useState<KeepDictionaryEntry[]>([]);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [name, setName] = useState('');
	const [newWord, setNewWord] = useState('');
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editingWord, setEditingWord] = useState('');
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

	useEffect(() => {
		let alive = true;

		void load().then(
			(result) => {
				if (alive) {
					setDictionaries(result.dictionaries);
					setLoaded(true);
				}
			},
			() => {
				if (alive) {
					setError('Couldn’t load global dictionaries. Try again.');
					setLoaded(true);
				}
			},
		);

		return () => {
			alive = false;
		};
	}, [load]);

	const selected = dictionaries.find((dictionary) => dictionary.id === selectedId) ?? null;

	function updateDictionary(dictionary: KeepDictionaryEntry) {
		setDictionaries((current) =>
			current.map((entry) => (entry.id === dictionary.id ? dictionary : entry)),
		);
	}

	async function createDictionary(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (name.trim().length === 0) return;

		setBusy(true);
		setError(null);
		try {
			const result = await props.create(name);
			setDictionaries((current) => [...current, result.dictionary]);
			setName('');
		} catch {
			setError('Couldn’t create this dictionary.');
		} finally {
			setBusy(false);
		}
	}

	async function removeDictionary(id: string) {
		setBusy(true);
		setError(null);
		try {
			await props.remove(id);
			setDictionaries((current) => current.filter((entry) => entry.id !== id));
			setSelectedId(null);
			setConfirmDeleteId(null);
		} catch {
			setError('Couldn’t delete this dictionary.');
		} finally {
			setBusy(false);
		}
	}

	async function toggleDictionary(dictionary: KeepDictionaryEntry, enabled: boolean) {
		setBusy(true);
		setError(null);
		try {
			const result = await props.toggle(dictionary.id, enabled);
			updateDictionary(result.dictionary);
		} catch {
			setError('Couldn’t change this dictionary.');
		} finally {
			setBusy(false);
		}
	}

	async function addWord(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (selected === null || newWord.trim().length === 0) return;

		setBusy(true);
		setError(null);
		try {
			const result = await props.addWord(selected.id, newWord);
			updateDictionary(result.dictionary);
			setNewWord('');
		} catch {
			setError('Couldn’t add this word. It may already be in the dictionary.');
		} finally {
			setBusy(false);
		}
	}

	async function updateWord(event: FormEvent<HTMLFormElement>, id: string) {
		event.preventDefault();
		if (selected === null || editingWord.trim().length === 0) return;

		setBusy(true);
		setError(null);
		try {
			const result = await props.updateWord(selected.id, id, editingWord);
			updateDictionary(result.dictionary);
			setEditingId(null);
			setEditingWord('');
		} catch {
			setError('Couldn’t update this word. It may already be in the dictionary.');
		} finally {
			setBusy(false);
		}
	}

	async function removeWord(id: string) {
		if (selected === null) return;

		setBusy(true);
		setError(null);
		try {
			const result = await props.removeWord(selected.id, id);
			updateDictionary(result.dictionary);
		} catch {
			setError('Couldn’t remove this word.');
		} finally {
			setBusy(false);
		}
	}

	return (
		<section className="gl-popup-section gl-keep-words" aria-labelledby="gl-keep-words-title">
			{selected === null ? (
				<>
					<h2 className="gl-popup-section__title" id="gl-keep-words-title">
						Global dictionaries
					</h2>
					<p className="gl-popup-section__text">
						Words stay as written when they make up a whole segment, for every language pair. A
						custom pair rule can replace them.
					</p>
					<form
						className="gl-keep-words__create"
						onSubmit={(event) => void createDictionary(event)}
					>
						<label className="gl-keep-words__sr-only" htmlFor="gl-keep-dictionary-name">
							Dictionary name
						</label>
						<input
							id="gl-keep-dictionary-name"
							value={name}
							maxLength={KEEP_DICTIONARY_NAME_MAX_LENGTH}
							placeholder="Dictionary name"
							onChange={(event) => setName(event.target.value)}
							disabled={busy}
						/>
						<Button
							type="submit"
							aria-label="Create dictionary"
							disabled={busy || name.trim().length === 0}
						>
							<Plus size={16} aria-hidden="true" />
						</Button>
					</form>
					{error !== null && (
						<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
							{error}
						</p>
					)}
					{!loaded && <p className="gl-popup-section__empty">Loading global dictionaries…</p>}
					{loaded && error === null && dictionaries.length === 0 && (
						<p className="gl-popup-section__empty">
							Create a dictionary to add words that should stay unchanged.
						</p>
					)}
					{dictionaries.map((dictionary) => (
						<article className="gl-keep-words__dictionary" key={dictionary.id}>
							<div className="gl-keep-words__heading">
								<button
									className="gl-keep-words__open"
									type="button"
									onClick={() => {
										setSelectedId(dictionary.id);
										setNewWord('');
										setEditingId(null);
										setEditingWord('');
										setError(null);
									}}
								>
									<div>
										<strong>{dictionary.name}</strong>
										<span>
											{dictionary.words.length} {dictionary.words.length === 1 ? 'word' : 'words'}
										</span>
									</div>
									<ChevronRight size={16} aria-hidden="true" />
								</button>
								<Switch
									checked={dictionary.enabled}
									label={`${dictionary.name} global dictionary`}
									disabled={busy}
									onChange={(enabled) => void toggleDictionary(dictionary, enabled)}
								/>
								{confirmDeleteId === dictionary.id ? (
									<div
										className="gl-keep-words__confirm"
										role="group"
										aria-label={`Delete ${dictionary.name}`}
									>
										<Button
											variant="secondary"
											disabled={busy}
											onClick={() => setConfirmDeleteId(null)}
										>
											Cancel
										</Button>
										<Button
											variant="danger"
											disabled={busy}
											onClick={() => void removeDictionary(dictionary.id)}
										>
											Delete
										</Button>
									</div>
								) : (
									<IconButton
										label={`Delete ${dictionary.name}`}
										tone="danger"
										disabled={busy}
										onClick={() => setConfirmDeleteId(dictionary.id)}
										icon={<Trash2 size={16} aria-hidden="true" />}
									/>
								)}
							</div>
						</article>
					))}
				</>
			) : (
				<>
					<div className="gl-keep-words__detail-heading">
						<IconButton
							label="Back to dictionaries"
							tone="light"
							disabled={busy}
							onClick={() => {
								setSelectedId(null);
								setNewWord('');
								setEditingId(null);
								setEditingWord('');
								setError(null);
							}}
							icon={<ArrowLeft size={18} aria-hidden="true" />}
						/>
						<div>
							<h2 className="gl-popup-section__title" id="gl-keep-words-title">
								{selected.name}
							</h2>
							<p className="gl-popup-section__text">
								{selected.words.length} {selected.words.length === 1 ? 'word' : 'words'}
							</p>
						</div>
						<Switch
							checked={selected.enabled}
							label={`${selected.name} global dictionary`}
							disabled={busy}
							onChange={(enabled) => void toggleDictionary(selected, enabled)}
						/>
					</div>
					<form className="gl-keep-words__add" onSubmit={(event) => void addWord(event)}>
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
						<Button
							type="submit"
							variant="secondary"
							disabled={busy || newWord.trim().length === 0}
						>
							<Plus size={16} aria-hidden="true" /> Add
						</Button>
					</form>
					{error !== null && (
						<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
							{error}
						</p>
					)}
					{selected.words.length === 0 && (
						<p className="gl-popup-section__empty">No words in this dictionary yet.</p>
					)}
					{selected.words.map((entry) => (
						<div className="gl-keep-words__word" key={entry.id}>
							{editingId === entry.id ? (
								<form
									className="gl-keep-words__edit"
									onSubmit={(event) => void updateWord(event, entry.id)}
								>
									<label
										className="gl-keep-words__sr-only"
										htmlFor={`gl-keep-word-edit-${entry.id}`}
									>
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
									<span>{entry.word}</span>
									<IconButton
										label={`Edit ${entry.word}`}
										tone="light"
										disabled={busy}
										onClick={() => {
											setEditingId(entry.id);
											setEditingWord(entry.word);
										}}
										icon={<Pencil size={16} aria-hidden="true" />}
									/>
									<IconButton
										label={`Remove ${entry.word}`}
										tone="danger"
										disabled={busy}
										onClick={() => void removeWord(entry.id)}
										icon={<Trash2 size={16} aria-hidden="true" />}
									/>
								</>
							)}
						</div>
					))}
				</>
			)}
		</section>
	);
}
