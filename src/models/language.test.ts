import { describe, expect, it } from 'vitest';

import { normalizeLanguageTag, resolveCatalogLanguage } from './language';

describe('normalizeLanguageTag', () => {
	it('canonicalizes case variants', () => {
		expect(normalizeLanguageTag('en-US')).toBe('en-us');
		expect(normalizeLanguageTag('EN')).toBe('en');
		expect(normalizeLanguageTag('zh-Hans')).toBe('zh-hans');
		expect(normalizeLanguageTag('de-DE')).toBe('de-de');
	});

	it('returns undefined for malformed tags', () => {
		expect(normalizeLanguageTag('')).toBeUndefined();
		expect(normalizeLanguageTag('en_')).toBeUndefined();
		expect(normalizeLanguageTag('-en')).toBeUndefined();
		expect(normalizeLanguageTag('!')).toBeUndefined();
	});
});

describe('resolveCatalogLanguage', () => {
	const supported = ['en', 'es', 'pt', 'zh-hant'];

	it('matches an exact catalog language', () => {
		expect(resolveCatalogLanguage('es', supported)).toBe('es');
		expect(resolveCatalogLanguage('ES', supported)).toBe('es');
	});

	it('falls back to the primary subtag when it exists in the catalog', () => {
		expect(resolveCatalogLanguage('pt-BR', supported)).toBe('pt');
		expect(resolveCatalogLanguage('es-419', supported)).toBe('es');
	});

	it('does not treat variants as interchangeable implicitly', () => {
		expect(resolveCatalogLanguage('zh-hans', supported)).toBeUndefined();
	});

	it('rejects malformed variant subtags', () => {
		expect(normalizeLanguageTag('en-GB-oed')).toBeUndefined();
	});

	it('returns undefined for unknown languages', () => {
		expect(resolveCatalogLanguage('de', supported)).toBeUndefined();
	});

	it('returns undefined for malformed tags', () => {
		expect(resolveCatalogLanguage('', supported)).toBeUndefined();
		expect(resolveCatalogLanguage('!', supported)).toBeUndefined();
	});

	it('normalizes the catalog language list itself', () => {
		expect(resolveCatalogLanguage('en', ['EN', 'es'])).toBe('en');
	});
});
