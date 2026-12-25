import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import {
	ArrowRightLeft,
	Check,
	ChevronDown,
	ChevronRight,
	Languages,
	LoaderCircle,
	MousePointerSquareDashed,
	Trash2,
	TriangleAlert,
} from 'lucide-react';
import { Button, IconButton, Switch, cx } from '@/shared/ui';
import {
	buildSourceLanguageOptions,
	buildTargetLanguageOptions,
	getLanguageInfo,
} from '@/shared/languages';
import type { LanguagePair } from '@/shared/languages';
import type { CatalogPairStatus, PageControlPhase } from '@/shared/messaging';
import { LanguagePicker } from '@/widgets/language-picker';
import { LanguageChip } from '@/widgets/language-bar';
import { createBannerPreferencesStore } from '@/shared/page-preferences-store';
import { BANNER_PREFERENCES_STORAGE_KEYS, isLanguageSuppressed } from '@/shared/banner-preferences';
import type { BannerPreferences, SiteBannerSnoozeDuration } from '@/shared/banner-preferences';
import type { usePageControls } from '@/entrypoints/popup/lib/use-page-controls';
import type { ElementRulesController } from '@/entrypoints/popup/lib/use-element-rules';
import { SiteIdentity } from './SiteIdentity';
import './page-controls.css';

type DisplayPhase = Exclude<PageControlPhase, 'partial'>;

const PHASE_LABELS: Record<DisplayPhase, string> = {
	ready: 'Translate this page?',
	preparing: 'Preparing translation…',
	downloading: 'Downloading translation resources…',
	translating: 'Translating page…',
	translated: 'Page translated',
	restoring: 'Restoring original…',
	error: 'Translation failed',
};

const WORKING_PHASES = new Set<PageControlPhase>([
	'preparing',
	'downloading',
	'translating',
	'restoring',
]);

export const PageControls = memo(function PageControls({
	page,
	pairs,
	pairStatuses,
	elementRules,
	onPickerStarted,
}: {
	page: ReturnType<typeof usePageControls>;
	pairs: LanguagePair[];
	pairStatuses?: Record<string, CatalogPairStatus>;
	elementRules?: ElementRulesController;
	// The picker runs on the page, so the popup gives the window back to it.
	onPickerStarted?: () => void;
}) {
	return (
		<PageControlsView
			key={`${page.control?.sessionId}:${page.control?.sourceLanguage}:${page.control?.targetLanguage}`}
			page={page}
			pairs={pairs}
			pairStatuses={pairStatuses}
			elementRules={elementRules}
			onPickerStarted={onPickerStarted}
		/>
	);
});

