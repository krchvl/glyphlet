import { pairKey } from '@/shared/languages';
import type { CatalogPairStatus } from '@/shared/messaging';

import type { PopupBackend } from './backend';
import type { ModelDownloadBatch } from './use-model-download-progress';

// Both directions against English: a language installed this way can translate
// from English and into it, and a pivot pair reaches it through English without
// further downloads.
function languageModelIds(
	language: string,
	pairStatuses: Record<string, CatalogPairStatus>,
): string[] {
	const modelIds = new Set<string>();

	for (const pair of [
		{ sourceLanguage: 'en', targetLanguage: language },
		{ sourceLanguage: language, targetLanguage: 'en' },
	]) {
		const status = pairStatuses[pairKey(pair.sourceLanguage, pair.targetLanguage)];

		for (const modelId of status?.modelIds ?? []) {
			modelIds.add(modelId);
		}
	}

	return [...modelIds];
}

export type LanguageDownload = {
	batch: ModelDownloadBatch;
	// Languages the catalog has no route for, which the pack therefore skips.
	skipped: string[];
};

// Starts every model the selected languages still need and returns the batch the
// progress island reports. Availability is re-checked rather than trusted, so a
// language installed while the flow sat open is not downloaded twice.
export async function downloadLanguages(
	backend: PopupBackend,
	languages: readonly string[],
	pairStatuses: Record<string, CatalogPairStatus>,
): Promise<LanguageDownload> {
	const skipped: string[] = [];
	// A shared model belongs to the batch once: two languages can reach the same
	// model through a pivot route, and counting its bytes twice would misreport
	// the progress.
	const modelIds: string[] = [];

	for (const language of languages) {
		const ids = languageModelIds(language, pairStatuses);

		if (ids.length === 0) {
			skipped.push(language);

			continue;
		}

		for (const modelId of ids) {
			if (!modelIds.includes(modelId)) {
				modelIds.push(modelId);
			}
		}
	}

	const checks = await Promise.all(modelIds.map((modelId) => backend.checkModel(modelId)));
	// The background queues downloads beyond its concurrency limit, so asking for
	// every missing model at once keeps a multi-language pack quick to start.
	const operations = await Promise.all(
		checks
			.filter((check) => !check.available)
			.map(async (check) => {
				const result = await backend.downloadModel(check.modelId);

				return { modelId: check.modelId, operationId: result.operationId };
			}),
	);

	return {
		batch: { languages, operations },
		skipped,
	};
}
