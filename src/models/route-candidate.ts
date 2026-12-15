import type { TranslationRoute } from '@/shared/messaging/messages';

import { normalizeLanguageTag } from './language';
import type { ModelCatalogEntry } from './types';

export type RouteLeg = {
	readonly sourceLanguage: string;
	readonly targetLanguage: string;
	readonly model: ModelCatalogEntry;
};

export type RouteCandidate = {
	readonly kind: 'direct' | 'pivot';
	readonly legs: readonly RouteLeg[];
};

export function createRouteCandidate(
	kind: RouteCandidate['kind'],
	legs: readonly RouteLeg[],
): RouteCandidate {
	const expectedLegs = kind === 'direct' ? 1 : 2;
	if (legs.length !== expectedLegs) {
		throw new Error(`A ${kind} route requires exactly ${expectedLegs} leg(s).`);
	}

	for (const [index, leg] of legs.entries()) {
		assertLegDirection(leg);

		const previous = legs[index - 1];
		if (previous === undefined) {
			continue;
		}

		assertSameLanguage(
			previous.targetLanguage,
			leg.sourceLanguage,
			'Pivot legs are not contiguous.',
		);
	}

	const first = legs[0]!;
	const last = legs.at(-1)!;

	if (kind === 'pivot') {
		const ids = legs.map((leg) => leg.model.id);
		if (new Set(ids).size !== ids.length) {
			throw new Error('A pivot route must not reuse the same model.');
		}
	}

	assertDifferentLanguage(
		first.sourceLanguage,
		last.targetLanguage,
		'A route must change language.',
	);

	return Object.freeze({
		kind,
		legs: Object.freeze(legs.map((leg) => Object.freeze(leg))),
	});
}

export function candidateModelIds(candidate: RouteCandidate): string[] {
	return candidate.legs.map((leg) => leg.model.id);
}

export function candidateModels(candidate: RouteCandidate): ModelCatalogEntry[] {
	return candidate.legs.map((leg) => leg.model);
}

export function candidateLanguages(candidate: RouteCandidate): string[] {
	const first = candidate.legs[0]!;
	return [first.sourceLanguage, ...candidate.legs.map((leg) => leg.targetLanguage)];
}

export function candidateRoute(candidate: RouteCandidate): TranslationRoute {
	return {
		languages: candidateLanguages(candidate),
		modelIds: candidateModelIds(candidate),
	};
}

export function assertRouteCandidate(candidate: RouteCandidate): void {
	const rebuilt = createRouteCandidate(candidate.kind, candidate.legs);
	if (candidateModelIds(candidate).join('\0') !== candidateModelIds(rebuilt).join('\0')) {
		throw new Error('Route candidate model ids do not match its legs.');
	}
}

function assertLegDirection(leg: RouteLeg): void {
	assertSameLanguage(
		leg.sourceLanguage,
		leg.model.sourceLanguage,
		'Leg source does not match its model.',
	);
	assertSameLanguage(
		leg.targetLanguage,
		leg.model.targetLanguage,
		'Leg target does not match its model.',
	);
	assertDifferentLanguage(leg.sourceLanguage, leg.targetLanguage, 'A leg must change language.');
}

function assertSameLanguage(left: string, right: string, message: string): void {
	const normalizedLeft = normalizeLanguageTag(left);
	const normalizedRight = normalizeLanguageTag(right);

	if (normalizedLeft === undefined || normalizedLeft !== normalizedRight) {
		throw new Error(`${message} ("${left}" vs "${right}").`);
	}
}

function assertDifferentLanguage(left: string, right: string, message: string): void {
	const normalizedLeft = normalizeLanguageTag(left);
	const normalizedRight = normalizeLanguageTag(right);

	if (normalizedLeft === undefined || normalizedLeft === normalizedRight) {
		throw new Error(`${message} ("${left}" vs "${right}").`);
	}
}
