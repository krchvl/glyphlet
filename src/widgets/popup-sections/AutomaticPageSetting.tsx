import { useEffect, useRef, useState } from 'react';
import { Switch } from '@/shared/ui';
import { AUTO_POPUP_STORAGE_KEY } from '@/shared/page-controls';

export function AutomaticPageSetting() {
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
					setError('Couldn’t read this preference.');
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
	}, []);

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
				setError('Couldn’t save this preference. Try again.');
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
				<span className="gl-popup-section__row-title">Offer page translation automatically</span>
				<span className="gl-popup-section__row-meta" role={error ? 'alert' : undefined}>
					{error ?? 'Open Glyphlet once per site each browser session.'}
				</span>
			</span>
			<Switch
				label="Offer page translation automatically"
				checked={enabled}
				busy={busy}
				onChange={(value) => void change(value)}
			/>
		</div>
	);
}
