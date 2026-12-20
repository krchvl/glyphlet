import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';

import { Button, IconButton, Switch, cx } from '@/shared/ui';
import { DICTIONARY_NAME_MAX_LENGTH } from '@/shared/messaging';
import { resolveLanguagePairDefaults } from '@/shared/languages';
import type { LanguageOption } from '@/shared/languages';
import type { DefaultLanguages } from '@/shared/settings';
import type {
	UserDictionaryCreateResult,
	UserDictionaryDeleteResult,
	UserDictionaryEntry,
	UserDictionaryListResult,
	UserDictionaryToggleResult,
} from '@/shared/messaging';

import { LanguagePicker } from '@/widgets/language-picker';
import type { PickerSide } from '@/widgets/language-picker';

import './popup-dialog.css';

export type UserDictionariesSectionProps = {
	languageOptions: LanguageOption[];
	defaults: DefaultLanguages;
	refreshToken?: number;
	load: () => Promise<UserDictionaryListResult>;
	create: (
		name: string,
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<UserDictionaryCreateResult>;
	remove: (id: string) => Promise<UserDictionaryDeleteResult>;
	toggle: (id: string, enabled: boolean) => Promise<UserDictionaryToggleResult>;
	onSelect: (id: string) => void;
};

export function UserDictionariesSection(props: UserDictionariesSectionProps) {
	const { languageOptions, load, refreshToken } = props;
	const [dictionaries, setDictionaries] = useState<UserDictionaryEntry[]>([]);
	const [name, setName] = useState('');
	const [sourceLanguage, setSourceLanguage] = useState('');
	const [targetLanguage, setTargetLanguage] = useState('');
	const [createOpen, setCreateOpen] = useState(false);
	const [picker, setPicker] = useState<PickerSide | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [createError, setCreateError] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);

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
					setError('Couldn’t load your dictionaries. Try again.');
					setLoaded(true);
				}
			},
		);

		return () => {
			alive = false;
		};
	}, [load, refreshToken]);

	const canCreate =
		name.trim().length > 0 &&
		sourceLanguage !== '' &&
		targetLanguage !== '' &&
		sourceLanguage !== targetLanguage;

	function openCreateDialog() {
		setCreateError(null);
		const preset = resolveLanguagePairDefaults(props.defaults, languageOptions);

		setSourceLanguage(preset.sourceLanguage);
		setTargetLanguage(preset.targetLanguage);
		setCreateOpen(true);
	}

	function closeCreateDialog() {
		if (busy) return;

		setPicker(null);
		setCreateOpen(false);
	}

	function handleDialogClose() {
		if (picker !== null) {
			setPicker(null);

			return;
		}

		closeCreateDialog();
	}

	async function createDictionary(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!canCreate) return;

		setBusy(true);
		setCreateError(null);
		try {
			const result = await props.create(name, sourceLanguage, targetLanguage);
			setDictionaries((current) => [...current, result.dictionary]);
			setName('');
			setSourceLanguage('');
			setTargetLanguage('');
			setCreateOpen(false);
		} catch {
			setCreateError('Couldn’t create this dictionary.');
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
		} catch {
			setError('Couldn’t delete this dictionary.');
		} finally {
			setBusy(false);
		}
	}

	async function toggleDictionary(dictionary: UserDictionaryEntry, enabled: boolean) {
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

	function handlePickerKeyDown(event: KeyboardEvent<HTMLDivElement>) {
		if (event.key === 'Escape') {
			setPicker(null);
			event.stopPropagation();
		}
	}

	function pickSourceLanguage(code: string) {
		setSourceLanguage(code);

		if (code === targetLanguage) {
			setTargetLanguage('');
		}

		setPicker(null);
	}

	function pickTargetLanguage(code: string) {
		setTargetLanguage(code);
		setPicker(null);
	}

	const sourceLabel = languageOptions.find((option) => option.value === sourceLanguage)?.label;
	const targetLabel = languageOptions.find((option) => option.value === targetLanguage)?.label;

	return (
		<>
			<div className="gl-keep-words__actions">
				<Button variant="secondary" fullWidth onClick={openCreateDialog}>
					<Plus size={16} aria-hidden="true" />
					Create dictionary
				</Button>
			</div>
			{error !== null && (
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{error}
				</p>
			)}
			{!loaded && <p className="gl-popup-section__empty">Loading your dictionaries…</p>}
			{loaded && error === null && dictionaries.length === 0 && (
				<p className="gl-popup-section__empty">
					Create a dictionary to add your own words and translations.
				</p>
			)}
			{dictionaries.map((dictionary) => (
				<article
					className={cx(
						'gl-keep-words__dictionary',
						!dictionary.enabled && 'gl-popup-section__row--muted',
					)}
					key={dictionary.id}
				>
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
									{dictionary.sourceLanguage.toUpperCase()} →{' '}
									{dictionary.targetLanguage.toUpperCase()} · {dictionary.words.length}{' '}
									{dictionary.words.length === 1 ? 'word' : 'words'}
								</span>
							</div>
						</button>
						<Switch
							checked={dictionary.enabled}
							label={`${dictionary.name} dictionary`}
							disabled={busy}
							onChange={(enabled) => void toggleDictionary(dictionary, enabled)}
						/>
						<IconButton
							label={`Delete ${dictionary.name}`}
							tone="danger"
							disabled={busy}
							onClick={() => void removeDictionary(dictionary.id)}
							icon={<Trash2 size={16} aria-hidden="true" />}
						/>
					</div>
				</article>
			))}

			<Dialog open={createOpen} onClose={handleDialogClose} className="gl-popup-dialog" transition>
				<DialogBackdrop
					className="gl-popup-dialog__backdrop"
					transition
					onClick={closeCreateDialog}
				/>

				<DialogPanel className="gl-popup-dialog__panel" transition>
					<DialogTitle className="gl-popup-dialog__title">Create dictionary</DialogTitle>

					<form
						className="gl-popup-dialog__form"
						onSubmit={(event) => void createDictionary(event)}
					>
						<div className="gl-popup-dialog__field">
							<span className="gl-popup-dialog__label">Language pair</span>
							<div className="gl-keep-words__pair">
								<button
									type="button"
									className="gl-keep-words__pair-trigger"
									disabled={busy}
									onClick={() => setPicker('source')}
								>
									{sourceLabel ?? 'Source language'}
								</button>
								<span className="gl-keep-words__pair-arrow" aria-hidden="true">
									→
								</span>
								<button
									type="button"
									className="gl-keep-words__pair-trigger"
									disabled={busy}
									onClick={() => setPicker('target')}
								>
									{targetLabel ?? 'Target language'}
								</button>
							</div>
						</div>

						<div className="gl-popup-dialog__field">
							<label className="gl-popup-dialog__label" htmlFor="gl-popup-dialog-name">
								Dictionary name
							</label>
							<input
								id="gl-popup-dialog-name"
								className="gl-popup-dialog__input"
								value={name}
								maxLength={DICTIONARY_NAME_MAX_LENGTH}
								disabled={busy}
								onChange={(event) => setName(event.target.value)}
							/>
						</div>

						{createError !== null && (
							<p className="gl-popup-dialog__error" role="alert">
								{createError}
							</p>
						)}

						<div className="gl-popup-dialog__actions">
							<Button variant="secondary" type="button" disabled={busy} onClick={closeCreateDialog}>
								Cancel
							</Button>
							<Button type="submit" disabled={busy || !canCreate}>
								Create
							</Button>
						</div>
					</form>
				</DialogPanel>

				<div
					className="gl-keep-words__pickers gl-keep-words__pickers--overlay"
					onKeyDown={handlePickerKeyDown}
				>
					<LanguagePicker
						open={picker === 'source'}
						value={sourceLanguage}
						options={languageOptions}
						onPick={pickSourceLanguage}
						onClose={() => setPicker(null)}
						ariaLabel="Choose dictionary source language"
					/>
					<LanguagePicker
						open={picker === 'target'}
						value={targetLanguage}
						options={languageOptions.filter((option) => option.value !== sourceLanguage)}
						onPick={pickTargetLanguage}
						onClose={() => setPicker(null)}
						ariaLabel="Choose dictionary target language"
					/>
				</div>
			</Dialog>
		</>
	);
}
