import { Menu } from 'lucide-react';
import type { MouseEvent } from 'react';

import { BrandMark, IconButton } from '@/shared/ui';

import './popup-header.css';

export interface PopupHeaderProps {
	onMenuOpen?: (event: MouseEvent<HTMLButtonElement>) => void;
}

export function PopupHeader({ onMenuOpen }: PopupHeaderProps) {
	return (
		<header className="gl-popup-header">
			<div className="gl-popup-header__brand">
				<BrandMark size={28} />

				<span className="gl-popup-header__wordmark">Glyphlet</span>
			</div>

			<div className="gl-popup-header__actions">
				<IconButton tone="dark" icon={<Menu size={18} />} label="Menu" onClick={onMenuOpen} />
			</div>
		</header>
	);
}