function PageControlsView({
	page,
	pairs,
	pairStatuses,
	elementRules,
	onPickerStarted,
}: {
	page: ReturnType<typeof usePageControls>;
	pairs: LanguagePair[];
	pairStatuses?: Record<string, CatalogPairStatus>;
	elementRules?: ElementRulesController;
	onPickerStarted?: () => void;
}) {
	const [source, setSource] = useState(page.control?.sourceLanguage ?? '');
	const [target, setTarget] = useState(page.control?.targetLanguage ?? '');
	const [swapCount, setSwapCount] = useState(0);
	const [picker, setPicker] = useState<'source' | 'target' | null>(null);
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [preferences] = useState(() => createBannerPreferencesStore());
	const [now, setNow] = useState(() => Date.now());
	const [savedPreferences, setSavedPreferences] = useState<BannerPreferences | null>(null);
	const launcherRef = useRef<HTMLButtonElement>(null);
	const wasOpen = useRef(false);
	const control = page.control;
	const { supported, reverseSupported } = useMemo(() => {
		const supported = pairs.some(
			(pair) => pair.sourceLanguage === source && pair.targetLanguage === target,
		);
		const reverseSupported = pairs.some(
			(pair) => pair.sourceLanguage === target && pair.targetLanguage === source,
		);

		return { supported, reverseSupported };
	}, [pairs, source, target]);
	const sourceOptions = useMemo(() => buildSourceLanguageOptions(pairs), [pairs]);
	const targetOptions = useMemo(() => buildTargetLanguageOptions(pairs, source), [pairs, source]);
	const snoozeOptions = useMemo(
		() =>
			[
				['allow', 'Allow suggestions'],
				['1d', 'For 1 day'],
				['7d', 'For 7 days'],
				['30d', 'For 30 days'],
				['forever', 'Never for this site'],
				['language', `Never for ${getLanguageInfo(source).name}`],
			] as const,
		[source],
	);
	const closeLanguagePicker = useCallback(() => setPicker(null), []);
	const pickLanguage = useCallback(
		(value: string) => {
			if (picker === 'source') {
				setSource(value);

				if (
					!pairs.some((pair) => pair.sourceLanguage === value && pair.targetLanguage === target)
				) {
					setTarget(buildTargetLanguageOptions(pairs, value)[0]?.value ?? target);
				}
			} else {
				setTarget(value);
			}

			setPicker(null);
		},
		[picker, pairs, target],
	);

	let displayPhase: DisplayPhase | undefined;

	if (control) {
		if (control.phase === 'partial') {
			displayPhase = control.snapshot.hasAppliedContent ? 'translated' : 'ready';
		} else {
			displayPhase = control.phase;
		}
	}

	const working = control !== null && isWorking(control.phase);
	const label = displayPhase ? PHASE_LABELS[displayPhase] : 'Page translation unavailable';

	useEffect(() => {
		if (!page.expanded && wasOpen.current) {
			launcherRef.current?.focus({ preventScroll: true });
		}

		wasOpen.current = page.expanded;
	}, [page.expanded]);

	useEffect(() => {
		let active = true;

		async function refresh() {
			try {
				const saved = await preferences.load();

				if (active) {
					setSavedPreferences(saved);
				}
			} catch {
				if (active) {
					setSaveError('Couldn’t load this preference. Try again.');
				}
			}
		}

		const preferenceKeys = Object.values(BANNER_PREFERENCES_STORAGE_KEYS);
		const onChanged = (changes: Record<string, unknown>) => {
			if (preferenceKeys.some((key) => key in changes)) {
				void refresh();
			}
		};
		void refresh();
		browser.storage.local.onChanged.addListener(onChanged);

		return () => {
			active = false;
			browser.storage.local.onChanged.removeListener(onChanged);
		};
	}, [preferences]);

	const snoozeUntil = control ? savedPreferences?.siteSnoozes[control.origin] : undefined;
	const activeSnooze = typeof snoozeUntil === 'number' && snoozeUntil > now;

	useEffect(() => {
		if (!activeSnooze) {
			return;
		}

		const timer = window.setInterval(() => setNow(Date.now()), 1000);

		return () => window.clearInterval(timer);
	}, [activeSnooze]);

	let suggestionLabel = 'Don’t suggest for this site…';

	if (savedPreferences && isLanguageSuppressed(savedPreferences, source)) {
		suggestionLabel = `Never for ${getLanguageInfo(source).name}`;
	} else if (snoozeUntil === null) {
		suggestionLabel = 'Never for this site';
	} else if (snoozeUntil !== undefined && snoozeUntil > now) {
		suggestionLabel = `Don’t suggest until ${new Date(snoozeUntil).toLocaleString([], {
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
		})}`;
	}

	async function suppress(value: SiteBannerSnoozeDuration | 'language' | 'allow') {
		if (!control || saving) {
			return;
		}

		setSaving(true);
		setSaveError(null);

		try {
			if (value === 'allow') {
				await preferences.clearSuggestionExclusions(control.origin, source);
			} else if (value === 'language') {
				await preferences.saveNeverTranslateLanguage(source);
			} else {
				await preferences.saveSiteSnooze(control.origin, value);
			}

			setSavedPreferences(await preferences.load());
		} catch {
			setSaveError('Couldn’t save this preference. Try again.');
		} finally {
			setSaving(false);
		}
	}

	return (
		<>
			{control && (
				<div
					className={cx('gl-page-controls-slot', page.expanded && 'gl-page-controls-slot--pushed')}
					aria-hidden={page.expanded || undefined}
					inert={page.expanded || undefined}
				>
					<button
						ref={launcherRef}
						type="button"
						className="gl-page-controls__launcher"
						data-phase={displayPhase}
						aria-label={`Page translation: ${label}`}
						onClick={() => {
							setPicker(null);
							page.toggle(true);
						}}
					>
						<span className="gl-page-controls__icon" aria-hidden="true">
							<PageStateIcon phase={displayPhase} />
						</span>
						<SiteIdentity
							key={`${page.tabId}:${control.sessionId}:${control.origin}`}
							tabId={page.tabId}
							origin={control.origin}
							iconOnly
						/>
						<span className="gl-page-controls__summary">{label}</span>
						<span className="gl-page-controls__pair" aria-hidden="true">
							{source.toUpperCase()}
							<span>→</span>
							{target.toUpperCase()}
						</span>
						<ChevronRight size={13} className="gl-page-controls__chevron" aria-hidden="true" />
					</button>
				</div>
			)}

			<section
				id="page-controls-screen"
				className={cx('gl-page-controls', page.expanded && 'gl-page-controls--open')}
				data-phase={displayPhase}
				aria-labelledby="page-controls-title"
				aria-hidden={!page.expanded || undefined}
				inert={!page.expanded || undefined}
				onKeyDown={(event) => {
					if (event.key === 'Escape' && !event.defaultPrevented && picker === null) {
						event.preventDefault();
						event.stopPropagation();
						page.toggle(false);
					}
				}}
			>
				<div className="gl-page-controls__hero">
					<span className="gl-page-controls__icon" aria-hidden="true">
						<PageStateIcon phase={displayPhase} size={22} />
					</span>
					<div className="gl-page-controls__heading">
						<h2 id="page-controls-title" aria-live="polite">
							{label}
						</h2>
						{control && (
							<SiteIdentity
								key={`${page.tabId}:${control.sessionId}:${control.origin}`}
								tabId={page.tabId}
								origin={control.origin}
							/>
						)}
					</div>
				</div>

				{control ? (
					<>
						<div className="gl-page-controls__languages">
							<div className="gl-page-controls__language">
								<span>From</span>
								<LanguageChip
									tone="light"
									label="Page source language"
									value={getLanguageInfo(source).name}
									expanded={picker === 'source'}
									disabled={working || page.busy || control.revoked}
									onClick={() => setPicker('source')}
								/>
							</div>
							<IconButton
								className="gl-page-controls__swap"
								icon={
									<span
										key={swapCount}
										className={cx('gl-swap-icon', swapCount > 0 && 'gl-swap-icon--animate')}
									>
										<ArrowRightLeft size={16} aria-hidden="true" />
									</span>
								}
								label="Swap page languages"
								title="Swap languages"
								disabled={working || page.busy || control.revoked || !reverseSupported}
								onClick={() => {
									setSource(target);
									setTarget(source);
									setSwapCount((count) => count + 1);
								}}
							/>
							<div className="gl-page-controls__language">
								<span>To</span>
								<LanguageChip
									tone="light"
									label="Page target language"
									value={getLanguageInfo(target).name}
									expanded={picker === 'target'}
									disabled={working || page.busy || control.revoked}
									onClick={() => setPicker('target')}
								/>
							</div>
						</div>

						{control.message && (
							<div className="gl-page-controls__status" role="status" aria-busy={working}>
								<p>{control.message}</p>
							</div>
						)}
						{control.snapshot.hasRestorationConflicts && (
							<p>Some parts of the page could not be restored.</p>
						)}
						{!supported && !working && <p>This language pair is not available.</p>}
						<div className="gl-page-controls__actions">
							{working ? (
								<Button
									variant="secondary"
									disabled={page.busy || control.phase === 'restoring'}
									onClick={() => void page.command({ action: 'cancel' })}
								>
									Cancel
								</Button>
							) : (
								<>
									{control.phase !== 'translated' &&
										(!control.snapshot.hasAppliedContent || control.phase === 'error') &&
										!control.revoked && (
											<Button
												disabled={page.busy || !supported}
												onClick={() =>
													void page.command({
														action: 'translate',
														sourceLanguage: source,
														targetLanguage: target,
													})
												}
											>
												{control.phase === 'error' ? 'Try again' : 'Translate page'}
											</Button>
										)}
									{control.snapshot.hasAppliedContent && (
										<Button
											variant="secondary"
											disabled={page.busy}
											onClick={() => void page.command({ action: 'restore' })}
										>
											Restore original
										</Button>
									)}
								</>
							)}
						</div>
						<label className="gl-page-controls__auto">
							<span className="gl-page-controls__auto-text">
								<span className="gl-page-controls__auto-title">
									Translate pages on this site automatically
								</span>
								<span className="gl-page-controls__auto-meta">
									{control.autoTranslate
										? 'New pages in this language start translation on their own.'
										: 'Only when you press Translate page.'}
								</span>
							</span>
							<Switch
								label="Translate pages on this site automatically"
								checked={control.autoTranslate}
								disabled={page.busy || control.revoked}
								onChange={(enabled) =>
									void page.command({
										action: 'setAutoTranslate',
										enabled,
										sourceLanguage: source,
										targetLanguage: target,
									})
								}
							/>
						</label>
						<div className="gl-page-controls__snooze">
							<span>Automatic suggestions</span>
							<Menu as="div" className="gl-page-controls__snooze-menu" key={String(page.expanded)}>
								<MenuButton
									className="gl-page-controls__snooze-trigger"
									aria-label="Don’t suggest translation"
									disabled={saving}
								>
									<span>{suggestionLabel}</span>
									<ChevronDown size={14} aria-hidden="true" />
								</MenuButton>
								<MenuItems transition modal={false} className="gl-page-controls__snooze-options">
									{snoozeOptions.map(([value, label]) => (
										<MenuItem key={value}>
											<button
												type="button"
												className="gl-page-controls__snooze-option"
												onClick={() => void suppress(value)}
											>
												{label}
											</button>
										</MenuItem>
									))}
								</MenuItems>
							</Menu>
						</div>
						{elementRules && control && (
							<ElementRulesBlock
								rules={elementRules}
								disabled={page.busy || control.revoked}
								onPreview={(selector) => {
									if (page.tabId === null) {
										return;
									}

									elementRules.preview(page.tabId, control.sessionId, selector);
								}}
								onSelect={async () => {
									if (page.tabId === null) {
										return;
									}

									const started = await elementRules.startPicker(page.tabId, control.sessionId);

									// The picker lives on the page, so the popup window
									// closes while the user points at an element. The
									// screen state is left untouched: the background
									// reopens the popup after the pick, and it must come
									// back on the screen the pick started from.
									if (started) {
										onPickerStarted?.();
									}
								}}
							/>
						)}
					</>
				) : (
					<p>
						This page cannot be translated. Browser pages and pages without site access are
						unavailable.
					</p>
				)}
				{(saveError || page.error || elementRules?.error) && (
					<p role="alert">{saveError ?? page.error ?? elementRules?.error}</p>
				)}
			</section>

			<LanguagePicker
				open={page.expanded && picker !== null}
				value={picker === 'source' ? source : target}
				options={picker === 'source' ? sourceOptions : targetOptions}
				ariaLabel={
					picker === 'source' ? 'Choose page source language' : 'Choose page target language'
				}
				side={picker ?? undefined}
				oppositeValue={picker === 'source' ? target : source}
				pairStatuses={pairStatuses}
				onClose={closeLanguagePicker}
				onPick={pickLanguage}
			/>
		</>
	);
}

