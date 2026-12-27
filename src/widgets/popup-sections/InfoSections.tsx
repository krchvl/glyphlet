import { ExternalLink } from 'lucide-react';

import { useT } from '@/shared/i18n/react';

const PROJECT_PAGE_URL = 'https://github.com/krchvl/glyphlet';
const ISSUE_TRACKER_URL = 'https://github.com/krchvl/glyphlet/issues';

export function AboutSection({ version }: { version: string }) {
	const t = useT();

	return (
		<section className="gl-popup-section" aria-label={t('about.title')}>
			<h2 className="gl-popup-section__title">{t('about.title')}</h2>

			<p className="gl-popup-section__text">{t('about.tagline')}</p>

			<div className="gl-popup-section__row">
				<span className="gl-popup-section__row-text">
					<span className="gl-popup-section__row-title">{t('about.version')}</span>
				</span>

				<span className="gl-popup-section__row-meta">{version}</span>
			</div>

			<a
				className="gl-popup-section__link"
				href={PROJECT_PAGE_URL}
				target="_blank"
				rel="noopener noreferrer"
			>
				{t('about.projectPage')}
				<ExternalLink size={14} aria-hidden="true" />
			</a>
		</section>
	);
}

export function HelpSection() {
	const t = useT();

	return (
		<section className="gl-popup-section" aria-label={t('help.title')}>
			<h2 className="gl-popup-section__title">{t('help.title')}</h2>

			<div className="gl-popup-section__entry">
				<p className="gl-popup-section__row-title">{t('help.how.title')}</p>

				<p className="gl-popup-section__text">{t('help.how.text')}</p>
			</div>

			<div className="gl-popup-section__entry">
				<p className="gl-popup-section__row-title">{t('help.languages.title')}</p>

				<p className="gl-popup-section__text">{t('help.languages.text')}</p>
			</div>

			<div className="gl-popup-section__entry">
				<p className="gl-popup-section__row-title">{t('help.report.title')}</p>

				<a
					className="gl-popup-section__link"
					href={ISSUE_TRACKER_URL}
					target="_blank"
					rel="noopener noreferrer"
				>
					{t('help.report.link')}
					<ExternalLink size={14} aria-hidden="true" />
				</a>
			</div>
		</section>
	);
}
