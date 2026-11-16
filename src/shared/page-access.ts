export const PAGE_ACCESS_ORIGINS = ['http://*/*', 'https://*/*'] as const;

export function isPageUrl(url: string | undefined): boolean {
	if (!url) {
		return false;
	}

	try {
		const parsed = new URL(url);

		return parsed.protocol === 'http:' || parsed.protocol === 'https:';
	} catch {
		return false;
	}
}
