import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { cx } from '../utils';

import './icon-button.css';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	icon: ReactNode;
	label: string;
	tone?: 'dark' | 'light';
	tooltip?: string;
}

export function IconButton({
	icon,
	label,
	tone = 'light',
	tooltip,
	className,
	type,
	...rest
}: IconButtonProps) {
	return (
		<button
			type={type ?? 'button'}
			className={cx('gl-icon-button', `gl-icon-button--${tone}`, className)}
			aria-label={label}
			data-tooltip={tooltip ?? label}
			{...rest}
		>
			{icon}
		</button>
	);
}
