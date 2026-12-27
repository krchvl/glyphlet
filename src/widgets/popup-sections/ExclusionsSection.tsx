import { ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { ElementRuleSiteEntry, ElementRuleSitesResult } from '@/shared/messaging';
import { useT } from '@/shared/i18n/react';
import type { MessageKey } from '@/shared/i18n/catalogs/en';
import type { Translator } from '@/shared/i18n/types';

export type ExclusionsSectionProps = {
	refreshToken?: number;
	loadSites?: () => Promise<ElementRuleSitesResult>;
	onSelect: (origin: string) => void;
};

function hostOf(origin: string): string {
	try {
		return new URL(origin).host;
	} catch {
		return origin;
	}
}

// The effective count leads, because that is what the rules do on the site; the
// stored total follows when a rule is switched off.
function countLabel(enabled: number, total: number, t: Translator<MessageKey>['t']): string {
	const effective = t('exclusions.stored', { count: enabled });

	return enabled === total ? effective : t('exclusions.storedOfTotal', { count: effective, total });
}

export function ExclusionsSection({ refreshToken, loadSites, onSelect }: ExclusionsSectionProps) {
	const t = useT();
	const [sites, setSites] = useState<ElementRuleSiteEntry[]>([]);
	const [loaded, setLoaded] = useState(loadSites === undefined);
	const [loadError, setLoadError] = useState<string | null>(null);

	useEffect(() => {
		let alive = true;

		if (loadSites === undefined) {
			return () => {
				alive = false;
			};
		}

		void loadSites().then(
			(result) => {
				if (alive) {
					setSites(result.sites);
					setLoadError(null);
					setLoaded(true);
				}
			},
			() => {
				if (alive) {
					setLoadError(t('exclusions.loadFailed'));
					setLoaded(true);
				}
			},
		);

		return () => {
			alive = false;
		};
	}, [loadSites, refreshToken, t]);

	return (
		<>
			{loadError !== null && (
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{loadError}
				</p>
			)}
			{!loaded && <p className="gl-popup-section__empty">{t('exclusions.detail.loading')}</p>}
			{loaded && loadError === null && sites.length === 0 && (
				<p className="gl-popup-section__empty">{t('exclusions.sites.emptyHint')}</p>
			)}
			{sites.map((site) => (
				<article className="gl-keep-words__dictionary" key={site.origin}>
					<div className="gl-keep-words__heading">
						<button
							className="gl-keep-words__open gl-site-exclusions__open"
							type="button"
							onClick={() => onSelect(site.origin)}
						>
							<div>
								<strong>{hostOf(site.origin)}</strong>
								<span>{countLabel(site.enabled, site.total, t)}</span>
							</div>
							<ChevronRight size={16} aria-hidden="true" />
						</button>
					</div>
				</article>
			))}
		</>
	);
}
