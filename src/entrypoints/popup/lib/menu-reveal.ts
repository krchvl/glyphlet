export interface RevealOrigin {
	x: number;
	y: number;
	radius: number;
}

interface RectLike {
	left: number;
	top: number;
	width: number;
	height: number;
}

const REVEAL_OVERSHOOT_PX = 4;

export function computeRevealOrigin(shellRect: RectLike, buttonRect: RectLike): RevealOrigin {
	const x = buttonRect.left - shellRect.left + buttonRect.width / 2;
	const y = buttonRect.top - shellRect.top + buttonRect.height / 2;

	const radius =
		Math.hypot(Math.max(x, shellRect.width - x), Math.max(y, shellRect.height - y)) +
		REVEAL_OVERSHOOT_PX;

	return { x, y, radius };
}

export function applyRevealOrigin(element: HTMLElement | null, origin: RevealOrigin): void {
	if (!element) {
		return;
	}

	element.style.setProperty('--gl-menu-reveal-x', `${origin.x}px`);
	element.style.setProperty('--gl-menu-reveal-y', `${origin.y}px`);
	element.style.setProperty('--gl-menu-reveal-r', `${origin.radius}px`);
}
