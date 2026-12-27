// Dates and sizes follow the interface language: a German popup must not print
// "Mar 3, 2026" or a decimal point where German uses a comma.
const installedAtFormatters = new Map<string, Intl.DateTimeFormat>();

function installedAtFormatter(locale: string): Intl.DateTimeFormat {
	let formatter = installedAtFormatters.get(locale);

	if (!formatter) {
		formatter = new Intl.DateTimeFormat(locale, {
			month: 'short',
			day: 'numeric',
			year: 'numeric',
		});
		installedAtFormatters.set(locale, formatter);
	}

	return formatter;
}

export function formatInstalledDate(timestamp: number, locale = 'en'): string {
	return installedAtFormatter(locale).format(timestamp);
}

const byteFormatters = new Map<string, Intl.NumberFormat>();

function decimalFormat(locale: string): Intl.NumberFormat {
	let formatter = byteFormatters.get(locale);

	if (!formatter) {
		formatter = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
		byteFormatters.set(locale, formatter);
	}

	return formatter;
}

// Units stay in their conventional byte notation (`MB`, `KB`), which is not
// localized in any locale Glyphlet ships; only the number is formatted.
export function formatBytes(bytes: number, locale = 'en'): string {
	const format = decimalFormat(locale);

	if (bytes >= 1024 * 1024) {
		const megabytes = Math.round((bytes / (1024 * 1024)) * 10) / 10;

		return `${format.format(megabytes)} MB`;
	}

	if (bytes >= 1024) {
		return `${format.format(Math.round(bytes / 1024))} KB`;
	}

	return `${format.format(bytes)} B`;
}
