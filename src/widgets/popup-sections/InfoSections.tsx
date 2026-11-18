import { ExternalLink } from 'lucide-react';

const PROJECT_PAGE_URL = 'https://github.com/krchvl/glyphlet';
const ISSUE_TRACKER_URL = 'https://github.com/krchvl/glyphlet/issues';

export function DictionarySection() {
	return (
		<section className="gl-popup-section" aria-label="Dictionary">
			<h2 className="gl-popup-section__title">Dictionary</h2>

			<p className="gl-popup-section__text">
				Dictionaries will let you pin preferred translations for specific terms, names, and phrases.
			</p>

			<p className="gl-popup-section__empty">No dictionaries yet.</p>

			{/* TODO: Add dictionary management once the translation pipeline supports user dictionaries (docs/dictionaries.md). */}
		</section>
	);
}

export function AdvancedSection() {
	return (
		<section className="gl-popup-section" aria-label="Advanced">
			<h2 className="gl-popup-section__title">Advanced</h2>

			<p className="gl-popup-section__empty">More options will appear here.</p>
		</section>
	);
}

export function AboutSection({ version }: { version: string }) {
	return (
		<section className="gl-popup-section" aria-label="About Glyphlet">
			<h2 className="gl-popup-section__title">About Glyphlet</h2>

			<p className="gl-popup-section__text">
				Fast, private translation for web pages — running locally in your browser.
			</p>

			<div className="gl-popup-section__row">
				<span className="gl-popup-section__row-text">
					<span className="gl-popup-section__row-title">Version</span>
				</span>

				<span className="gl-popup-section__row-meta">{version}</span>
			</div>

			<a
				className="gl-popup-section__link"
				href={PROJECT_PAGE_URL}
				target="_blank"
				rel="noopener noreferrer"
			>
				Project page
				<ExternalLink size={14} aria-hidden="true" />
			</a>
		</section>
	);
}

export function HelpSection() {
	return (
		<section className="gl-popup-section" aria-label="Help & Support">
			<h2 className="gl-popup-section__title">Help &amp; Support</h2>

			<div className="gl-popup-section__entry">
				<p className="gl-popup-section__row-title">How does translation work?</p>

				<p className="gl-popup-section__text">
					Pages and text are translated on your device with pre-downloaded language models. No
					translation service is involved.
				</p>
			</div>

			<div className="gl-popup-section__entry">
				<p className="gl-popup-section__row-title">Which languages are supported?</p>

				<p className="gl-popup-section__text">
					Check Downloaded Models in the menu to see the languages ready on this device. Other pairs
					download automatically when you first translate them.
				</p>
			</div>

			<div className="gl-popup-section__entry">
				<p className="gl-popup-section__row-title">Where can I report a problem?</p>

				<a
					className="gl-popup-section__link"
					href={ISSUE_TRACKER_URL}
					target="_blank"
					rel="noopener noreferrer"
				>
					Report an issue
					<ExternalLink size={14} aria-hidden="true" />
				</a>
			</div>
		</section>
	);
}
