import { SUPPORTED_LOCALES } from '@/shared/i18n/types';
import type { Locale } from '@/shared/i18n/types';
import { cx, ThemePreview } from '@/shared/ui';

import { languageDisplayName } from './onboarding-languages';

// Each step opens with a short loop of what it sets instead of a static glyph.
// The loops are decorative: they are hidden from assistive technology, the copy
// alone carries the meaning, and reduced motion settles them on one frame.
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

const LANGUAGE_CYCLE = SUPPORTED_LOCALES.map((locale) => languageDisplayName(locale));

interface TickerProps {
	items: readonly string[];
	tone: 'greeting' | 'names';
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
				<span key={item} className="gl-onboarding__ticker-item">
					{item}
				</span>
			))}
		</span>
	);
}

export function WelcomeArt() {
	return <Ticker items={GREETING_CYCLE} tone="greeting" />;
}

// The names travel through the same list the cards below offer, one at a time.
export function InterfaceLanguageArt() {
	return <Ticker items={LANGUAGE_CYCLE} tone="names" />;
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
