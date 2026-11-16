import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { useRef, useState } from 'react';

import type { LanguageOption } from '@/shared/languages';
import { BrandMark, Button, cx } from '@/shared/ui';

import { LanguagePickerOverlay } from '@/widgets/language-picker';
import { ShadowMenuPortal } from './ShadowMenuPortal';

import './page-banner.css';

export type SiteBannerSnoozeDuration = '1h' | '1d' | '7d' | '30d' | 'forever';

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
	translateLabel = 'Translate page',
	closeLabel = 'Close',
	regionLabel = 'Page translation suggestion',
	className,
	overlayTarget = null,
}: PageBannerProps) {
	const closeMenuTriggerRef = useRef<HTMLButtonElement>(null);
	const detectedLanguageLabel = languageLabel(detectedLanguageOptions, detectedLanguage);

	return (
		<section className={cx('gl-page-banner', className)} aria-label={regionLabel}>
			<div className="gl-page-banner__brand">
				<BrandMark size={40} />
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
						/>
						.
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
						/>
						?
					</p>
				</div>

				<div className="gl-page-banner__actions">
					<Button
						type="button"
						variant="primary"
						className="gl-page-banner__action"
						onClick={onTranslate}
					>
						{translateLabel}
					</Button>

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

interface LanguageSelectProps {
	value: string;
	options: LanguageOption[];
	recentValues?: string[];
	onChange: (value: string) => void;
	ariaLabel: string;
	overlayTarget: HTMLElement | null;
}

function LanguageSelect({
	value,
	options,
	recentValues = [],
	onChange,
	ariaLabel,
	overlayTarget,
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
							className={({ open: buttonOpen, focus }) =>
								cx(
									'gl-page-banner__language-trigger',
									buttonOpen && 'gl-page-banner__language-trigger--open',
									focus && 'gl-page-banner__language-trigger--focus',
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
									onClick={() => setSearchOpen(true)}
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
			/>
		</>
	);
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
