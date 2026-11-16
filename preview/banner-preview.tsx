import '@fontsource-variable/inter';

import { useState } from 'react';
import React from 'react';
import ReactDOM from 'react-dom/client';

import '@/shared/styles/tokens.css';
import '@/shared/styles/base.css';
import { PageBanner } from '@/widgets/page-banner';
import type { PageBannerPhase, SiteBannerSnoozeDuration } from '@/widgets/page-banner';

import './preview.css';

const PAGE_LANGUAGES = [
	{ value: 'en', label: 'English' },
	{ value: 'pt-BR', label: 'Brazilian Portuguese' },
	{ value: 'ru', label: 'Russian' },
	{ value: 'es', label: 'Spanish' },
	{ value: 'fr', label: 'French' },
];

const USER_LANGUAGES = [
	{ value: 'ru', label: 'Russian' },
	{ value: 'de', label: 'German' },
	{ value: 'es', label: 'Spanish' },
	{ value: 'zh-Hant-HK', label: 'Simplified Chinese (Hong Kong)' },
];

const SNOOZE_LABELS: Record<SiteBannerSnoozeDuration, string> = {
	'1h': '1 hour',
	'1d': '1 day',
	'7d': '7 days',
	'30d': '30 days',
	forever: 'forever',
};

function languageLabel(options: { value: string; label: string }[], value: string): string {
	return options.find((option) => option.value === value)?.label ?? value;
}

export function Preview() {
	const [visible, setVisible] = useState(true);
	const [detectedLanguage, setDetectedLanguage] = useState('en');
	const [userLanguage, setUserLanguage] = useState('ru');
	const [phase, setPhase] = useState<PageBannerPhase>('ready');
	const [status, setStatus] = useState('');

	function resetPreview() {
		setVisible(true);
		setDetectedLanguage('en');
		setUserLanguage('ru');
		setPhase('ready');
		setStatus('');
	}

	function showLongLabel() {
		setVisible(true);
		setDetectedLanguage('pt-BR');
		setUserLanguage('zh-Hant-HK');
		setStatus('');
	}

	const PHASES: PageBannerPhase[] = ['ready', 'translating', 'downloading', 'translated', 'error'];

	const phaseButtons = PHASES.map((value) => (
		<button
			key={value}
			type="button"
			onClick={() => {
				setVisible(true);
				setPhase(value);
			}}
		>
			{value}
		</button>
	));

	return (
		<div className="preview-page">
			<header className="preview-header">
				<div className="preview-header__brand">Aurora Notes</div>

				<nav className="preview-header__nav" aria-label="Preview navigation">
					<a href="#article">Articles</a>
					<a href="#article">Field notes</a>
					<a href="#article">About</a>
				</nav>
			</header>

			<main className="preview-article" id="article">
				<div className="preview-controls" aria-label="Preview controls">
					<button type="button" onClick={resetPreview}>
						Reset banner
					</button>

					<button type="button" onClick={showLongLabel}>
						Long label
					</button>

					<button type="button" onClick={() => setVisible(false)}>
						Hide banner
					</button>

					{phaseButtons}
				</div>

				<p className="preview-kicker">Product notes</p>

				<h1>Building a calmer reading experience</h1>

				<p className="preview-lede">
					A translation should feel like a quiet layer over the page, not a second interface
					competing with it. This preview places the Glyphlet page banner over a mock article so the
					surface, spacing, and controls can be inspected in context.
				</p>

				<p>
					The banner is fixed to the top of the viewport and horizontally centered. Resize the
					window to check the compact grid layout: the brand stays in the first row, while the
					message and actions move to a full-width second row.
				</p>

				<div className="preview-cards">
					<article className="preview-card">
						<h2>Readable surfaces</h2>

						<p>
							Keep the floating card close to the page palette and let the shadow do the separation
							work.
						</p>
					</article>

					<article className="preview-card">
						<h2>Compact controls</h2>

						<p>
							The message and action controls stay on one line on wide screens and wrap without
							overflow on narrow ones.
						</p>
					</article>
				</div>

				<p>
					The banner names the page language in the heading and the user language in the
					description. Click either highlighted language to choose another one, or use the “Long
					label” control to inspect wrapping with longer language names.
				</p>
			</main>

			{visible && (
				<PageBanner
					detectedLanguage={detectedLanguage}
					userLanguage={userLanguage}
					detectedLanguageOptions={PAGE_LANGUAGES}
					userLanguageOptions={USER_LANGUAGES}
					recentDetectedLanguages={['en', 'pt-BR', 'es', 'fr']}
					recentUserLanguages={['ru', 'de', 'es', 'zh-Hant-HK']}
					onDetectedLanguageChange={(value) => {
						setDetectedLanguage(value);
						setStatus('');
					}}
					onUserLanguageChange={(value) => {
						setUserLanguage(value);
						setStatus('');
					}}
					onTranslate={() =>
						setStatus(
							`Translate clicked — the host would start translation into ${languageLabel(
								USER_LANGUAGES,
								userLanguage,
							)}.`,
						)
					}
					onClose={() => setVisible(false)}
					onCancel={() => {
						setPhase('ready');
						setStatus('Translation cancelled.');
					}}
					onRestore={() => {
						setPhase('ready');
						setStatus('Original page restored.');
					}}
					onRetry={() => {
						setPhase('ready');
						setStatus('Retrying translation.');
					}}
					phase={phase}
					statusMessage={phase === 'error' ? 'This page can’t be translated.' : null}
					statusTone={phase === 'error' ? 'error' : 'normal'}
					onNeverTranslateLanguage={() => {
						setStatus(`Never translate ${languageLabel(PAGE_LANGUAGES, detectedLanguage)}.`);
						setVisible(false);
					}}
					onDontShowForSite={(duration) => {
						setStatus(`Banner hidden for this site: ${SNOOZE_LABELS[duration]}.`);
						setVisible(false);
					}}
				/>
			)}

			{status !== '' && <div className="preview-status">{status}</div>}
		</div>
	);
}

ReactDOM.createRoot(document.getElementById('root')!).render(
	<React.StrictMode>
		<Preview />
	</React.StrictMode>,
);
