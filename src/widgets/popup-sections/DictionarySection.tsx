import { Pencil, Power, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Button, IconButton, Switch, cx } from '@/shared/ui';
import {
	buildSourceLanguageOptions,
	buildTargetLanguageOptions,
	getLanguageInfo,
	pairKey,
} from '@/shared/languages';
import { DICTIONARY_RULE_TEXT_MAX_LENGTH, isProtocolError } from '@/shared/messaging';
import { LanguageChip } from '@/widgets/language-bar';
import { LanguagePicker } from '@/widgets/language-picker';
import type { LanguageOption, LanguagePair } from '@/shared/languages';
import type {
	CatalogPairStatus,
	DictionaryBuiltinSetEntry,
	DictionaryRuleDeleteResult,
	DictionaryRuleEntry,
	DictionaryRuleListResult,
	DictionaryRuleSavePayload,
	DictionaryRuleSaveResult,
	DictionarySetToggleResult,
	DictionaryStateResult,
} from '@/shared/messaging';

export interface DictionarySectionProps {
	// The pair the popup translates with is where the list starts; browsing another pair here does
	// not change what the translation screen does.
	currentPair: LanguagePair;
	availablePairs: LanguagePair[];
	pairStatuses?: Record<string, CatalogPairStatus>;
	loadRules?: (sourceLanguage: string, targetLanguage: string) => Promise<DictionaryRuleListResult>;
	saveRule?: (payload: DictionaryRuleSavePayload) => Promise<DictionaryRuleSaveResult>;
	deleteRule?: (
		sourceLanguage: string,
		targetLanguage: string,
		id: string,
	) => Promise<DictionaryRuleDeleteResult>;
	// A shipped dictionary is switched as a whole and its phrases are never written to, so this is
	// the only change it accepts. A phrase the user saves outranks it without any further setting.
	toggleSet?: (setId: string, enabled: boolean) => Promise<DictionarySetToggleResult>;
}

type PickerSide = 'source' | 'target';

type ListPhase = 'loading' | 'ready' | 'failed';

type ListState = {
	phase: ListPhase;
	sets: DictionaryBuiltinSetEntry[];
	entries: DictionaryRuleEntry[];
	diagnostics: string[];
	state: DictionaryStateResult | null;
	message: string | null;
};

// Adding and editing share one form; only an edit carries the id of the row it stands for. The scope
// is the pair the form was opened for, so a half-written entry never shows against another pair.
type EditorDraft = {
	scope: string;
	id: string | null;
	source: string;
	target: string;
};

const EMPTY_LIST: ListState = {
	phase: 'loading',
	sets: [],
	entries: [],
	diagnostics: [],
	state: null,
	message: null,
};

const LOAD_ERROR = 'Couldn’t load these phrases. Try again.';
const SAVE_ERROR = 'Couldn’t save this phrase.';
const REMOVE_ERROR = 'Couldn’t remove this phrase.';
const TOGGLE_ERROR = 'Couldn’t change this dictionary. Try again.';
const EMPTY_FIELDS_ERROR = 'Enter both the phrase and its translation.';

// Only these two failures are the background's own words about the row being changed. A lost
// connection or a refusal with nothing actionable in it keeps the generic line.
const STATED_ERROR_CODES = ['INVALID_PAYLOAD', 'RESOURCE_UNAVAILABLE'];

