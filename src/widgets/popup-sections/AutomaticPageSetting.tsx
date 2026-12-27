import { useEffect, useRef, useState } from 'react';
import { useT } from '@/shared/i18n/react';
import { Switch } from '@/shared/ui';
import { AUTO_POPUP_STORAGE_KEY } from '@/shared/page-controls';

export function AutomaticPageSetting() {
	const t = useT();
	const [enabled, setEnabled] = useState(true);
	const [busy, setBusy] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const alive = useRef(true);

	useEffect(() => {
		alive.current = true;
		void browser.storage.local
			.get(AUTO_POPUP_STORAGE_KEY)
			.then((stored) => {
				if (alive.current) {
					setEnabled(stored[AUTO_POPUP_STORAGE_KEY] !== false);
				}
			})
			.catch(() => {
				if (alive.current) {
					setError(t('automatic.readFailed'));
				}
			})
			.finally(() => {
				if (alive.current) {
					setBusy(false);
				}
			});

		return () => {
			alive.current = false;
		};
	}, [t]);

	async function change(value: boolean) {
		setBusy(true);
		setError(null);

		try {
			await browser.storage.local.set({ [AUTO_POPUP_STORAGE_KEY]: value });
			if (alive.current) {
				setEnabled(value);
			}
		} catch {
			if (alive.current) {
				setError(t('page.saveFailed'));
			}
		} finally {
			if (alive.current) {
				setBusy(false);
			}
		}
	}

	return (
		<div className="gl-popup-section__row">
			<span className="gl-popup-section__row-text">
				<span className="gl-popup-section__row-title">{t('automatic.title')}</span>
				<span className="gl-popup-section__row-meta" role={error ? 'alert' : undefined}>
					{error ?? t('automatic.description')}
				</span>
			</span>
			<Switch
				label={t('automatic.title')}
				checked={enabled}
				busy={busy}
				onChange={(value) => void change(value)}
			/>
		</div>
	);
}
