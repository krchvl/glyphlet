import { useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';

export interface ShadowMenuPortalProps {
	open: boolean;
	target: HTMLElement | null;
	anchorRef: RefObject<HTMLElement | null>;
	placement: 'start' | 'end';
	children: ReactNode;
}

export function ShadowMenuPortal({
	open,
	target,
	anchorRef,
	placement,
	children,
}: ShadowMenuPortalProps) {
	const portalRef = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		if (!open) {
			return;
		}

		const portal = portalRef.current;
		const anchor = anchorRef.current;

		if (!portal || !anchor) {
			return;
		}

		const position = () => {
			const anchorRect = anchor.getBoundingClientRect();
			const menuRect = portal.getBoundingClientRect();
			const gap = 4;
			const edge = 8;

			let left = placement === 'start' ? anchorRect.left : anchorRect.right - menuRect.width;
			const maxLeft = Math.max(edge, window.innerWidth - menuRect.width - edge);

			left = Math.min(Math.max(edge, left), maxLeft);

			let top = anchorRect.bottom + gap;

			if (top + menuRect.height > window.innerHeight - edge) {
				top = Math.max(edge, anchorRect.top - menuRect.height - gap);
			}

			portal.style.top = `${top}px`;
			portal.style.left = `${left}px`;
			portal.style.visibility = 'visible';
		};

		position();
		window.addEventListener('resize', position);

		return () => window.removeEventListener('resize', position);
	}, [open, anchorRef, placement, target]);

	const container = target ?? (typeof document !== 'undefined' ? document.body : null);

	if (!container) {
		return null;
	}

	return createPortal(
		<div ref={portalRef} className="gl-page-banner__menu-portal">
			{children}
		</div>,
		container,
	);
}
