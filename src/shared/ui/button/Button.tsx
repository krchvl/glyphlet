import { Loader2 } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { cx } from '../utils';

import './button.css';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	variant?: 'primary' | 'secondary' | 'danger';
	loading?: boolean;
	fullWidth?: boolean;
	children: ReactNode;
}

export function Button({
	variant = 'primary',
	loading = false,
	fullWidth = false,
	className,
	children,
	disabled,
	...rest
}: ButtonProps) {
	return (
		<button
			className={cx(
				'gl-button',
				`gl-button--${variant}`,
				fullWidth && 'gl-button--full-width',
				className,
			)}
			disabled={disabled || loading}
			{...rest}
		>
			{loading && <Loader2 className="gl-button__spinner" size={18} aria-hidden="true" />}

			<span className="gl-button__label">{children}</span>
		</button>
	);
}
