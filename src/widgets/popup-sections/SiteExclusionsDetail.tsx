import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import { IconButton, Switch, cx } from '@/shared/ui';
import type {
	ElementRuleEntry,
	ElementRuleListResult,
	ElementRuleRemoveResult,
	ElementRuleToggleResult,
} from '@/shared/messaging';

export type SiteExclusionsDetailProps = {
	origin: string;
	load: (origin: string) => Promise<ElementRuleListResult>;
	toggle: (origin: string, id: string, enabled: boolean) => Promise<ElementRuleToggleResult>;
	remove: (origin: string, id: string) => Promise<ElementRuleRemoveResult>;
};

function hostOf(origin: string): string {
	try {
		return new URL(origin).host;
	} catch {
		return origin;
	}
}

export function SiteExclusionsDetail({ origin, load, toggle, remove }: SiteExclusionsDetailProps) {
	const [rules, setRules] = useState<ElementRuleEntry[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [pendingId, setPendingId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	useEffect(() => {
		let alive = true;

		void load(origin).then(
			(result) => {
				if (alive) {
					setRules(result.rules);
					setLoadError(null);
					setLoaded(true);
				}
			},
			() => {
				if (alive) {
					setLoadError('Couldn’t load the excluded elements. Try again.');
					setLoaded(true);
				}
			},
		);

		return () => {
			alive = false;
		};
	}, [origin, load]);

	async function change(id: string, operation: () => Promise<ElementRuleEntry[]>) {
		if (pendingId !== null) {
			return;
		}

		setActionError(null);
		setPendingId(id);

		try {
			setRules(await operation());
		} catch {
			setActionError('Couldn’t change this excluded element. Try again.');
		} finally {
			setPendingId(null);
		}
	}

	return (
		<section className="gl-popup-section" aria-label={origin}>
			<div className="gl-keep-words__detail-heading">
				<div>
					<h2 className="gl-popup-section__title">{hostOf(origin)}</h2>
					<p className="gl-popup-section__text">
						{origin} · {rules.length} {rules.length === 1 ? 'element' : 'elements'}
					</p>
				</div>
			</div>

			{loadError !== null && (
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{loadError}
				</p>
			)}
			{!loaded && <p className="gl-popup-section__empty">Loading excluded elements…</p>}
			{loaded && loadError === null && rules.length === 0 && (
				<p className="gl-popup-section__empty">This site has no excluded elements.</p>
			)}

			<div className="gl-site-exclusions__rules">
				{rules.map((rule) => (
					<div
						className={cx('gl-keep-words__word', !rule.enabled && 'gl-popup-section__row--muted')}
						key={rule.id}
					>
						<span className="gl-keep-words__word-text gl-site-exclusions__rule-text">
							<span className="gl-keep-words__word-copy">
								<span>{rule.label || 'Element'}</span>
								<span className="gl-keep-words__word-meta">{rule.selector}</span>
							</span>
						</span>
						<Switch
							checked={rule.enabled}
							label={`Exclude ${rule.label || rule.selector}`}
							disabled={pendingId !== null}
							busy={pendingId === rule.id}
							onChange={(enabled) =>
								void change(rule.id, async () => (await toggle(origin, rule.id, enabled)).rules)
							}
						/>
						<IconButton
							label={`Delete excluded element ${rule.label || rule.selector}`}
							tone="danger"
							disabled={pendingId !== null}
							icon={<Trash2 size={15} aria-hidden="true" />}
							onClick={() =>
								void change(rule.id, async () => (await remove(origin, rule.id)).rules)
							}
						/>
					</div>
				))}
			</div>

			{actionError !== null && (
				<p className="gl-popup-section__row-error gl-keep-words__error" role="alert">
					{actionError}
				</p>
			)}
			{loaded && rules.length > 0 && (
				<p className="gl-popup-section__text">
					Add or re-pick elements from the page controls on this site.
				</p>
			)}
		</section>
	);
}
