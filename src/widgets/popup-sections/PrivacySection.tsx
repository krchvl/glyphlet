import { useState } from 'react';

import { useT } from '@/shared/i18n/react';
import { Button } from '@/shared/ui';

export interface PrivacySectionProps {
	onClearBannerPreferences: () => Promise<void>;
	onClearTypedText: () => void;
}

export function PrivacySection({
	onClearBannerPreferences,
	onClearTypedText,
}: PrivacySectionProps) {
	const t = useT();

	return (
		<section className="gl-popup-section" aria-label={t('privacy.title')}>
			<h2 className="gl-popup-section__title">{t('privacy.title')}</h2>

			<p className="gl-popup-section__text">{t('privacy.local.text')}</p>

			<p className="gl-popup-section__text">{t('privacy.permissions.text')}</p>

			<div className="gl-popup-section__divider" role="separator" />

			<ConfirmActionRow
				title={t('privacy.clearPreferences.title')}
				description={t('privacy.clearPreferences.description')}
				actionLabel={t('common.clear')}
				pendingLabel={t('common.clearing')}
				onConfirm={onClearBannerPreferences}
			/>

			<ConfirmActionRow
				title={t('privacy.clearTypedText.title')}
				description={t('privacy.clearTypedText.description')}
				actionLabel={t('common.clear')}
				pendingLabel={t('common.clearing')}
				onConfirm={async () => onClearTypedText()}
			/>
		</section>
	);
}

function ConfirmActionRow({
	title,
	description,
	actionLabel,
	pendingLabel,
	onConfirm,
}: {
	title: string;
	description: string;
	actionLabel: string;
	pendingLabel: string;
	onConfirm: () => Promise<void>;
}) {
	const t = useT();
	const [phase, setPhase] = useState<'idle' | 'confirm' | 'pending'>('idle');
	const [error, setError] = useState<string | null>(null);

	async function handleClick() {
		if (phase === 'idle') {
			setError(null);
			setPhase('confirm');

			return;
		}

		if (phase !== 'confirm') {
			return;
		}

		setPhase('pending');

		try {
			await onConfirm();
			setError(null);
		} catch {
			setError(t('privacy.clearFailed'));
		} finally {
			setPhase('idle');
		}
	}

	return (
		<div className="gl-popup-section__row">
			<span className="gl-popup-section__row-text">
				<span className="gl-popup-section__row-title">{title}</span>
				<span className="gl-popup-section__row-meta">{error ?? description}</span>
			</span>

			<Button variant="secondary" onClick={handleClick} disabled={phase === 'pending'}>
				{phase === 'idle' ? actionLabel : phase === 'confirm' ? t('common.confirm') : pendingLabel}
			</Button>
		</div>
	);
}