function ElementRulesBlock({
	rules,
	disabled,
	onPreview,
	onSelect,
}: {
	rules: ElementRulesController;
	disabled: boolean;
	onPreview: (selector: string) => void;
	onSelect: () => Promise<void>;
}) {
	// The preview belongs to the row under the pointer, so leaving the block or
	// unmounting it must clear the outline the page is drawing.
	const previewRef = useRef(onPreview);

	useEffect(() => {
		previewRef.current = onPreview;
	}, [onPreview]);

	// Closing the popup window does not unmount React, so the outline the page is
	// drawing is cleared from the event the window fires on its way out.
	useEffect(() => {
		const clear = () => previewRef.current('');

		window.addEventListener('pagehide', clear);

		return () => {
			window.removeEventListener('pagehide', clear);
			clear();
		};
	}, []);

	return (
		<div className="gl-page-controls__rules">
			<div className="gl-page-controls__rules-head">
				<span className="gl-page-controls__auto-text">
					<span className="gl-page-controls__auto-title">Excluded elements</span>
					<span className="gl-page-controls__auto-meta">
						Elements you pick stay in the original language on this site.
					</span>
				</span>
				<Button
					variant="secondary"
					disabled={disabled || rules.busy}
					onClick={() => void onSelect()}
				>
					<MousePointerSquareDashed size={15} aria-hidden="true" />
					Select element
				</Button>
			</div>
			{rules.rules.length === 0 ? (
				<p className="gl-page-controls__rules-empty">
					No excluded elements yet. Use Select element to point at one on the page.
				</p>
			) : (
				<ul className="gl-page-controls__rules-list">
					{rules.rules.map((rule) => (
						<li
							key={rule.id}
							className="gl-page-controls__rule"
							onPointerEnter={() => onPreview(rule.selector)}
							onPointerLeave={() => onPreview('')}
							onFocus={() => onPreview(rule.selector)}
							onBlur={() => onPreview('')}
						>
							<span className="gl-page-controls__rule-text">
								<span className="gl-page-controls__rule-title">{rule.label || 'Element'}</span>
								<span className="gl-page-controls__rule-selector">{rule.selector}</span>
							</span>
							<Switch
								label={`Exclude ${rule.label || rule.selector}`}
								checked={rule.enabled}
								disabled={disabled || rules.busy}
								onChange={(enabled) => void rules.setEnabled(rule.id, enabled)}
							/>
							<IconButton
								tone="danger"
								icon={<Trash2 size={15} aria-hidden="true" />}
								label={`Delete excluded element ${rule.label || rule.selector}`}
								disabled={disabled || rules.busy}
								onClick={() => void rules.remove(rule.id)}
							/>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

function isWorking(phase: PageControlPhase) {
	return WORKING_PHASES.has(phase);
}

function PageStateIcon({ phase, size = 15 }: { phase?: DisplayPhase; size?: number }) {
	if (phase && isWorking(phase)) {
		return <LoaderCircle size={size} className="gl-page-controls__spinner" />;
	}

	if (phase === 'translated') {
		return <Check size={size} />;
	}

	if (phase === 'error') {
		return <TriangleAlert size={size} />;
	}

	return <Languages size={size} />;
}
