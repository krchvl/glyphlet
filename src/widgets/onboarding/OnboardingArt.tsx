import type { ReactNode } from 'react';

import { createUiTranslator } from '@/shared/i18n/translator';
import { SUPPORTED_LOCALES } from '@/shared/i18n/types';
import type { Locale } from '@/shared/i18n/types';
import { cx, ThemePreview } from '@/shared/ui';

// Each step opens with a short loop of what it sets instead of a static glyph.
// The loops are decorative: they are hidden from assistive technology, the copy
// alone carries the meaning, and reduced motion settles them on one frame.
const PRODUCT_NAME = 'Glyphlet';

const GREETINGS: Record<Locale, string> = {
	en: 'Hello',
	ru: 'Привет',
	de: 'Hallo',
	es: 'Hola',
	fr: 'Bonjour',
	it: 'Ciao',
	'zh-CN': '你好',
};

const GREETING_CYCLE = SUPPORTED_LOCALES.map((locale) => GREETINGS[locale]);

const WELCOME_CYCLE = SUPPORTED_LOCALES.map((locale) => ({
	key: locale,
	title: createUiTranslator(locale).t('onboarding.welcome.title'),
}));

interface TickerItem {
	key: string;
	content: ReactNode;
}

interface TickerProps {
	items: readonly TickerItem[];
	tone: 'welcome' | 'greeting';
}

// Every entry sits in the same spot and takes its turn; the positions come from
// the item order, so the delays live in the stylesheet next to the keyframes.
function Ticker({ items, tone }: TickerProps) {
	return (
		<span
			className={cx('gl-onboarding__ticker', `gl-onboarding__ticker--${tone}`)}
			aria-hidden="true"
		>
			{items.map((item) => (
				<span key={item.key} className="gl-onboarding__ticker-item">
					{item.content}
				</span>
			))}
		</span>
	);
}

// The product name is the same in every catalog, so the welcome title splits
// around it and the brand part takes the accent while the rest keeps the text
// color of the step.
function splitProductName(title: string): ReactNode {
	return splitAround(title, PRODUCT_NAME, 'gl-onboarding__ticker-brand');
}

function splitAround(text: string, part: string, className: string): ReactNode {
	const index = text.indexOf(part);

	if (index < 0) {
		return text;
	}

	const before = text.slice(0, index);
	const after = text.slice(index + part.length);

	return (
		<>
			{before}
			<span className={className}>{part}</span>
			{after}
		</>
	);
}

// The welcome sentence travels through the shipped languages, the way a setup
// screen greets in every language it is about to offer.
export function WelcomeArt() {
	return (
		<Ticker
			tone="welcome"
			items={WELCOME_CYCLE.map(({ key, title }) => ({
				key,
				content: splitProductName(title),
			}))}
		/>
	);
}

// The greeting travels through the same list, one at a time, the way a setup
// screen says hello before asking which language to speak.
export function InterfaceLanguageArt() {
	return (
		<Ticker
			tone="greeting"
			items={GREETING_CYCLE.map((greeting) => ({ key: greeting, content: greeting }))}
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

// One segment per starter language, filling in turn and clearing again.
export function LanguagesArt() {
	return (
		<span className="gl-onboarding__segments" aria-hidden="true">
			{SUPPORTED_LOCALES.map((locale) => (
				<span key={locale} className="gl-onboarding__segment" />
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
