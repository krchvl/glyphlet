import { Menu } from 'lucide-react';

import { BrandMark, IconButton } from '@/shared/ui';

import { PopupBannerTrigger } from './PopupBannerTrigger';

import './popup-header.css';

export interface PopupHeaderProps {
	onShowBanner?: () => void;
	bannerMessage?: string | null;
	bannerPending?: boolean;
}

export function PopupHeader({
	onShowBanner,
	bannerMessage = null,
	bannerPending = false,
}: PopupHeaderProps) {
	return (
		<header className="gl-popup-header">
			<div className="gl-popup-header__brand">
				<BrandMark size={28} />

				<span className="gl-popup-header__wordmark">Glyphlet</span>
			</div>

			<div className="gl-popup-header__actions">
				{onShowBanner && (
					<PopupBannerTrigger
						onShow={onShowBanner}
						message={bannerMessage}
						pending={bannerPending}
					/>
				)}

				{/* TODO: Open the settings page once it exists (docs/ui/mockup-spec.md §5). */}
				<IconButton tone="dark" icon={<Menu size={18} />} label="Settings" />
			</div>
		</header>
	);
}