export function DictionarySection({
	currentPair,
	availablePairs,
	pairStatuses,
	loadRules,
	saveRule,
	deleteRule,
	toggleSet,
}: DictionarySectionProps) {
	const [pair, setPair] = useState<LanguagePair>(currentPair);
	// With no list to read there is nothing to wait for, so the section opens on the empty state
	// rather than on a loading line that no answer would replace.
	const [listing, setListing] = useState<ListState>(() =>
		loadRules === undefined ? { ...EMPTY_LIST, phase: 'ready' } : EMPTY_LIST,
	);
	const [editor, setEditor] = useState<EditorDraft | null>(null);
	const [saving, setSaving] = useState(false);
	const [formError, setFormError] = useState<string | null>(null);
	// One write at a time across the section: a phrase row and a dictionary switch both move the
	// same revision, so a second write could report a version the first one overwrote.
	const [pendingId, setPendingId] = useState<string | null>(null);
	const [rowError, setRowError] = useState<{ scope: string; id: string; text: string } | null>(
		null,
	);
	const [pickerSide, setPickerSide] = useState<PickerSide | null>(null);
	const [lastPickerSide, setLastPickerSide] = useState<PickerSide>('source');
	const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
	const tokenRef = useRef(0);
	const pickerSideRef = useRef<PickerSide | null>(null);
	const sourceChipRef = useRef<HTMLButtonElement>(null);
	const targetChipRef = useRef<HTMLButtonElement>(null);
	const sectionRef = useRef<HTMLElement>(null);

	useEffect(() => {
		pickerSideRef.current = pickerSide;
	}, [pickerSide]);

	// The open pair picker must cover the whole popup, but its DOM home sits inside the section
	// view: that container keeps a translateX transform, which pins fixed descendants to itself,
	// and the section body scrolls and clips. The portal to the popup root places the picker
	// outside both, exactly where the translation screen's picker sits.
	useEffect(() => {
		setPortalTarget(sectionRef.current?.closest('.popup') ?? null);
	}, []);

	const sourceOptions = buildSourceLanguageOptions(availablePairs);
	const targetOptions = buildTargetLanguageOptions(availablePairs, pair.sourceLanguage);
	const canEdit = saveRule !== undefined && deleteRule !== undefined;
	const scope = pairKey(pair.sourceLanguage, pair.targetLanguage);
	const side = pickerSide ?? lastPickerSide;

	// Unlike the translation bar, neither list disables the opposite side's language: the source
	// may take it and changeTarget is derived from the source's own pairs, so the pair can never
	// end up with the same language twice, and disabling would hide the direct route to a
	// reversed pair.
	const pickerOptions = side === 'source' ? sourceOptions : targetOptions;

	// Both belong to the pair they were made for: leaving it drops them without an effect that would
	// have to reset state it does not own.
	const draft = editor !== null && editor.scope === scope ? editor : null;
	const notice = rowError !== null && rowError.scope === scope ? rowError : null;

	// A read of the pair the user left must not overwrite the list of the pair they reached, so
	// every read claims a token and only the newest one is applied. Only the answer is state here,
	// which is what lets the effect that starts a read stay out of the rendering it triggers.
	//
	// A 'replace' read is a move to another pair, where a failure leaves nothing worth keeping on
	// screen; a 'refresh' follows an edit, whose rows stay visible while the new ones arrive.
	const read = useCallback(
		(target: LanguagePair, kind: 'replace' | 'refresh'): Promise<void> => {
			if (loadRules === undefined) {
				return Promise.resolve();
			}

			tokenRef.current += 1;

			const token = tokenRef.current;

			return loadRules(target.sourceLanguage, target.targetLanguage).then(
				(result) => {
					if (token !== tokenRef.current) {
						return;
					}

					setListing({
						phase: 'ready',
						sets: [...result.sets],
						entries: [...result.rules],
						diagnostics: [...result.diagnostics],
						state: result.state,
						message: null,
					});
				},
				() => {
					if (token !== tokenRef.current) {
						return;
					}

					setListing((previous) => ({
						phase: kind === 'refresh' ? previous.phase : 'failed',
						sets: previous.sets,
						entries: previous.entries,
						diagnostics: previous.diagnostics,
						state: previous.state,
						message: LOAD_ERROR,
					}));
				},
			);
		},
		[loadRules],
	);

	function showLoading() {
		setListing((previous) => ({ ...previous, phase: 'loading', message: null }));
	}

	// The list belongs to one direction, so either select re-reads it.
	useEffect(() => {
		void read(pair, 'replace');
	}, [read, pair]);

	function changeSource(next: string) {
		showLoading();

		setPair((previous) => {
			const targets = availablePairs
				.filter((candidate) => candidate.sourceLanguage === next)
				.map((candidate) => candidate.targetLanguage);
			const targetLanguage = targets.includes(previous.targetLanguage)
				? previous.targetLanguage
				: (targets[0] ?? previous.targetLanguage);

			return { sourceLanguage: next, targetLanguage };
		});
	}

	function changeTarget(next: string) {
		showLoading();
		setPair((previous) => ({ ...previous, targetLanguage: next }));
	}

	function togglePicker(chosen: PickerSide) {
		// The picker can also be closed by Headless UI's own outside-click handling before this
		// handler runs, so the latest side is read from a ref instead of the possibly stale state.
		if (pickerSideRef.current === chosen) {
			pickerSideRef.current = null;
			setPickerSide(null);
		} else {
			pickerSideRef.current = chosen;
			setLastPickerSide(chosen);
			setPickerSide(chosen);
		}
	}

	function closePicker() {
		const activeElement = document.activeElement;
		const focusWasInside =
			activeElement instanceof Element && activeElement.closest('.gl-language-picker') != null;

		setPickerSide(null);
		pickerSideRef.current = null;

		if (focusWasInside) {
			const chip = pickerSide === 'source' ? sourceChipRef.current : targetChipRef.current;
			chip?.focus();
		}
	}

	// A failed read leaves the pair on screen, so the retry is a read of the pair as it stands.
	function retry() {
		showLoading();
		void read(pair, 'replace');
	}

	function closeEditor() {
		setEditor(null);
		setFormError(null);
	}

	function openEditor(draft: Omit<EditorDraft, 'scope'>) {
		setRowError(null);
		setFormError(null);
		setEditor({ scope, ...draft });
	}

	async function saveDraft() {
		if (saveRule === undefined || draft === null || saving) {
			return;
		}

		const source = draft.source.trim();
		const target = draft.target.trim();

		if (source === '' || target === '') {
			setFormError(EMPTY_FIELDS_ERROR);

			return;
		}

		setSaving(true);
		setFormError(null);

		const payload: DictionaryRuleSavePayload = {
			sourceLanguage: pair.sourceLanguage,
			targetLanguage: pair.targetLanguage,
			source,
			target,
			...(draft.id !== null ? { id: draft.id } : {}),
		};

		try {
			await saveRule(payload);
			await read(pair, 'refresh');
			closeEditor();
		} catch (error) {
			setFormError(errorText(error, SAVE_ERROR));
		} finally {
			setSaving(false);
		}
	}

	async function toggleEntry(entry: DictionaryRuleEntry) {
		if (saveRule === undefined || pendingId !== null) {
			return;
		}

		setRowError(null);
		setPendingId(entry.id);

		try {
			await saveRule({
				id: entry.id,
				sourceLanguage: entry.sourceLanguage,
				targetLanguage: entry.targetLanguage,
				source: entry.source,
				target: entry.target,
				enabled: !entry.enabled,
			});
			await read(pair, 'refresh');
		} catch (error) {
			setRowError({ scope, id: entry.id, text: errorText(error, SAVE_ERROR) });
		} finally {
			setPendingId(null);
		}
	}

	async function removeEntry(entry: DictionaryRuleEntry) {
		if (deleteRule === undefined || pendingId !== null) {
			return;
		}

		setRowError(null);
		setPendingId(entry.id);

		try {
			await deleteRule(entry.sourceLanguage, entry.targetLanguage, entry.id);
			await read(pair, 'refresh');
		} catch (error) {
			setRowError({ scope, id: entry.id, text: errorText(error, REMOVE_ERROR) });
		} finally {
			setPendingId(null);
		}
	}

	// The switch answers with the dictionaries as the background now sees them, so its position is
	// already correct when the write lands; the re-read is for the phrase rows, whose "replaces a
	// built-in phrase" badge depends on which dictionaries are active.
	async function toggleBuiltinSet(set: DictionaryBuiltinSetEntry) {
		if (toggleSet === undefined || pendingId !== null) {
			return;
		}

		setRowError(null);
		setPendingId(set.id);

		try {
			const result = await toggleSet(set.id, !set.enabled);

			setListing((previous) => ({ ...previous, sets: [...result.sets], state: result.state }));
			await read(pair, 'refresh');
		} catch (error) {
			setRowError({ scope, id: set.id, text: errorText(error, TOGGLE_ERROR) });
		} finally {
			setPendingId(null);
		}
	}

	const canChoosePair = sourceOptions.length > 0 && targetOptions.length > 0;

	return (
		<section ref={sectionRef} className="gl-popup-section" aria-label="Dictionary">
			<h2 className="gl-popup-section__title">Dictionary</h2>

			<p className="gl-popup-section__text">
				Pin the wording a translation should use. Saved phrases apply to pages and to typed text.
			</p>

			<p className="gl-popup-section__label">Language pair</p>

			{canChoosePair ? (
				<>
					<div className="gl-popup-section__pair-row">
						<LanguageChip
							ref={sourceChipRef}
							label="Phrase languages: source"
							value={sideLabel(sourceOptions, pair.sourceLanguage)}
							expanded={pickerSide === 'source'}
							onClick={() => togglePicker('source')}
						/>

						<span className="gl-popup-section__pair-arrow" aria-hidden="true">
							→
						</span>

						<LanguageChip
							ref={targetChipRef}
							label="Phrase languages: target"
							value={sideLabel(targetOptions, pair.targetLanguage)}
							expanded={pickerSide === 'target'}
							onClick={() => togglePicker('target')}
						/>
					</div>

					{portalTarget !== null &&
						createPortal(
							<LanguagePicker
								open={pickerSide !== null}
								value={side === 'source' ? pair.sourceLanguage : pair.targetLanguage}
								options={pickerOptions}
								onPick={(picked) => {
									if (side === 'source') {
										changeSource(picked);
									} else {
										changeTarget(picked);
									}

									closePicker();
								}}
								onClose={closePicker}
								ariaLabel={
									side === 'source'
										? 'Choose phrase source language'
										: 'Choose phrase target language'
								}
								side={side}
								oppositeValue={side === 'source' ? pair.targetLanguage : pair.sourceLanguage}
								pairStatuses={pairStatuses}
							/>,
							portalTarget,
						)}
				</>
			) : (
				<p className="gl-popup-section__empty">{pairLabel(pair)}</p>
			)}

			<div className="gl-popup-section__divider" role="separator" />

			{listing.phase === 'loading' && <p className="gl-popup-section__empty">Loading phrases…</p>}

			{listing.phase === 'failed' && (
				<div className="gl-popup-section__row">
					<span className="gl-popup-section__row-text">
						<span className="gl-popup-section__row-error">{listing.message}</span>
					</span>

					<Button variant="secondary" onClick={retry}>
						Try again
					</Button>
				</div>
			)}

			{listing.phase === 'ready' && listing.sets.length > 0 && (
				<>
					<p className="gl-popup-section__label">Built-in dictionaries</p>

					{listing.sets.map((set) => (
						<BuiltinSetRow
							key={set.id}
							set={set}
							error={notice?.id === set.id ? notice.text : null}
							pending={pendingId === set.id}
							busy={pendingId !== null}
							canToggle={toggleSet !== undefined}
							onToggle={toggleBuiltinSet}
						/>
					))}
				</>
			)}

			{listing.phase === 'ready' && <p className="gl-popup-section__label">My phrases</p>}

			{listing.phase === 'ready' && listing.entries.length === 0 && (
				<p className="gl-popup-section__empty">
					No saved phrases for {pairLabel(pair)} yet. A saved phrase is used before a built-in
					dictionary.
				</p>
			)}

			{listing.phase === 'ready' &&
				listing.entries.map((entry) => (
					<RuleRow
						key={entry.id}
						entry={entry}
						error={notice?.id === entry.id ? notice.text : null}
						pending={pendingId === entry.id}
						busy={pendingId !== null}
						canEdit={canEdit}
						onToggle={toggleEntry}
						onRemove={removeEntry}
						onEdit={(values) => openEditor({ id: entry.id, ...values })}
					/>
				))}

			{listing.phase === 'ready' && listing.message !== null && (
				<p className="gl-popup-section__row-error gl-popup-section__note">{listing.message}</p>
			)}

			{listing.phase === 'ready' && listing.diagnostics.length > 0 && (
				<p className="gl-popup-section__text">
					A built-in dictionary could not be read, so its phrases are not applied.
				</p>
			)}

			{listing.entries.length > 0 && listing.state !== null && !listing.state.canMapPartial && (
				<p className="gl-popup-section__text">
					A saved phrase replaces a sentence that matches it completely. Inside a longer sentence
					the wording stays as the translation gives it.
				</p>
			)}

			{canEdit &&
				(draft === null ? (
					listing.phase === 'ready' && (
						<div className="gl-popup-section__add">
							<Button
								variant="secondary"
								fullWidth
								onClick={() => openEditor({ id: null, source: '', target: '' })}
							>
								Add phrase
							</Button>
						</div>
					)
				) : (
					<div className="gl-popup-section__editor">
						<label className="gl-popup-section__field">
							<span className="gl-popup-section__field-label">Term</span>

							<input
								className="gl-popup-section__field-input"
								value={draft.source}
								maxLength={DICTIONARY_RULE_TEXT_MAX_LENGTH}
								autoComplete="off"
								onChange={(event) => setEditor({ ...draft, source: event.target.value })}
							/>
						</label>

						<label className="gl-popup-section__field">
							<span className="gl-popup-section__field-label">Use this translation</span>

							<input
								className="gl-popup-section__field-input"
								value={draft.target}
								maxLength={DICTIONARY_RULE_TEXT_MAX_LENGTH}
								autoComplete="off"
								onChange={(event) => setEditor({ ...draft, target: event.target.value })}
							/>
						</label>

						{formError !== null && <p className="gl-popup-section__row-error">{formError}</p>}

						<div className="gl-popup-section__editor-actions">
							<Button variant="primary" loading={saving} onClick={saveDraft}>
								{saving ? 'Saving…' : 'Save'}
							</Button>

							<Button variant="secondary" disabled={saving} onClick={closeEditor}>
								Cancel
							</Button>
						</div>
					</div>
				))}
		</section>
	);
}

