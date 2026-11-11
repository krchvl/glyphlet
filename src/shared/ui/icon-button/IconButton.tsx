import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { cx } from '../utils';

import './icon-button.css';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	icon: ReactNode;
	label: string;
	tone?: 'dark' | 'light';
	tooltip?: string;
	active?: boolean;
}

export function IconButton({
	icon,
	label,
	tone = 'light',
	tooltip,
	active = false,
	className,
	type,
	...rest
}: IconButtonProps) {
	return (
		<button
			type={type ?? 'button'}
			className={cx('gl-icon-button', `gl-icon-button--${tone}`, className)}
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
