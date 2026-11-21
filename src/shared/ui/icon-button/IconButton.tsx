import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';

import { cx } from '../utils';

import './icon-button.css';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	icon: ReactNode;
	label: string;
	tone?: 'dark' | 'light' | 'danger';
	active?: boolean;
	ref?: Ref<HTMLButtonElement>;
}

export function IconButton({
	icon,
	label,
	tone = 'light',
	active,
	className,
	type,
	...rest
}: IconButtonProps) {
	return (
		<button
			type={type ?? 'button'}
			className={cx('gl-icon-button', `gl-icon-button--${tone}`, className)}
			aria-label={label}
			// Toggle semantics are opt-in: a momentary icon action must not be
			// announced as a toggle button by a default aria-pressed.
			aria-pressed={active}
			data-active={active === true ? true : undefined}
			{...rest}
		>
			{icon}
		</button>
	);
}
