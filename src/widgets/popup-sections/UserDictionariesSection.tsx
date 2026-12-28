import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';

import { useT } from '@/shared/i18n/react';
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
	const t = useT();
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
					setError(t('dictionary.user.loadFailed'));
					setLoaded(true);
				}
			},
		);

		return () => {
			alive = false;
		};
	}, [load, refreshToken, t]);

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
			setCreateError(t('dictionary.create.failed'));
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
			setError(t('dictionary.deleteFailed'));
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
			setError(t('dictionary.toggleFailed'));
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
					{t('dictionary.user.open')}
				</Button>
			</div>
			{error !== null && (
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{error}
				</p>
			)}
			{!loaded && <p className="gl-popup-section__empty">{t('dictionary.user.loading')}</p>}
			{loaded && error === null && dictionaries.length === 0 && (
				<p className="gl-popup-section__empty">{t('dictionary.user.empty')}</p>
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
									{t('dictionary.detail.summary', {
										pair: `${dictionary.sourceLanguage.toUpperCase()} → ${dictionary.targetLanguage.toUpperCase()}`,
										words: t('dictionary.words.count', { count: dictionary.words.length }),
									})}
								</span>
							</div>
						</button>
						<Switch
							checked={dictionary.enabled}
							label={t('dictionary.user.toggle', { name: dictionary.name })}
							disabled={busy}
							onChange={(enabled) => void toggleDictionary(dictionary, enabled)}
						/>
						<IconButton
							label={t('dictionary.delete', { name: dictionary.name })}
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
					<DialogTitle className="gl-popup-dialog__title">
						{t('dictionary.create.title')}
					</DialogTitle>

					<form
						className="gl-popup-dialog__form"
						onSubmit={(event) => void createDictionary(event)}
					>
						<div className="gl-popup-dialog__field">
							<span className="gl-popup-dialog__label">{t('dictionary.create.pair')}</span>
							<div className="gl-keep-words__pair">
								<button
									type="button"
									className="gl-keep-words__pair-trigger"
									disabled={busy}
									onClick={() => setPicker('source')}
								>
									{sourceLabel ?? t('language.source')}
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
									{targetLabel ?? t('language.target')}
								</button>
							</div>
						</div>

						<div className="gl-popup-dialog__field">
							<label className="gl-popup-dialog__label" htmlFor="gl-popup-dialog-name">
								{t('dictionary.create.nameLabel')}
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
								{t('common.cancel')}
							</Button>
							<Button type="submit" disabled={busy || !canCreate}>
								{t('dictionary.create.submit')}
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
						ariaLabel={t('dictionary.create.chooseSource')}
					/>
					<LanguagePicker
						open={picker === 'target'}
						value={targetLanguage}
						options={languageOptions.filter((option) => option.value !== sourceLanguage)}
						onPick={pickTargetLanguage}
						onClose={() => setPicker(null)}
						ariaLabel={t('dictionary.create.chooseTarget')}
					/>
				</div>
			</Dialog>
		</>
	);
}
