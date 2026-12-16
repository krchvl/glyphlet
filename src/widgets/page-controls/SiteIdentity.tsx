import { useEffect, useState } from 'react';
import { Globe } from 'lucide-react';

export function SiteIdentity({
	tabId,
	origin,
	iconOnly = false,
}: {
	tabId: number | null;
	origin: string;
	iconOnly?: boolean;
}) {
	const [favicon, setFavicon] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		let revision = 0;

		async function refresh() {
			if (tabId === null) {
				return;
			}

			const token = ++revision;
			let next: string | null = null;

			try {
				const tab = await browser.tabs.get(tabId);

				if (tab.url && !tab.pendingUrl && new URL(tab.url).origin === origin && tab.favIconUrl) {
					const url = new URL(tab.favIconUrl);
					const isWebImage = ['http:', 'https:'].includes(url.protocol);
					const isInlineImage = url.protocol === 'data:' && url.pathname.startsWith('image/');

					if ((isWebImage || isInlineImage) && !url.username && !url.password) {
						next = url.href;
					}
				}
			} catch {
				next = null;
			}

			if (active && revision === token) {
				setFavicon(next);
			}
		}

		const onUpdated = (updatedTabId: number) => {
			if (updatedTabId === tabId) {
				void refresh();
			}
		};

		void refresh();
		browser.tabs.onUpdated.addListener(onUpdated);

		return () => {
			active = false;
			browser.tabs.onUpdated.removeListener(onUpdated);
		};
	}, [tabId, origin]);

	const Container = iconOnly ? 'span' : 'p';

	return (
		<Container
			className={iconOnly ? 'gl-page-controls__favicon' : 'gl-page-controls__origin'}
			aria-hidden={iconOnly || undefined}
			title={iconOnly ? origin.replace(/^https?:\/\//, '') : undefined}
		>
			{favicon ? (
				<img
					src={favicon}
					width={16}
					height={16}
					alt=""
					referrerPolicy="no-referrer"
					onError={() => setFavicon(null)}
				/>
			) : (
				<Globe size={16} aria-hidden="true" />
			)}
			{!iconOnly && <span>{origin.replace(/^https?:\/\//, '')}</span>}
		</Container>
	);
}
