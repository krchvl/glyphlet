import { FocusTrap, FocusTrapFeatures } from '@headlessui/react';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import type { Ref } from 'react';

import { cx, IconButton } from '@/shared/ui';

import './popup-menu.css';

export interface PopupMenuProps {
	open: boolean;
	onClose: () => void;
	rootRef?: Ref<HTMLDivElement>;
}

export function PopupMenu({ open, onClose, rootRef }: PopupMenuProps) {
	const titleId = useId();
	const backButtonRef = useRef<HTMLButtonElement | null>(null);
	const previousFocusRef = useRef<HTMLElement | null>(null);

	useEffect(() => {
		if (!open) {
			return;
		}

		const active = document.activeElement;

		previousFocusRef.current = active instanceof HTMLElement ? active : null;

		backButtonRef.current?.focus();

		return () => {
			const previous = previousFocusRef.current;

			previousFocusRef.current = null;

			if (previous?.isConnected) {
				previous.focus();
			}
		};
	}, [open]);

	useEffect(() => {
		if (!open) {
			return;
		}

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				onClose();
			}
		};

		document.addEventListener('keydown', handleKeyDown);

		return () => document.removeEventListener('keydown', handleKeyDown);
	}, [open, onClose]);

	return (
		<div
			ref={rootRef}
			className={cx('gl-popup-menu', open && 'gl-popup-menu--open')}
			role="dialog"
			aria-modal="true"
			aria-labelledby={titleId}
		>
			<FocusTrap
				as="div"
				className="gl-popup-menu__content"
				features={open ? FocusTrapFeatures.TabLock : FocusTrapFeatures.None}
			>
				<div className="gl-popup-menu__header">
					<IconButton
						ref={backButtonRef}
						tone="dark"
						icon={<ArrowLeft size={18} />}
						label="Back"
						onClick={onClose}
					/>

					<span id={titleId} className="gl-popup-menu__title">
						Menu
					</span>
				</div>

				<div className="gl-popup-menu__body" />
			</FocusTrap>
		</div>
	);
}
