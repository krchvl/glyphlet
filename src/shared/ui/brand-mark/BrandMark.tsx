import brandIconDark from '@/assets/brand/glyphlet-icon-dark-vector.svg';
import brandIconDarkAnimated from '@/assets/brand/glyphlet-icon-dark-vector-animated.svg';
import brandIconLight from '@/assets/brand/glyphlet-icon-light-vector.svg';
import brandIconLightAnimated from '@/assets/brand/glyphlet-icon-light-vector-animated.svg';

import './brand-mark.css';

export interface BrandMarkProps {
	variant?: 'light' | 'dark';
	size?: number;
	animated?: boolean;
}

export function BrandMark({ variant = 'light', size = 24, animated = false }: BrandMarkProps) {
	const src =
		variant === 'dark'
			? animated
				? brandIconDarkAnimated
				: brandIconDark
			: animated
				? brandIconLightAnimated
				: brandIconLight;

	return (
		<img src={src} width={size} height={size} className="gl-brand-mark" alt="" aria-hidden="true" />
	);
}
