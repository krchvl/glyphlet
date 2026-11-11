const displayNames = new Intl.DisplayNames(['en'], { type: 'language' });

export interface LanguageOption {
	value: string;
	label: string;
	disabled?: boolean;
}

export interface LanguageInfo {
	code: string;
	name: string;
	nativeName: string;
}

export function buildLanguageOptions(codes: readonly string[]): LanguageOption[] {
	return codes
		.map((code) => ({ value: code, label: displayNames.of(code) ?? code }))
		.sort((a, b) => a.label.localeCompare(b.label));
}

const nativeDisplayNames = new Map<string, Intl.DisplayNames>();

function nativeDisplayName(code: string): string {
	let names = nativeDisplayNames.get(code);

	if (!names) {
		try {
			names = new Intl.DisplayNames([code], { type: 'language' });
		} catch {
			return '';
		}

		nativeDisplayNames.set(code, names);
	}

	const nativeName = names.of(code) ?? '';

	return nativeName.charAt(0).toUpperCase() + nativeName.slice(1);
}

export function getLanguageInfo(code: string): LanguageInfo {
	return {
		code,
		name: displayNames.of(code) ?? code,
		nativeName: nativeDisplayName(code),
	};
}