function pairLabel(pair: LanguagePair): string {
	return `${getLanguageInfo(pair.sourceLanguage).name} → ${getLanguageInfo(pair.targetLanguage).name}`;
}

// The pair the translation screen uses can carry a side the catalog pairs do not list, such as the
// auto-detected source; the chip then shows what that side is instead of an empty value.
function sideLabel(options: LanguageOption[], value: string): string {
	return options.find((option) => option.value === value)?.label ?? getLanguageInfo(value).name;
}

function errorText(error: unknown, fallback: string): string {
	if (!isProtocolError(error) || !STATED_ERROR_CODES.includes(error.code)) {
		return fallback;
	}

	return error.message === '' ? fallback : error.message;
}

function phraseCount(count: number): string {
	return `${count} ${count === 1 ? 'phrase' : 'phrases'}`;
}

function setDirection(set: DictionaryBuiltinSetEntry): string {
	return `${set.sourceLanguage.toUpperCase()} → ${set.targetLanguage.toUpperCase()}`;
}

// One row per shipped dictionary: the dictionary is what a user owns a decision about, so its
// phrases stay inside it and only their number is shown.
function BuiltinSetRow({
	set,
	error,
	pending,
	busy,
	canToggle,
	onToggle,
}: {
	set: DictionaryBuiltinSetEntry;
	error: string | null;
	pending: boolean;
	busy: boolean;
	canToggle: boolean;
	onToggle: (set: DictionaryBuiltinSetEntry) => void;
}) {
	return (
		<div className={cx('gl-popup-section__row', !set.enabled && 'gl-popup-section__row--muted')}>
			<span className="gl-popup-section__row-text">
				<span className="gl-popup-section__row-title">{set.name}</span>

				<span className="gl-popup-section__row-meta">
					{setDirection(set)} · {phraseCount(set.entryCount)}
				</span>

				{error !== null && <span className="gl-popup-section__row-error">{error}</span>}
			</span>

			<Switch
				checked={set.enabled}
				label={`${set.name} built-in dictionary`}
				disabled={!canToggle}
				busy={pending || busy}
				onChange={() => onToggle(set)}
			/>
		</div>
	);
}

