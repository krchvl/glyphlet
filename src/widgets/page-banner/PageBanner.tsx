import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { Check, ChevronDown, ChevronRight, Info, LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';

import type { SiteBannerSnoozeDuration } from '@/shared/banner-preferences';
import type { LanguageOption } from '@/shared/languages';
import type { CatalogPairStatus } from '@/shared/messaging';
import { BrandMark, Button, cx } from '@/shared/ui';
import { LanguagePickerOverlay } from '@/widgets/language-picker';
import type { PickerSide } from '@/widgets/language-picker';

import { ShadowMenuPortal } from './ShadowMenuPortal';

import './page-banner.css';

export type { SiteBannerSnoozeDuration } from '@/shared/banner-preferences';

export type PageBannerPhase =
	| 'ready'
	| 'preparing'
	| 'downloading'
	| 'translating'
	| 'restoring'
	| 'translated'
	| 'partial'
	| 'error';

export type PageBannerStatusTone = 'normal' | 'warning' | 'error';

const MAX_QUICK_LANGUAGES = 5;

export interface PageBannerProps {
	detectedLanguage: string;
	userLanguage: string;
	detectedLanguageOptions: LanguageOption[];
	userLanguageOptions: LanguageOption[];
	recentDetectedLanguages?: string[];
	recentUserLanguages?: string[];
	onDetectedLanguageChange: (value: string) => void;
	onUserLanguageChange: (value: string) => void;
	onTranslate: () => void;
	onClose: () => void;
	onNeverTranslateLanguage: () => void;
	onDontShowForSite: (duration: SiteBannerSnoozeDuration) => void;
	onCancel?: () => void;
	onRestore?: () => void;
	onRetry?: () => void;
	phase?: PageBannerPhase;
	statusMessage?: string | null;
	statusTone?: PageBannerStatusTone;
	hideStatus?: boolean;
	bannerRef?: (node: HTMLElement | null) => void;
	pairSupported?: boolean;
	pairStatuses?: Record<string, CatalogPairStatus>;
	onLanguagePickerOpen?: () => void;
	translateLabel?: string;
	closeLabel?: string;
	regionLabel?: string;
	className?: string;
	overlayTarget?: HTMLElement | null;
}

export function PageBanner({
	detectedLanguage,
	userLanguage,
	detectedLanguageOptions,
	userLanguageOptions,
	recentDetectedLanguages = [],
	recentUserLanguages = [],
	onDetectedLanguageChange,
	onUserLanguageChange,
	onTranslate,
	onClose,
	onNeverTranslateLanguage,
	onDontShowForSite,
	onCancel,
	onRestore,
	onRetry,
	phase = 'ready',
	statusMessage = null,
	statusTone = 'normal',
	hideStatus = false,
	bannerRef,
	pairSupported = true,
	pairStatuses,
	onLanguagePickerOpen,
	translateLabel = 'Translate page',
	closeLabel = 'Close',
	regionLabel = 'Page translation suggestion',
	className,
	overlayTarget = null,
}: PageBannerProps) {
	const closeMenuTriggerRef = useRef<HTMLButtonElement>(null);
	const detectedLanguageLabel = languageLabel(detectedLanguageOptions, detectedLanguage);
	const busy =
		phase === 'preparing' ||
		phase === 'downloading' ||
		phase === 'translating' ||
		phase === 'restoring';
	const selectorsDisabled = busy || phase === 'translated' || phase === 'partial';
	const statusText = describePhase(phase, statusMessage);
	const phaseButtonHidden =
		hideStatus && (phase === 'preparing' || phase === 'downloading' || phase === 'translating');
	const primary = primaryAction({
		phase,
		translateLabel,
		pairSupported,
		onTranslate,
		onRetry,
		onRestore,
	});

	return (
		<section ref={bannerRef} className={cx('gl-page-banner', className)} aria-label={regionLabel}>
			<div className="gl-page-banner__brand">
				<BrandMark size={40} animated={busy} />
			</div>

			<div className="gl-page-banner__body">
				<div className="gl-page-banner__text">
					<p className="gl-page-banner__heading">
						Looks like this page is in{' '}
						<LanguageSelect
							value={detectedLanguage}
							options={withOppositeDisabled(detectedLanguageOptions, userLanguage)}
							recentValues={recentDetectedLanguages}
							onChange={onDetectedLanguageChange}
							ariaLabel="Page language"
							overlayTarget={overlayTarget}
							disabled={selectorsDisabled}
							side="source"
							oppositeValue={userLanguage}
							pairStatuses={pairStatuses}
							onOpenPicker={onLanguagePickerOpen}
						/>
					</p>

					<p className="gl-page-banner__description">
						Translate it to{' '}
						<LanguageSelect
							value={userLanguage}
							options={withOppositeDisabled(userLanguageOptions, detectedLanguage)}
							recentValues={recentUserLanguages}
							onChange={onUserLanguageChange}
							ariaLabel="Translation language"
							overlayTarget={overlayTarget}
							disabled={selectorsDisabled}
							side="target"
							oppositeValue={detectedLanguage}
							pairStatuses={pairStatuses}
							onOpenPicker={onLanguagePickerOpen}
						/>
					</p>

					{statusText !== null && !hideStatus && (
						<p
							className={cx('gl-page-banner__status', `gl-page-banner__status--${statusTone}`)}
							role="status"
							aria-live="polite"
						>
							{statusText}
						</p>
					)}
				</div>

				<div className="gl-page-banner__actions">
					{!phaseButtonHidden && (
						<Button
							type="button"
							variant="primary"
							className="gl-page-banner__action"
							onClick={primary.onClick}
							loading={primary.loading}
							disabled={primary.disabled}
						>
							{primary.label}
						</Button>
					)}

					{onCancel !== undefined && (phase === 'preparing' || phase === 'translating') && (
						<Button
							type="button"
							variant="secondary"
							className="gl-page-banner__cancel-action"
							onClick={onCancel}
						>
							Cancel
						</Button>
					)}

					<div className="gl-page-banner__close-control">
						<Button
							type="button"
							variant="secondary"
							className="gl-page-banner__close-action"
							onClick={onClose}
						>
							{closeLabel}
						</Button>

						<Menu>
							{({ open }) => (
								<>
									<MenuButton
										ref={closeMenuTriggerRef}
										type="button"
										className="gl-page-banner__close-menu-button"
										aria-label="More options"
									>
										<ChevronDown size={16} aria-hidden="true" />
									</MenuButton>

									<ShadowMenuPortal
										open={open}
										target={overlayTarget}
										anchorRef={closeMenuTriggerRef}
										placement="end"
									>
										<MenuItems
											transition
											className="gl-page-banner__menu gl-page-banner__close-menu"
										>
											<MenuItem
												as="button"
												type="button"
												className="gl-page-banner__menu-item gl-page-banner__menu-item--danger"
												onClick={onNeverTranslateLanguage}
											>
												<span className="gl-page-banner__menu-item-label">
													Never translate {detectedLanguageLabel}
												</span>
											</MenuItem>

											<div className="gl-page-banner__menu-divider" role="separator" />

											<div className="gl-page-banner__menu-label">Don&apos;t show for site</div>

											<MenuItem
												as="button"
												type="button"
												className="gl-page-banner__menu-item"
												onClick={() => onDontShowForSite('1h')}
											>
												<span className="gl-page-banner__menu-item-label">For 1 hour</span>
											</MenuItem>

											<MenuItem
												as="button"
												type="button"
												className="gl-page-banner__menu-item"
												onClick={() => onDontShowForSite('1d')}
											>
												<span className="gl-page-banner__menu-item-label">For 1 day</span>
											</MenuItem>

											<MenuItem
												as="button"
												type="button"
												className="gl-page-banner__menu-item"
												onClick={() => onDontShowForSite('7d')}
											>
												<span className="gl-page-banner__menu-item-label">For 7 days</span>
											</MenuItem>

											<MenuItem
												as="button"
												type="button"
												className="gl-page-banner__menu-item"
												onClick={() => onDontShowForSite('30d')}
											>
												<span className="gl-page-banner__menu-item-label">For 30 days</span>
											</MenuItem>

											<MenuItem
												as="button"
												type="button"
												className="gl-page-banner__menu-item gl-page-banner__menu-item--danger"
												onClick={() => onDontShowForSite('forever')}
											>
												<span className="gl-page-banner__menu-item-label">Forever</span>
											</MenuItem>
										</MenuItems>
									</ShadowMenuPortal>
								</>
							)}
						</Menu>
					</div>
				</div>
			</div>
		</section>
	);
}

export interface BannerPillProps {
	message: string;
	kind: 'info' | 'success' | 'progress';
	closing?: boolean;
	progress?: number;
	style?: CSSProperties;
}

const PROGRESS_ANIMATION_MS = 650;

function clampPercentage(value: number | undefined): number {
	return Math.max(0, Math.min(100, value ?? 0));
}

function prefersReducedMotion(): boolean {
	return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function requestAnimation(callback: FrameRequestCallback): number {
	if (typeof window.requestAnimationFrame === 'function') {
		return window.requestAnimationFrame(callback);
	}

	return window.setTimeout(() => callback(performance.now()), 16);
}

function cancelAnimation(frame: number): void {
	if (typeof window.cancelAnimationFrame === 'function') {
		window.cancelAnimationFrame(frame);

		return;
	}

	window.clearTimeout(frame);
}

function useBorderProgress(progress: number | undefined): (node: HTMLSpanElement | null) => void {
	const borderRef = useRef<HTMLSpanElement | null>(null);
	const targetRef = useRef(clampPercentage(progress));
	const displayedRef = useRef(clampPercentage(progress));

	const apply = useCallback((value: number) => {
		const border = borderRef.current;

		if (border === null) {
			return;
		}

		border.style.setProperty('--gl-pill-progress-x', `${value * 0.71}%`);
		border.style.setProperty('--gl-pill-progress-y', `${value * 1.42}%`);
	}, []);

	const setBorderRef = useCallback(
		(node: HTMLSpanElement | null) => {
			borderRef.current = node;

			if (node === null) {
				return;
			}

			displayedRef.current = targetRef.current;
			apply(targetRef.current);
		},
		[apply],
	);

	useEffect(() => {
		const target = clampPercentage(progress);
		targetRef.current = target;

		if (progress === undefined) {
			return;
		}

		if (prefersReducedMotion()) {
			displayedRef.current = target;
			apply(target);

			return;
		}

		const from = displayedRef.current;

		if (Math.abs(target - from) < 0.01) {
			return;
		}

		const startedAt = performance.now();
		let frame = 0;

		const tick = (now: number) => {
			const elapsed = Math.min(1, (now - startedAt) / PROGRESS_ANIMATION_MS);
			const eased = 1 - Math.pow(1 - elapsed, 3);
			const value = from + (target - from) * eased;

			displayedRef.current = value;
			apply(value);

			frame = elapsed < 1 ? requestAnimation(tick) : 0;
		};

		frame = requestAnimation(tick);

		return () => {
			if (frame !== 0) {
				cancelAnimation(frame);
			}
		};
	}, [apply, progress]);

	return setBorderRef;
}

export function BannerPill({ message, kind, closing = false, progress, style }: BannerPillProps) {
	const setBorderRef = useBorderProgress(kind === 'progress' ? progress : undefined);

	return (
		<section
			className={cx(
				'gl-page-banner-pill',
				`gl-page-banner-pill--${kind}`,
				closing && 'gl-page-banner-pill--closing',
			)}
			style={style}
			role="status"
			aria-live="polite"
		>
			{kind === 'progress' && progress !== undefined && progress > 0 && (
				<span
					ref={setBorderRef}
					className="gl-page-banner-pill__border-progress"
					aria-hidden="true"
				/>
			)}

			<span className="gl-page-banner-pill__icon">
				{kind === 'success' && <Check size={16} aria-hidden="true" />}
				{kind === 'info' && <Info size={16} aria-hidden="true" />}
				{kind === 'progress' && (
					<LoaderCircle size={16} aria-hidden="true" className="gl-page-banner-pill__spinner" />
				)}
			</span>

			<span className="gl-page-banner-pill__message">{message}</span>
		</section>
	);
}

interface LanguageSelectProps {
	value: string;
	options: LanguageOption[];
	recentValues?: string[];
	onChange: (value: string) => void;
	ariaLabel: string;
	overlayTarget: HTMLElement | null;
	disabled: boolean;
	side: PickerSide;
	oppositeValue: string;
	pairStatuses?: Record<string, CatalogPairStatus>;
	onOpenPicker?: () => void;
}

function LanguageSelect({
	value,
	options,
	recentValues = [],
	onChange,
	ariaLabel,
	overlayTarget,
	disabled,
	side,
	oppositeValue,
	pairStatuses,
	onOpenPicker,
}: LanguageSelectProps) {
	const [searchOpen, setSearchOpen] = useState(false);
	const menuTriggerRef = useRef<HTMLButtonElement>(null);
	const selectedLabel = languageLabel(options, value);
	const quickOptions = buildQuickOptions(options, value, recentValues);

	return (
		<>
			<Menu>
				{({ open }) => (
					<>
						<MenuButton
							ref={menuTriggerRef}
							type="button"
							disabled={disabled}
							className={({ open: buttonOpen, focus }) =>
								cx(
									'gl-page-banner__language-trigger',
									buttonOpen && 'gl-page-banner__language-trigger--open',
									focus && 'gl-page-banner__language-trigger--focus',
									disabled && 'gl-page-banner__language-trigger--disabled',
								)
							}
							aria-label={`${ariaLabel}: ${selectedLabel}`}
						>
							{selectedLabel}

							<ChevronDown
								className="gl-page-banner__language-chevron"
								size={16}
								aria-hidden="true"
							/>
						</MenuButton>

						<ShadowMenuPortal
							open={open}
							target={overlayTarget}
							anchorRef={menuTriggerRef}
							placement="start"
						>
							<MenuItems
								transition
								className="gl-page-banner__menu gl-page-banner__language-quick-menu"
							>
								{quickOptions.map((option) => (
									<MenuItem
										key={option.value}
										as="button"
										type="button"
										disabled={option.disabled}
										className={cx(
											'gl-page-banner__menu-item',
											option.value === value && 'gl-page-banner__menu-item--current',
										)}
										onClick={() => onChange(option.value)}
									>
										<span className="gl-page-banner__menu-item-label">{option.label}</span>

										{option.value === value && <Check size={14} aria-hidden="true" />}
									</MenuItem>
								))}

								<div className="gl-page-banner__menu-divider" role="separator" />

								<MenuItem
									as="button"
									type="button"
									className="gl-page-banner__menu-item gl-page-banner__menu-item--more"
									onClick={() => {
										onOpenPicker?.();
										setSearchOpen(true);
									}}
								>
									<span className="gl-page-banner__menu-item-label">More languages…</span>

									<ChevronRight size={14} aria-hidden="true" />
								</MenuItem>
							</MenuItems>
						</ShadowMenuPortal>
					</>
				)}
			</Menu>

			<LanguagePickerOverlay
				open={searchOpen}
				value={value}
				options={options}
				onPick={(nextValue) => {
					onChange(nextValue);
					setSearchOpen(false);
				}}
				onClose={() => setSearchOpen(false)}
				ariaLabel={`Choose ${ariaLabel.toLowerCase()}`}
				overlayTarget={overlayTarget}
				restoreFocusRef={menuTriggerRef}
				side={side}
				oppositeValue={oppositeValue}
				pairStatuses={pairStatuses}
			/>
		</>
	);
}

function describePhase(
	phase: Exclude<PageBannerPhase, 'ready'> | PageBannerPhase,
	statusMessage: string | null,
): string | null {
	if (statusMessage !== null) {
		return statusMessage;
	}

	switch (phase) {
		case 'preparing':
		case 'translating':
			return 'Translating…';
		case 'downloading':
			return 'Downloading the translation model…';
		case 'restoring':
			return 'Restoring the original page…';
		case 'translated':
			return 'Page translated.';
		case 'partial':
			return 'Some parts of the page could not be translated.';
		case 'error':
			return 'Translation failed. Try again.';
		default:
			return null;
	}
}

function primaryAction(input: {
	phase: PageBannerPhase;
	translateLabel: string;
	pairSupported: boolean;
	onTranslate: () => void;
	onRetry?: () => void;
	onRestore?: () => void;
}): {
	label: string;
	onClick: (() => void) | undefined;
	loading: boolean;
	disabled: boolean;
} {
	switch (input.phase) {
		case 'preparing':
		case 'translating':
			return {
				label: 'Translating…',
				onClick: undefined,
				loading: true,
				disabled: true,
			};
		case 'downloading':
			return {
				label: 'Downloading…',
				onClick: undefined,
				loading: true,
				disabled: true,
			};
		case 'restoring':
			return {
				label: 'Restoring…',
				onClick: undefined,
				loading: true,
				disabled: true,
			};
		case 'translated':
		case 'partial':
			return {
				label: 'Restore original',
				onClick: input.onRestore,
				loading: false,
				disabled: input.onRestore === undefined,
			};
		case 'error':
			return {
				label: 'Try again',
				onClick: input.onRetry ?? input.onTranslate,
				loading: false,
				disabled: !input.pairSupported,
			};
		default:
			return {
				label: input.translateLabel,
				onClick: input.onTranslate,
				loading: false,
				disabled: !input.pairSupported,
			};
	}
}

function languageLabel(options: readonly LanguageOption[], value: string): string {
	return options.find((option) => option.value === value)?.label ?? value;
}

function buildQuickOptions(
	options: readonly LanguageOption[],
	currentValue: string,
	recentValues: readonly string[],
): LanguageOption[] {
	const values = [currentValue, ...recentValues].filter(
		(candidate, index, all) => all.indexOf(candidate) === index,
	);
	const quickOptions: LanguageOption[] = [];

	for (const value of values) {
		const option = options.find((candidate) => candidate.value === value) ?? {
			value,
			label: value,
		};

		if (option.disabled && option.value !== currentValue) {
			continue;
		}

		quickOptions.push(option);

		if (quickOptions.length === MAX_QUICK_LANGUAGES) {
			break;
		}
	}

	return quickOptions;
}

function withOppositeDisabled(
	options: readonly LanguageOption[],
	oppositeValue: string,
): LanguageOption[] {
	return options.map((option) => ({
		...option,
		disabled: option.disabled || option.value === oppositeValue,
	}));
}
