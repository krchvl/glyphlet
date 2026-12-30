import { describe, expect, it, vi } from 'vitest';

import type { CatalogPairStatus, ModelCheckResult } from '@/shared/messaging';

import type { PopupBackend } from './backend';
import { downloadLanguages } from './onboarding-downloads';

function pairStatus(
	sourceLanguage: string,
	targetLanguage: string,
	modelIds: string[],
): CatalogPairStatus {
	return {
		sourceLanguage,
		targetLanguage,
		ready: false,
		status: 'not_installed',
		modelIds,
		downloadBytes: 1024,
	};
}

function check(modelId: string, available = false): ModelCheckResult {
	return { modelId, available, status: available ? 'installed' : 'not_installed' };
}

function createBackend(
	options: {
		checks?: Record<string, ModelCheckResult>;
	} = {},
): PopupBackend {
	let sequence = 0;

	return {
		checkModel: vi.fn(async (modelId: string) => options.checks?.[modelId] ?? check(modelId)),
		downloadModel: vi.fn(async (modelId: string) => {
			sequence += 1;

			return { operationId: `op-${modelId}-${sequence}`, status: 'accepted' as const };
		}),
	} as unknown as PopupBackend;
}

describe('downloadLanguages', () => {
	it('starts both directions against English for one language', async () => {
		const backend = createBackend();

		const download = await downloadLanguages(backend, ['ru'], {
			'en>ru': pairStatus('en', 'ru', ['en-ru']),
			'ru>en': pairStatus('ru', 'en', ['ru-en']),
		});

		expect(backend.checkModel).toHaveBeenCalledWith('en-ru');
		expect(backend.checkModel).toHaveBeenCalledWith('ru-en');
		expect(download.batch).toEqual({
			languages: ['ru'],
			operations: [
				{ modelId: 'en-ru', operationId: 'op-en-ru-1' },
				{ modelId: 'ru-en', operationId: 'op-ru-en-2' },
			],
		});
		expect(download.skipped).toEqual([]);
	});

	it('skips models that are already installed', async () => {
		const backend = createBackend({
			checks: { 'en-ru': check('en-ru', true), 'ru-en': check('ru-en', true) },
		});

		const download = await downloadLanguages(backend, ['ru'], {
			'en>ru': pairStatus('en', 'ru', ['en-ru']),
			'ru>en': pairStatus('ru', 'en', ['ru-en']),
		});

		expect(backend.downloadModel).not.toHaveBeenCalled();
		expect(download.batch.operations).toEqual([]);
	});

	// Two languages can share a model through a pivot route; downloading it twice
	// would start the same operation again.
	it('downloads a shared model once', async () => {
		const backend = createBackend();

		const download = await downloadLanguages(backend, ['ru', 'uk'], {
			'en>ru': pairStatus('en', 'ru', ['en-ru']),
			'ru>en': pairStatus('ru', 'en', ['ru-en']),
			'en>uk': pairStatus('en', 'uk', ['en-ru']),
			'uk>en': pairStatus('uk', 'en', ['uk-en']),
		});

		const modelIds = download.batch.operations.map((operation) => operation.modelId);
		expect(modelIds).toEqual(['en-ru', 'ru-en', 'uk-en']);
	});

	it('reports a language the catalog has no route for', async () => {
		const backend = createBackend();

		const download = await downloadLanguages(backend, ['xx'], {});

		expect(download.skipped).toEqual(['xx']);
		expect(download.batch.operations).toEqual([]);
		expect(backend.checkModel).not.toHaveBeenCalled();
	});
});
