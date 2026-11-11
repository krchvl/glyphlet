import { Pin, Settings } from 'lucide-react';

import { BrandMark, IconButton } from '@/shared/ui';

import './popup-header.css';

export function PopupHeader() {
	return (
		<header className="gl-popup-header">
			<div className="gl-popup-header__brand">
				<BrandMark variant="dark" size={24} />

				<span className="gl-popup-header__wordmark">Glyphlet</span>
			</div>

			<div className="gl-popup-header__actions">
				{/* TODO: Wire the pin action once its behavior is defined. */}
				<IconButton tone="dark" icon={<Pin size={16} />} label="Pin popup" />

				{/* TODO: Open the settings page once it exists (docs/ui/mockup-spec.md §5). */}
				<IconButton tone="dark" icon={<Settings size={16} />} label="Settings" />
			</div>
		</header>
	);
}
