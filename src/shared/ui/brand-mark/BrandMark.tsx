import brandIconDark from '@/assets/brand/glyphlet-icon-dark-vector.svg';
import brandIconLight from '@/assets/brand/glyphlet-icon-light-vector.svg';

import './brand-mark.css';

export interface BrandMarkProps {
	variant?: 'light' | 'dark';
	size?: number;
}

export function BrandMark({ variant = 'light', size = 24 }: BrandMarkProps) {
	const src = variant === 'dark' ? brandIconDark : brandIconLight;

	return (
		<img src={src} width={size} height={size} className="gl-brand-mark" alt="" aria-hidden="true" />
	);
}
