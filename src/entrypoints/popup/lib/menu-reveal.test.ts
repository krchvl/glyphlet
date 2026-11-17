// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { applyRevealOrigin, computeRevealOrigin } from './menu-reveal';

import type { RevealOrigin } from './menu-reveal';

interface ShellCase {
	name: string;
	shell: { left: number; top: number; width: number; height: number };
}

const SHELL_CASES: ShellCase[] = [
	{ name: 'popup shell', shell: { left: 120, top: 80, width: 420, height: 440 } },
	{ name: 'narrow container', shell: { left: 0, top: 0, width: 300, height: 200 } },
	{ name: 'large container', shell: { left: 50, top: 25, width: 800, height: 600 } },
];

const BUTTON_POSITIONS = [
	{ name: 'top-left corner', left: 0, top: 0 },
	{ name: 'top-right corner', left: 'right' as const, top: 0 },
	{ name: 'bottom-left corner', left: 0, top: 'bottom' as const },
	{ name: 'bottom-right corner', left: 'right' as const, top: 'bottom' as const },
	{ name: 'center', left: 'center' as const, top: 'center' as const },
];

function buttonRectFor(shell: ShellCase['shell'], position: (typeof BUTTON_POSITIONS)[number]) {
	const left =
		position.left === 'right'
			? shell.left + shell.width - 32
			: position.left === 'center'
				? shell.left + shell.width / 2 - 16
				: shell.left + position.left;
	const top =
		position.top === 'bottom'
			? shell.top + shell.height - 32
			: position.top === 'center'
				? shell.top + shell.height / 2 - 16
				: shell.top + position.top;

	return { left, top, width: 32, height: 32 };
}

function cornerDistances(origin: RevealOrigin, shell: ShellCase['shell']): number[] {
	return [
		Math.hypot(origin.x, origin.y),
		Math.hypot(shell.width - origin.x, origin.y),
		Math.hypot(origin.x, shell.height - origin.y),
		Math.hypot(shell.width - origin.x, shell.height - origin.y),
	];
}

describe('computeRevealOrigin', () => {
	it.each(SHELL_CASES.map((shellCase) => [shellCase.name, shellCase] as const))(
		'covers the %s from any button position',
		(_name, shellCase) => {
			for (const position of BUTTON_POSITIONS) {
				const origin = computeRevealOrigin(
					shellCase.shell,
					buttonRectFor(shellCase.shell, position),
				);
				const farthestCorner = Math.max(...cornerDistances(origin, shellCase.shell));

				expect(origin.radius).toBeCloseTo(farthestCorner + 4, 6);
			}
		},
	);

	it('computes the origin relative to the shell, not the viewport', () => {
		const shell = { left: 500, top: 300, width: 420, height: 440 };
		const button = { left: 868, top: 312, width: 32, height: 32 };

		const origin = computeRevealOrigin(shell, button);

		expect(origin.x).toBeCloseTo(384, 6);
		expect(origin.y).toBeCloseTo(28, 6);
	});

	it('keeps finite values for zero-sized rects', () => {
		const empty = { left: 0, top: 0, width: 0, height: 0 };

		const origin = computeRevealOrigin(empty, empty);

		expect(origin.x).toBe(0);
		expect(origin.y).toBe(0);
		expect(origin.radius).toBe(4);
		expect(Number.isFinite(origin.radius)).toBe(true);
	});
});

describe('applyRevealOrigin', () => {
	it('writes the reveal custom properties on the element', () => {
		const element = document.createElement('div');

		applyRevealOrigin(element, { x: 384, y: 28, radius: 612.5 });

		expect(element.style.getPropertyValue('--gl-menu-reveal-x')).toBe('384px');
		expect(element.style.getPropertyValue('--gl-menu-reveal-y')).toBe('28px');
		expect(element.style.getPropertyValue('--gl-menu-reveal-r')).toBe('612.5px');
	});

	it('tolerates a missing element', () => {
		expect(() => applyRevealOrigin(null, { x: 1, y: 2, radius: 3 })).not.toThrow();
	});
});
