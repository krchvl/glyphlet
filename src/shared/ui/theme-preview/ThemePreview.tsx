import type { ThemePreference } from '@/shared/settings';
import { cx } from '../utils';

import './theme-preview.css';

export interface ThemePreviewProps {
	variant: ThemePreference;
	className?: string;
}

// A miniature of the popup for one theme: the dark header region over the content region, with two
// sample cards. The System variant folds a dark half over a light one so both palettes are visible.
export function ThemePreview({ variant, className }: ThemePreviewProps) {
	const light = <Composition dark={false} />;
	const dark = <Composition dark />;

	return (
		<span className={cx('gl-theme-preview', className)} aria-hidden="true">
			{variant === 'light' && light}
			{variant === 'dark' && dark}
			{variant === 'system' && (
				<>
					{light}

					<span className="gl-theme-preview__fold">{dark}</span>
				</>
			)}
		</span>
	);
}

function Composition({ dark }: { dark: boolean }) {
	return (
		<span
			className={cx('gl-theme-preview__composition', dark && 'gl-theme-preview__composition--dark')}
		>
			<span className="gl-theme-preview__header" />

			<span className="gl-theme-preview__body">
				<span className="gl-theme-preview__sample" />

				<span className="gl-theme-preview__sample gl-theme-preview__sample--secondary" />
			</span>
		</span>
	);
}
