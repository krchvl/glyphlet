import { Pin, Settings } from 'lucide-react';
import { useState } from 'react';

import { BrandMark, IconButton } from '@/shared/ui';

import './popup-header.css';

export function PopupHeader() {
	const [pinned, setPinned] = useState(false);

	return (
		<header className="gl-popup-header">
			<div className="gl-popup-header__brand">
				<BrandMark size={28} />

				<span className="gl-popup-header__wordmark">Glyphlet</span>
			</div>

			<div className="gl-popup-header__actions">
				{/* TODO: Wire the actual pinning behavior; the visual toggle is in place. */}
				<IconButton
					tone="dark"
					icon={<Pin size={18} />}
					label={pinned ? 'Unpin popup' : 'Pin popup'}
					active={pinned}
					onClick={() => setPinned((current) => !current)}
				/>

				{/* TODO: Open the settings page once it exists (docs/ui/mockup-spec.md §5). */}
				<IconButton tone="dark" icon={<Settings size={18} />} label="Settings" />
			</div>
		</header>
	);
}
