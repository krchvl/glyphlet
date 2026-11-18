import { cx } from '../utils';

import './progress-bar.css';

export interface ProgressBarProps {
	/** Surface the bar sits on; it picks the track color. */
	tone?: 'light' | 'dark';
	/** Preset width and height of the indeterminate bar. */
	size?: 'small' | 'medium';
	/** Determinate progress in percent; when provided the fill animates its width. */
	value?: number;
	className?: string;
}

export function ProgressBar({
	tone = 'light',
	size = 'small',
	value,
	className,
}: ProgressBarProps) {
	const determinate = value !== undefined;

	return (
		<div
			className={cx(
				'gl-progress-bar',
				`gl-progress-bar--${tone}`,
				`gl-progress-bar--${size}`,
				determinate && 'gl-progress-bar--determinate',
				className,
			)}
			role={determinate ? 'progressbar' : undefined}
			aria-valuemin={determinate ? 0 : undefined}
			aria-valuemax={determinate ? 100 : undefined}
			aria-valuenow={determinate ? Math.round(value) : undefined}
		>
			<div
				className="gl-progress-bar__fill"
				style={determinate ? { width: `${value}%` } : undefined}
			/>
		</div>
	);
}
