import createDOMPurify from 'dompurify';
import type { WindowLike } from 'dompurify';

import { INLINE_ALLOWLIST, REFERENCE_MARKER_ATTRIBUTE } from '../element-policy';

export type TranslationSanitizer = {
	sanitize: (html: string, markers: ReadonlySet<string>) => DocumentFragment | null;
};

export function createTranslationSanitizer(view: WindowLike): TranslationSanitizer {
	const purifier = createDOMPurify(view);

	let currentMarkers: ReadonlySet<string> = new Set();

	purifier.addHook('uponSanitizeAttribute', (node, data) => {
		const tagName = node.nodeName.toLowerCase();

		if (
			data.attrName === REFERENCE_MARKER_ATTRIBUTE &&
			INLINE_ALLOWLIST.has(tagName) &&
			currentMarkers.has(data.attrValue)
		) {
			data.forceKeepAttr = true;
		}
	});

	function sanitize(html: string, markers: ReadonlySet<string>): DocumentFragment | null {
		currentMarkers = markers;

		try {
			const fragment = purifier.sanitize(html, {
				ALLOWED_TAGS: [...INLINE_ALLOWLIST],
				ALLOWED_ATTR: [],
				ALLOW_DATA_ATTR: false,
				ALLOW_ARIA_ATTR: false,
				RETURN_DOM_FRAGMENT: true,
			});

			return fragment instanceof view.DocumentFragment ? fragment : null;
		} catch {
			return null;
		} finally {
			currentMarkers = new Set();
		}
	}

	return { sanitize };
}
