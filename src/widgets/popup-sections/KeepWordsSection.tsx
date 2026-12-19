import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';

import { Button, IconButton, Switch } from '@/shared/ui';
import { KEEP_DICTIONARY_NAME_MAX_LENGTH } from '@/shared/messaging';
import type {
	KeepDictionaryEntry,
	KeepDictionaryListResult,
	KeepDictionaryCreateResult,
	KeepDictionaryDeleteResult,
	KeepDictionaryToggleResult,
} from '@/shared/messaging';

export type KeepWordsSectionProps = {
	load: () => Promise<KeepDictionaryListResult>;
	create: (name: string) => Promise<KeepDictionaryCreateResult>;
	remove: (id: string) => Promise<KeepDictionaryDeleteResult>;
	toggle: (id: string, enabled: boolean) => Promise<KeepDictionaryToggleResult>;
	onSelect: (id: string) => void;
};

export function KeepWordsSection(props: KeepWordsSectionProps) {
	const { load } = props;
	const [dictionaries, setDictionaries] = useState<KeepDictionaryEntry[]>([]);
	const [name, setName] = useState('');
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
			setDictionaries((current) =>
				current.map((entry) => (entry.id === dictionary.id ? result.dictionary : entry)),
			);
		} catch {
			setError('Couldn’t change this dictionary.');
		} finally {
			setBusy(false);
		}
	}

	return (
		<section className="gl-popup-section gl-keep-words" aria-labelledby="gl-keep-words-title">
			<h2 className="gl-popup-section__title" id="gl-keep-words-title">
				Global dictionaries
			</h2>
			<p className="gl-popup-section__text">
				Words stay as written when they make up a whole segment, for every language pair. A custom
				pair rule can replace them.
			</p>
			<form className="gl-keep-words__create" onSubmit={(event) => void createDictionary(event)}>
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
								props.onSelect(dictionary.id);
							}}
						>
							<div>
								<strong>{dictionary.name}</strong>
								<span>
									{dictionary.words.length} {dictionary.words.length === 1 ? 'word' : 'words'}
								</span>
							</div>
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
		</section>
	);
}
