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
	capitalizeLanguageName,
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
import { useLocale, useMessage, useT } from '@/shared/i18n/react';
import type { MessageKey } from '@/shared/i18n/catalogs/en';
import { SiteIdentity } from './SiteIdentity';
import './page-controls.css';

type DisplayPhase = Exclude<PageControlPhase, 'partial'>;

const PHASE_LABEL_KEYS = {
	ready: 'page.phase.ready',
	preparing: 'page.phase.preparing',
	downloading: 'page.phase.downloading',
	translating: 'page.phase.translating',
	translated: 'page.phase.translated',
	restoring: 'page.phase.restoring',
	error: 'page.phase.error',
} as const satisfies Record<DisplayPhase, MessageKey>;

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
	const t = useT();
	const locale = useLocale();
	const renderMessage = useMessage();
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
	const sourceOptions = useMemo(() => buildSourceLanguageOptions(pairs, locale), [pairs, locale]);
	const targetOptions = useMemo(
		() => buildTargetLanguageOptions(pairs, source, locale),
		[pairs, source, locale],
	);
	const snoozeOptions = useMemo(
		() =>
			[
				['allow', t('page.snooze.allow')],
				['1d', t('page.snooze.oneDay')],
				['7d', t('page.snooze.sevenDays')],
				['30d', t('page.snooze.thirtyDays')],
				['forever', t('page.snooze.forever')],
				['language', t('page.snooze.language', { language: getLanguageInfo(source, locale).name })],
			] as const,
		[source, t, locale],
	);
	const closeLanguagePicker = useCallback(() => setPicker(null), []);
	const pickLanguage = useCallback(
		(value: string) => {
			if (picker === 'source') {
				setSource(value);

				if (
					!pairs.some((pair) => pair.sourceLanguage === value && pair.targetLanguage === target)
				) {
					setTarget(buildTargetLanguageOptions(pairs, value, locale)[0]?.value ?? target);
				}
			} else {
				setTarget(value);
			}

			setPicker(null);
		},
		[picker, pairs, target, locale],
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
	const label = displayPhase ? t(PHASE_LABEL_KEYS[displayPhase]) : t('page.phase.unavailable');

	// A status that crossed the protocol is a descriptor until it reaches the
	// popup: the content script never decides the wording.
	const controlMessage = renderMessage(control?.message ?? null);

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
					setSaveError(t('page.loadFailed'));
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
	}, [preferences, t]);

	const snoozeUntil = control ? savedPreferences?.siteSnoozes[control.origin] : undefined;
	const activeSnooze = typeof snoozeUntil === 'number' && snoozeUntil > now;

	useEffect(() => {
		if (!activeSnooze) {
			return;
		}

		const timer = window.setInterval(() => setNow(Date.now()), 1000);

		return () => window.clearInterval(timer);
	}, [activeSnooze]);

	let suggestionLabel: string = t('page.snooze.notNow');

	if (savedPreferences && isLanguageSuppressed(savedPreferences, source)) {
		suggestionLabel = t('page.snooze.language', {
			language: getLanguageInfo(source, locale).name,
		});
	} else if (snoozeUntil === null) {
		suggestionLabel = t('page.snooze.forever');
	} else if (snoozeUntil !== undefined && snoozeUntil > now) {
		const date = new Intl.DateTimeFormat(locale, {
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
		}).format(snoozeUntil);

		suggestionLabel = t('page.snooze.until', { date });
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
			setSaveError(t('page.saveFailed'));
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
						aria-label={t('page.translationAria', { state: label })}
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
								<span>{t('page.from')}</span>
								<LanguageChip
									tone="light"
									label={t('page.sourceLanguage')}
									value={capitalizeLanguageName(getLanguageInfo(source, locale).name)}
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
								label={t('page.swapLanguages')}
								title={t('language.swap')}
								disabled={working || page.busy || control.revoked || !reverseSupported}
								onClick={() => {
									setSource(target);
									setTarget(source);
									setSwapCount((count) => count + 1);
								}}
							/>
							<div className="gl-page-controls__language">
								<span>{t('page.to')}</span>
								<LanguageChip
									tone="light"
									label={t('page.targetLanguage')}
									value={capitalizeLanguageName(getLanguageInfo(target, locale).name)}
									expanded={picker === 'target'}
									disabled={working || page.busy || control.revoked}
									onClick={() => setPicker('target')}
								/>
							</div>
						</div>

						{controlMessage !== null && (
							<div className="gl-page-controls__status" role="status" aria-busy={working}>
								<p>{controlMessage}</p>
							</div>
						)}
						{control.snapshot.hasRestorationConflicts && <p>{t('page.restore.partial')}</p>}
						{!supported && !working && <p>{t('page.pairUnavailable')}</p>}
						<div className="gl-page-controls__actions">
							{working ? (
								<Button
									variant="secondary"
									disabled={page.busy || control.phase === 'restoring'}
									onClick={() => void page.command({ action: 'cancel' })}
								>
									{t('common.cancel')}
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
												{control.phase === 'error' ? t('page.tryAgain') : t('page.translate')}
											</Button>
										)}
									{control.snapshot.hasAppliedContent && (
										<Button
											variant="secondary"
											disabled={page.busy}
											onClick={() => void page.command({ action: 'restore' })}
										>
											{t('page.restore')}
										</Button>
									)}
								</>
							)}
						</div>
						<label className="gl-page-controls__auto">
							<span className="gl-page-controls__auto-text">
								<span className="gl-page-controls__auto-title">{t('page.auto.title')}</span>
								<span className="gl-page-controls__auto-meta">
									{control.autoTranslate ? t('page.auto.metaOn') : t('page.auto.metaOff')}
								</span>
							</span>
							<Switch
								label={t('page.auto.title')}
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
							<span>{t('page.snooze.title')}</span>
							<Menu as="div" className="gl-page-controls__snooze-menu" key={String(page.expanded)}>
								<MenuButton
									className="gl-page-controls__snooze-trigger"
									aria-label={t('page.snooze.noneAria')}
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
					<p>{t('page.unsupported')}</p>
				)}
				{(saveError || page.error || elementRules?.error) && (
					<p role="alert">{saveError ?? page.error ?? elementRules?.error}</p>
				)}
			</section>

			<LanguagePicker
				open={page.expanded && picker !== null}
				value={picker === 'source' ? source : target}
				options={picker === 'source' ? sourceOptions : targetOptions}
				ariaLabel={picker === 'source' ? t('page.chooseSource') : t('page.chooseTarget')}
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
	const t = useT();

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
					<span className="gl-page-controls__auto-title">{t('page.excluded.title')}</span>
					<span className="gl-page-controls__auto-meta">{t('page.excluded.hint')}</span>
				</span>
				<Button
					variant="secondary"
					disabled={disabled || rules.busy}
					onClick={() => void onSelect()}
				>
					<MousePointerSquareDashed size={15} aria-hidden="true" />
					{t('page.excluded.select')}
				</Button>
			</div>
			{rules.rules.length === 0 ? (
				<p className="gl-page-controls__rules-empty">{t('page.excluded.emptyHint')}</p>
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
								<span className="gl-page-controls__rule-title">
									{rule.label || t('page.excluded.element')}
								</span>
								<span className="gl-page-controls__rule-selector">{rule.selector}</span>
							</span>
							<Switch
								label={t('page.excluded.exclude', { target: rule.label || rule.selector })}
								checked={rule.enabled}
								disabled={disabled || rules.busy}
								onChange={(enabled) => void rules.setEnabled(rule.id, enabled)}
							/>
							<IconButton
								tone="danger"
								icon={<Trash2 size={15} aria-hidden="true" />}
								label={t('page.excluded.remove', { target: rule.label || rule.selector })}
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
