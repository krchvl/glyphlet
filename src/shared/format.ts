const installedAtFormatter = new Intl.DateTimeFormat('en', {
	month: 'short',
	day: 'numeric',
	year: 'numeric',
});

export function formatInstalledDate(timestamp: number): string {
	return installedAtFormatter.format(timestamp);
}

export function formatBytes(bytes: number): string {
	if (bytes >= 1024 * 1024) {
		const megabytes = Math.round((bytes / (1024 * 1024)) * 10) / 10;

		return `${megabytes % 1 === 0 ? megabytes.toFixed(0) : megabytes.toFixed(1)} MB`;
	}

	if (bytes >= 1024) {
		return `${Math.round(bytes / 1024)} KB`;
	}

	return `${bytes} B`;
}
