import { ArrowLeft } from 'lucide-react';
import type { Ref } from 'react';

import { BrandMark, cx, IconButton } from '@/shared/ui';

import './popup-header.css';

export interface PopupHeaderProps {
	menuOpen?: boolean;
	sectionOpen?: boolean;
	menuButtonRef?: Ref<HTMLButtonElement>;
	onMenuButtonClick?: () => void;
}

export function PopupHeader({
	menuOpen = false,
	sectionOpen = false,
	menuButtonRef,
	onMenuButtonClick,
}: PopupHeaderProps) {
	return (
		<header className="gl-popup-header">
			<div className="gl-popup-header__brand">
				<BrandMark size={28} />

				<span className="gl-popup-header__wordmark">Glyphlet</span>
			</div>

			<div className="gl-popup-header__actions">
				<IconButton
					ref={menuButtonRef}
					tone="dark"
					className={cx(
						'gl-popup-header__menu-toggle',
						menuOpen && 'gl-popup-header__menu-toggle--back',
						sectionOpen && 'gl-popup-header__menu-toggle--section',
					)}
					label={menuOpen || sectionOpen ? 'Back' : 'Menu'}
					onClick={onMenuButtonClick}
					icon={
						<span className="gl-popup-header__toggle-icons">
							<svg
								className="gl-popup-header__burger"
								viewBox="0 0 24 24"
								width={18}
								height={18}
								aria-hidden="true"
							>
								<path className="gl-popup-header__burger-line" d="M4 6h16" />
								<path
									className="gl-popup-header__burger-line gl-popup-header__burger-line--middle"
									d="M4 12h16"
								/>
								<path className="gl-popup-header__burger-line" d="M4 18h16" />
							</svg>

							<ArrowLeft size={18} aria-hidden="true" className="gl-popup-header__arrow" />
						</span>
					}
				/>
			</div>
		</header>
	);
}
