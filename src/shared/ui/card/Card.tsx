import type { HTMLAttributes } from 'react';

import { cx } from '../utils';

import './card.css';

export type CardProps = HTMLAttributes<HTMLDivElement>;

export function Card({ className, children, ...rest }: CardProps) {
	return (
		<div className={cx('gl-card', className)} {...rest}>
			{children}
		</div>
	);
}
