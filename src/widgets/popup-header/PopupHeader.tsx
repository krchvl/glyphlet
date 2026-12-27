import { ArrowLeft, X } from 'lucide-react';
import { memo, useEffect, useRef } from 'react';
import type { Ref } from 'react';

import { useT } from '@/shared/i18n/react';
import { BrandMark, cx, IconButton } from '@/shared/ui';

import './popup-header.css';

export interface PopupHeaderProps {
	menuOpen?: boolean;
	sectionOpen?: boolean;
	pageControlsOpen?: boolean;
	menuButtonRef?: Ref<HTMLButtonElement>;
	onMenuButtonClick?: () => void;
	onHidePageControls?: () => void;
}

export const PopupHeader = memo(function PopupHeader({
	menuOpen = false,
	sectionOpen = false,
	pageControlsOpen = false,
	menuButtonRef,
	onMenuButtonClick,
	onHidePageControls,
}: PopupHeaderProps) {
	const t = useT();
	const hideRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (pageControlsOpen) {
			hideRef.current?.focus({ preventScroll: true });
		}
	}, [pageControlsOpen]);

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
						pageControlsOpen && 'gl-popup-header__menu-toggle--hidden',
					)}
					label={menuOpen || sectionOpen ? t('common.back') : t('header.menu')}
					aria-hidden={pageControlsOpen || undefined}
					inert={pageControlsOpen || undefined}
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

				<IconButton
					ref={hideRef}
					tone="dark"
					className={cx(
						'gl-popup-header__hide',
						pageControlsOpen && 'gl-popup-header__hide--visible',
					)}
					label={t('header.hidePageControls')}
					title={t('header.hidePageControls')}
					aria-hidden={!pageControlsOpen || undefined}
					inert={!pageControlsOpen || undefined}
					icon={<X size={18} aria-hidden="true" />}
					onClick={onHidePageControls}
					onKeyDown={(event) => {
						if (event.key === 'Escape') {
							event.preventDefault();
							event.stopPropagation();
							onHidePageControls?.();
						}
					}}
				/>
			</div>
		</header>
	);
});
