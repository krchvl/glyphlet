import { PAGE_ACCESS_ORIGINS } from '@/shared/page-access';

export type PageAccessApi = {
	contains: (permissions: { origins: string[] }) => Promise<boolean>;
};

export async function hasFullPageAccess(
	permissions: PageAccessApi = browser.permissions,
): Promise<boolean> {
	try {
		return await permissions.contains({ origins: [...PAGE_ACCESS_ORIGINS] });
	} catch {
		return false;
	}
}
