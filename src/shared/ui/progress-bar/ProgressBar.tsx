import { cx } from '../utils';

import './progress-bar.css';

export interface ProgressBarProps {
	/** Surface the bar sits on; it picks the track color. */
	tone?: 'light' | 'dark';
	/** Preset width and height of the indeterminate bar. */
	size?: 'small' | 'medium';
	className?: string;
}

export function ProgressBar({ tone = 'light', size = 'small', className }: ProgressBarProps) {
	return (
		<div
			className={cx(
				'gl-progress-bar',
				`gl-progress-bar--${tone}`,
				`gl-progress-bar--${size}`,
				className,
			)}
		>
			<div className="gl-progress-bar__fill" />
		</div>
	);
}