type EditorValues = { source: string; target: string };

function RuleRow({
	entry,
	error,
	pending,
	busy,
	canEdit,
	onToggle,
	onRemove,
	onEdit,
}: {
	entry: DictionaryRuleEntry;
	error: string | null;
	pending: boolean;
	busy: boolean;
	canEdit: boolean;
	onToggle: (entry: DictionaryRuleEntry) => void;
	onRemove: (entry: DictionaryRuleEntry) => void;
	onEdit: (values: EditorValues) => void;
}) {
	const [confirming, setConfirming] = useState(false);
	const values: EditorValues = { source: entry.source, target: entry.target };

	return (
		<div
			className={cx(
				'gl-popup-section__row',
				'gl-popup-section__row--phrase',
				!entry.enabled && 'gl-popup-section__row--muted',
			)}
		>
			<span className="gl-popup-section__row-text">
				<span className="gl-popup-section__row-title">{entry.source}</span>

				<span className="gl-popup-section__row-meta">{entry.target}</span>

				{entry.overridesBuiltin && (
					<span className="gl-popup-section__row-meta">Replaces a built-in phrase</span>
				)}

				{!entry.enabled && <span className="gl-popup-section__row-meta">Turned off</span>}

				{error !== null && <span className="gl-popup-section__row-error">{error}</span>}
			</span>

			{canEdit &&
				(confirming ? (
					<>
						<Button
							variant="secondary"
							loading={pending}
							onClick={() => {
								setConfirming(false);
								onRemove(entry);
							}}
						>
							{pending ? 'Removing…' : 'Confirm remove'}
						</Button>

						<IconButton
							tone="light"
							icon={<X size={16} />}
							label="Cancel"
							disabled={pending}
							onClick={() => setConfirming(false)}
						/>
					</>
				) : (
					<>
						<IconButton
							tone="light"
							icon={<Power size={16} />}
							label={entry.enabled ? 'Turn off phrase' : 'Turn on phrase'}
							disabled={busy}
							onClick={() => onToggle(entry)}
						/>

						<IconButton
							tone="light"
							icon={<Pencil size={16} />}
							label="Edit phrase"
							disabled={busy}
							onClick={() => onEdit(values)}
						/>

						<IconButton
							tone="danger"
							icon={<Trash2 size={16} />}
							label={entry.overridesBuiltin ? 'Restore built-in phrase' : 'Remove phrase'}
							disabled={busy}
							onClick={() => setConfirming(true)}
						/>
					</>
				))}
		</div>
	);
}
