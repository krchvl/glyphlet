import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { cx } from '../utils';

import './icon-button.css';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	icon: ReactNode;
	label: string;
	tone?: 'dark' | 'light';
	tooltip?: string;
	active?: boolean;
	tooltipPlacement?: 'bottom' | 'top';
}

export function IconButton({
	icon,
	label,
	tone = 'light',
	tooltip,
	active = false,
	tooltipPlacement = 'bottom',
	className,
	type,
	...rest
}: IconButtonProps) {
	return (
		<button
			type={type ?? 'button'}
			className={cx(
				'gl-icon-button',
				`gl-icon-button--${tone}`,
				tooltipPlacement === 'top' && 'gl-icon-button--tooltip-top',
				className,
			)}
			aria-label={label}
			aria-pressed={active}
			data-active={active || undefined}
			data-tooltip={tooltip ?? label}
			{...rest}
		>
			{icon}
		</button>
	);
}
