import baseCss from '@/shared/styles/base.css?inline';
import tokensCss from '@/shared/styles/tokens.css?inline';
import brandMarkCss from '@/shared/ui/brand-mark/brand-mark.css?inline';
import buttonCss from '@/shared/ui/button/button.css?inline';
import iconButtonCss from '@/shared/ui/icon-button/icon-button.css?inline';
import languagePickerCss from '@/widgets/language-picker/language-picker.css?inline';
import pageBannerCss from '@/widgets/page-banner/page-banner.css?inline';

const SHADOW_ROOT_SELECTOR = '.gl-page-banner-shadow-root';

const HOST_STYLES = `
:host {
	all: initial;
	position: fixed;
	inset: 0;
	z-index: 2147483647;
	pointer-events: none;
}

${SHADOW_ROOT_SELECTOR} {
	display: contents;
}
`;

const scopedTokensCss = tokensCss.replaceAll(':root', SHADOW_ROOT_SELECTOR);
const scopedBaseCss = baseCss
	.replaceAll(':root', SHADOW_ROOT_SELECTOR)
	.replace('body {', `${SHADOW_ROOT_SELECTOR} {`);

export function createShadowStyles(): string {
	return [
		HOST_STYLES,
		scopedTokensCss,
		scopedBaseCss,
		buttonCss,
		iconButtonCss,
		brandMarkCss,
		pageBannerCss,
		languagePickerCss,
	].join('\n');
}
