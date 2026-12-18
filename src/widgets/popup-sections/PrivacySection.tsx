import { useState } from 'react';

import { Button } from '@/shared/ui';

export interface PrivacySectionProps {
	onClearBannerPreferences: () => Promise<void>;
	onClearTypedText: () => void;
}

export function PrivacySection({
	onClearBannerPreferences,
	onClearTypedText,
}: PrivacySectionProps) {
	return (
		<section className="gl-popup-section" aria-label="Privacy">
			<h2 className="gl-popup-section__title">Privacy</h2>

			<p className="gl-popup-section__text">
				Translation runs entirely on your device. Page content and typed text are never sent to
				external services.
			</p>

			<p className="gl-popup-section__text">
				Glyphlet only uses the access it needs: reading pages to offer translations and downloading
				translation models from its update source.
			</p>

			<div className="gl-popup-section__divider" role="separator" />

			<ConfirmActionRow
				title="Clear page-translation preferences"
				description="Resets automatic translation, Never translate, don't-show-for-site and dismissed page-offer choices."
				actionLabel="Clear"
				pendingLabel="Clearing…"
				onConfirm={onClearBannerPreferences}
			/>

			<ConfirmActionRow
				title="Clear typed text"
				description="Removes the saved text and its last translation."
				actionLabel="Clear"
				pendingLabel="Clearing…"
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
			setError('Couldn’t clear this data. Try again.');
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
				{phase === 'idle' ? actionLabel : phase === 'confirm' ? 'Confirm' : pendingLabel}
			</Button>
		</div>
	);
}
