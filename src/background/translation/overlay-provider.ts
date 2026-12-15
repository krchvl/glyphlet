import { EMPTY_SNAPSHOT } from '@/overlay/snapshot';
import { SENTENCE_SPANS_MAPPER } from '@/overlay/mappers/sentence-spans';
import type { ModelCatalogApi } from '@/models/catalog';
import type { SpanMapper } from '@/overlay/mapping';
import type { OverlaySnapshot } from '@/overlay/types';

// The translation path asks the overlay layer two questions per request: which rules were active
// when the request started, and which mechanism may locate a match inside the translated text.
export type OverlayProvider = {
	// A null result means the layer could not answer, which the service treats as "no rules".
	snapshot: () => Promise<OverlaySnapshot | null>;
	mapper: SpanMapper;
};

// A provider with no rules: the shape the translation service runs with before the dictionary
// layer has anything to contribute.
export const NO_RULES_OVERLAY_PROVIDER: OverlayProvider = Object.freeze({
	snapshot: async () => EMPTY_SNAPSHOT,
	mapper: SENTENCE_SPANS_MAPPER,
});

// Rule tags are canonical catalog identifiers, and only the catalog resolver may relate a locale
// such as en-US to one of them, so en-US and en stay distinct unless the catalog says otherwise.
// The request path and the editing surface have to share this one rule: a row stored under another
// name is a row no translation ever consults.
export function createOverlayLanguage(
	catalog: Pick<ModelCatalogApi, 'normalizeLanguage'>,
): (tag: string) => string {
	return (tag: string): string => catalog.normalizeLanguage(tag) ?? tag;
}
