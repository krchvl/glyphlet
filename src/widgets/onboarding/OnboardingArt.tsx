import type { ReactNode } from 'react';

import type { MessageKey } from '@/shared/i18n/catalogs/en';
import { createUiTranslator } from '@/shared/i18n/translator';
import { SUPPORTED_LOCALES } from '@/shared/i18n/types';
import { cx, ThemePreview } from '@/shared/ui';

// Each step opens with a short loop of what it sets instead of a static glyph.
// The loops are decorative: they are hidden from assistive technology, the copy
// alone carries the meaning, and reduced motion settles them on one frame.
const PRODUCT_NAME = 'Glyphlet';

interface TickerItem {
	key: string;
	content: ReactNode;
}

// Every entry sits in the same spot and takes its turn; the positions come from
// the item order, so the delays live in the stylesheet next to the keyframes.
function TitleTicker({ items }: { items: readonly TickerItem[] }) {
	return (
		<span className="gl-onboarding__ticker gl-onboarding__ticker--title" aria-hidden="true">
			{items.map((item) => (
				<span key={item.key} className="gl-onboarding__ticker-item">
					{item.content}
				</span>
			))}
		</span>
	);
}

function splitAround(text: string, part: string): ReactNode {
	const index = part === '' ? -1 : text.indexOf(part);

	if (index < 0) {
		return text;
	}

	const before = text.slice(0, index);
	const after = text.slice(index + part.length);

	return (
		<>
			{before}
			<span className="gl-onboarding__ticker-brand">{part}</span>
			{after}
		</>
	);
}

// The same heading sentence in every shipped language, with the word the step
// sets — the product name on Welcome, the noun of the step — taking the accent.
function titleCycle(titleKey: MessageKey, accentKey?: MessageKey): TickerItem[] {
	return SUPPORTED_LOCALES.map((locale) => {
		const translator = createUiTranslator(locale);
		const title = translator.t(titleKey);
		const accent = accentKey === undefined ? PRODUCT_NAME : translator.t(accentKey);

		return { key: locale, content: splitAround(title, accent) };
	});
}

// The welcome sentence travels through the shipped languages, the way a setup
// screen greets in every language it is about to offer.
export function WelcomeArt() {
	return <TitleTicker items={titleCycle('onboarding.welcome.title')} />;
}

// The language step asks its own question in every language, so the same loop
// shows the heading the user is about to choose it in.
export function LanguageTitleArt() {
	return (
		<TitleTicker
			items={titleCycle('onboarding.language.title', 'onboarding.language.titleAccent')}
		/>
	);
}

// The miniature the theme cards use, wiping from light to dark and back.
export function ThemeArt() {
	return (
		<span className="gl-onboarding__theme-cycle" aria-hidden="true">
			<span className="gl-onboarding__theme-cycle-layer">
				<ThemePreview variant="light" />
			</span>

			<span className="gl-onboarding__theme-cycle-layer gl-onboarding__theme-cycle-layer--dark">
				<ThemePreview variant="dark" />
			</span>
		</span>
	);
}

// One bar per language the step offers; a bar lights up while its language is
// part of the selection, so the band mirrors the tiles below it and grows as
// more languages join the grid.
export function LanguagesArt({
	languages,
	selected,
}: {
	languages: readonly string[];
	selected: readonly string[];
}) {
	return (
		<span className="gl-onboarding__segments" aria-hidden="true">
			{languages.map((language) => (
				<span
					key={language}
					className={cx(
						'gl-onboarding__segment',
						selected.includes(language) && 'gl-onboarding__segment--active',
					)}
				/>
			))}
		</span>
	);
}

// The check draws itself once and a ring follows it out.
export function DoneArt() {
	return (
		<span className="gl-onboarding__done-mark" aria-hidden="true">
			<svg viewBox="0 0 24 24">
				<path d="M5.5 12.4 10 17 18.5 7.4" />
			</svg>
		</span>
	);
}
