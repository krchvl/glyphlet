import { PanelTop } from 'lucide-react';

import { IconButton } from '@/shared/ui';

import './popup-banner-trigger.css';

export interface PopupBannerTriggerProps {
	onShow: () => void;
	message: string | null;
	pending: boolean;
}

// TODO: Remove the temporary page-banner trigger once the banner has a product entry point.
export function PopupBannerTrigger({ onShow, message, pending }: PopupBannerTriggerProps) {
	return (
		<div className="gl-popup-banner-trigger">
			{message !== null && (
				<span className="gl-popup-banner-trigger__message" role="status" aria-live="polite">
					{message}
				</span>
			)}

			<IconButton
				tone="dark"
				icon={<PanelTop size={18} />}
				label="Show page banner"
				onClick={onShow}
				disabled={pending}
			/>
		</div>
	);
}
