import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import { useT } from '@/shared/i18n/react';
import { Button, IconButton, Switch, cx } from '@/shared/ui';
import { DICTIONARY_RULE_TEXT_MAX_LENGTH } from '@/shared/messaging';
import type {
	UserDictionaryEntry,
	UserDictionaryListResult,
	UserDictionaryToggleResult,
	UserDictionaryWordAddResult,
	UserDictionaryWordDeleteResult,
	UserDictionaryWordUpdateResult,
} from '@/shared/messaging';

import { WordEditDialog } from './WordEditDialog';

export type UserDictionaryDetailProps = {
	id: string;
	load: () => Promise<UserDictionaryListResult>;
	toggle: (id: string, enabled: boolean) => Promise<UserDictionaryToggleResult>;
	addWord: (
		dictionaryId: string,
		source: string,
		target: string,
	) => Promise<UserDictionaryWordAddResult>;
	updateWord: (
		dictionaryId: string,
		id: string,
		source: string,
		target: string,
	) => Promise<UserDictionaryWordUpdateResult>;
	removeWord: (dictionaryId: string, id: string) => Promise<UserDictionaryWordDeleteResult>;
};

export function UserDictionaryDetail(props: UserDictionaryDetailProps) {
	const t = useT();
	const [dictionary, setDictionary] = useState<UserDictionaryEntry | null>(null);
	const [loaded, setLoaded] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [editorMode, setEditorMode] = useState<'add' | 'edit'>('add');
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editingSource, setEditingSource] = useState('');
	const [editingTarget, setEditingTarget] = useState('');
	const [editError, setEditError] = useState<string | null>(null);
	const [editorOpen, setEditorOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const { id, load } = props;

	useEffect(() => {
		let alive = true;

		void load().then(
			(result) => {
				if (alive) {
					const entry = result.dictionaries.find((candidate) => candidate.id === id) ?? null;

					setDictionary(entry);
					setLoaded(true);
				}
			},
			() => {
				if (alive) {
					setError(t('dictionary.detail.loadFailed'));
					setLoaded(true);
				}
			},
		);

		return () => {
			alive = false;
		};
	}, [id, load, t]);

	if (!loaded) {
		return <p className="gl-popup-section__empty">{t('dictionary.detail.loading')}</p>;
	}

	if (dictionary === null) {
		return (
			<section className="gl-popup-section" aria-label={t('dictionary.detail.aria')}>
				<p className="gl-popup-section__empty">{t('dictionary.detail.notFound')}</p>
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
			setError(t('dictionary.toggleFailed'));
		} finally {
			setBusy(false);
		}
	}

	function openAddEditor() {
		setEditorMode('add');
		setEditError(null);
		setEditingId(null);
		setEditingSource('');
		setEditingTarget('');
		setEditorOpen(true);
	}

	function openEditor(entry: UserDictionaryEntry['words'][number]) {
		setEditorMode('edit');
		setEditError(null);
		setEditingId(entry.id);
		setEditingSource(entry.source);
		setEditingTarget(entry.target);
		setEditorOpen(true);
	}

	function closeEditor() {
		if (busy) return;

		setEditorOpen(false);
	}

	async function handleSaveWord() {
		const source = editingSource.trim();
		const target = editingTarget.trim();

		if (source.length === 0 || target.length === 0) return;

		setBusy(true);
		setEditError(null);
		try {
			if (editingId === null) {
				const result = await props.addWord(dict.id, source, target);
				setDictionary(result.dictionary);
			} else {
				const result = await props.updateWord(dict.id, editingId, source, target);
				setDictionary(result.dictionary);
			}

			setEditorOpen(false);
		} catch {
			setEditError(
				editingId === null
					? t('dictionary.word.addDuplicate')
					: t('dictionary.word.updateDuplicate'),
			);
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
			setError(t('dictionary.word.removeFailed'));
		} finally {
			setBusy(false);
		}
	}

	const pairLabel = `${dict.sourceLanguage.toUpperCase()} → ${dict.targetLanguage.toUpperCase()}`;

	return (
		<section className="gl-popup-section" aria-label={dict.name}>
			<div className="gl-keep-words__detail-heading">
				<div>
					<h2 className="gl-popup-section__title">{dict.name}</h2>
					<p className="gl-popup-section__text">
						{t('dictionary.detail.summary', {
							pair: pairLabel,
							words: t('dictionary.words.count', { count: dict.words.length }),
						})}
					</p>
				</div>
				<Switch
					checked={dict.enabled}
					label={t('dictionary.user.toggle', { name: dict.name })}
					disabled={busy}
					onChange={(enabled) => void handleToggle(enabled)}
				/>
			</div>

			<div className="gl-keep-words__add-actions">
				<Button variant="secondary" fullWidth disabled={busy} onClick={openAddEditor}>
					<Plus size={16} aria-hidden="true" /> {t('dictionary.word.add')}
				</Button>
			</div>

			{error !== null && (
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{error}
				</p>
			)}

			{dict.words.length === 0 && (
				<p className="gl-popup-section__empty">{t('dictionary.word.empty')}</p>
			)}

			{dict.words.map((entry) => (
				<div
					className={cx('gl-keep-words__word', !entry.enabled && 'gl-popup-section__row--muted')}
					key={entry.id}
				>
					<button
						type="button"
						className="gl-keep-words__word-open"
						aria-label={t('dictionary.word.editOne', { word: entry.source })}
						disabled={busy}
						onClick={() => openEditor(entry)}
					>
						<span className="gl-keep-words__word-copy">
							<span>{entry.source}</span>
							<span className="gl-keep-words__word-target">{entry.target}</span>
						</span>
						<Pencil size={16} aria-hidden="true" className="gl-keep-words__word-edit-icon" />
					</button>
					<IconButton
						label={t('dictionary.word.removeOne', { word: entry.source })}
						tone="danger"
						disabled={busy}
						onClick={() => void handleRemoveWord(entry.id)}
						icon={<Trash2 size={16} aria-hidden="true" />}
					/>
				</div>
			))}

			<WordEditDialog
				open={editorOpen}
				title={t(editorMode === 'add' ? 'dictionary.word.add' : 'dictionary.word.edit')}
				fields={[
					{
						id: 'gl-user-word-source',
						label: t('dictionary.word.label'),
						value: editingSource,
						maxLength: DICTIONARY_RULE_TEXT_MAX_LENGTH,
						onChange: setEditingSource,
					},
					{
						id: 'gl-user-word-target',
						label: t('dictionary.word.translationLabel'),
						value: editingTarget,
						maxLength: DICTIONARY_RULE_TEXT_MAX_LENGTH,
						onChange: setEditingTarget,
					},
				]}
				error={editError}
				busy={busy}
				canSubmit={editingSource.trim().length > 0 && editingTarget.trim().length > 0}
				onSubmit={() => void handleSaveWord()}
				onClose={closeEditor}
			/>
		</section>
	);
}
