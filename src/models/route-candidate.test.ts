import { describe, expect, it } from 'vitest';

import {
	candidateLanguages,
	candidateModelIds,
	candidateRoute,
	createRouteCandidate,
} from './route-candidate';
import { assertRouteCandidate } from './testing';
import type { ModelCatalogEntry } from './types';

function entry(id: string, sourceLanguage?: string, targetLanguage?: string): ModelCatalogEntry {
	const [source = '', target = ''] = id.split('-');

	return {
		id,
		revision: `${id}-revision`,
		name: id,
		sourceLanguage: sourceLanguage ?? source,
		targetLanguage: targetLanguage ?? target,
		architecture: 'base-memory',
		upstreamVersion: '3.0',
		runtimeCompatibility: { modelFormatVersion: '3.0', gemmPrecision: 'int8shiftAlphaAll' },
		files: [],
		license: { spdxId: 'MPL-2.0', url: 'https://www.mozilla.org/MPL/2.0/' },
	};
}

describe('createRouteCandidate', () => {
	it('builds a direct candidate and derives its route', () => {
		const candidate = createRouteCandidate('direct', [
			{ sourceLanguage: 'en', targetLanguage: 'es', model: entry('en-es') },
		]);

		expect(candidateModelIds(candidate)).toEqual(['en-es']);
		expect(candidateLanguages(candidate)).toEqual(['en', 'es']);
		expect(candidateRoute(candidate)).toEqual({ languages: ['en', 'es'], modelIds: ['en-es'] });
	});

	it('builds an ordered pivot candidate', () => {
		const candidate = createRouteCandidate('pivot', [
			{ sourceLanguage: 'uk', targetLanguage: 'en', model: entry('uk-en') },
			{ sourceLanguage: 'en', targetLanguage: 'es', model: entry('en-es') },
		]);

		expect(candidateRoute(candidate)).toEqual({
			languages: ['uk', 'en', 'es'],
			modelIds: ['uk-en', 'en-es'],
		});
	});

	it('compares directions on canonical language tags', () => {
		const candidate = createRouteCandidate('pivot', [
			{ sourceLanguage: 'UK', targetLanguage: 'EN', model: entry('uk-en', 'uk', 'en') },
			{ sourceLanguage: 'en', targetLanguage: 'es', model: entry('en-es') },
		]);

		expect(candidateModelIds(candidate)).toEqual(['uk-en', 'en-es']);
	});

	it('freezes the candidate', () => {
		const candidate = createRouteCandidate('direct', [
			{ sourceLanguage: 'en', targetLanguage: 'es', model: entry('en-es') },
		]);

		expect(Object.isFrozen(candidate)).toBe(true);
		expect(Object.isFrozen(candidate.legs)).toBe(true);
		expect(Object.isFrozen(candidate.legs[0])).toBe(true);
	});

	it('rejects the wrong number of legs', () => {
		expect(() =>
			createRouteCandidate('direct', [
				{ sourceLanguage: 'uk', targetLanguage: 'en', model: entry('uk-en') },
				{ sourceLanguage: 'en', targetLanguage: 'es', model: entry('en-es') },
			]),
		).toThrow('exactly 1');

		expect(() =>
			createRouteCandidate('pivot', [
				{ sourceLanguage: 'uk', targetLanguage: 'en', model: entry('uk-en') },
			]),
		).toThrow('exactly 2');
	});

	it('rejects a model whose direction does not match the leg', () => {
		expect(() =>
			createRouteCandidate('direct', [
				{ sourceLanguage: 'en', targetLanguage: 'es', model: entry('es-en') },
			]),
		).toThrow('does not match');
	});

	it('rejects non-contiguous pivot legs', () => {
		expect(() =>
			createRouteCandidate('pivot', [
				{ sourceLanguage: 'uk', targetLanguage: 'en', model: entry('uk-en') },
				{ sourceLanguage: 'de', targetLanguage: 'es', model: entry('de-es') },
			]),
		).toThrow('not contiguous');
	});

	it('rejects a pivot that reuses one model', () => {
		expect(() =>
			createRouteCandidate('pivot', [
				{ sourceLanguage: 'en', targetLanguage: 'es', model: entry('en-es') },
				{ sourceLanguage: 'es', targetLanguage: 'en', model: entry('en-es', 'es', 'en') },
			]),
		).toThrow('reuse');
	});

	it('rejects a route that does not change language', () => {
		expect(() =>
			createRouteCandidate('direct', [
				{ sourceLanguage: 'en', targetLanguage: 'en', model: entry('en-en') },
			]),
		).toThrow('change language');
	});
});

describe('assertRouteCandidate', () => {
	it('accepts a candidate built by the factory', () => {
		const candidate = createRouteCandidate('direct', [
			{ sourceLanguage: 'en', targetLanguage: 'es', model: entry('en-es') },
		]);

		expect(() => assertRouteCandidate(candidate)).not.toThrow();
	});
});
