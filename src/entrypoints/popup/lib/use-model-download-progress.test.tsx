// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useModelDownloadProgress } from './use-model-download-progress';
import type { PopupBackend } from './backend';
import type { ModelOperationStatusResult } from '@/shared/messaging';

function operationStatus(
	overrides: Partial<ModelOperationStatusResult> = {},
): ModelOperationStatusResult {
	return {
		operationId: 'op-1',
		modelId: 'en-ru',
		status: 'downloading',
		downloadedBytes: 25,
		totalBytes: 100,
		...overrides,
	};
}

function backendWith(
	getOperationStatus: (operationId: string) => Promise<ModelOperationStatusResult>,
): PopupBackend {
	return { getOperationStatus: vi.fn(getOperationStatus) } as unknown as PopupBackend;
}

describe('useModelDownloadProgress', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('publishes the progress of a tracked pair and clears it when the download ends', async () => {
		let status = operationStatus();
		const backend = backendWith(async () => status);
		const { result } = renderHook(() => useModelDownloadProgress(backend));

		act(() => {
			result.current.track({
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				operations: [{ operationId: 'op-1', modelId: 'en-ru' }],
			});
		});

		await waitFor(() =>
			expect(result.current.progress).toEqual({
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				downloadedBytes: 25,
				totalBytes: 100,
				percentage: 25,
			}),
		);

		status = operationStatus({ status: 'completed' });

		await waitFor(() => expect(result.current.progress).toBeNull(), { timeout: 3000 });
	});

	it('sums the operations of a pivot route', async () => {
		const statuses: Record<string, ModelOperationStatusResult> = {
			'op-1': operationStatus({
				operationId: 'op-1',
				modelId: 'uk-en',
				downloadedBytes: 10,
				totalBytes: 20,
			}),
			'op-2': operationStatus({
				operationId: 'op-2',
				modelId: 'en-ru',
				downloadedBytes: 30,
				totalBytes: 80,
			}),
		};
		const backend = backendWith(async (operationId) => statuses[operationId]!);
		const { result } = renderHook(() => useModelDownloadProgress(backend));

		act(() => {
			result.current.track({
				sourceLanguage: 'uk',
				targetLanguage: 'ru',
				operations: [
					{ operationId: 'op-1', modelId: 'uk-en' },
					{ operationId: 'op-2', modelId: 'en-ru' },
				],
			});
		});

		await waitFor(() => expect(result.current.progress?.percentage).toBe(40));
		expect(result.current.progress).toMatchObject({
			sourceLanguage: 'uk',
			targetLanguage: 'ru',
			downloadedBytes: 40,
			totalBytes: 100,
		});
	});

	it('reports a batch of languages as one set instead of a pair', async () => {
		const statuses: Record<string, ModelOperationStatusResult> = {
			'op-1': operationStatus({
				operationId: 'op-1',
				modelId: 'en-ru',
				downloadedBytes: 25,
				totalBytes: 100,
			}),
			'op-2': operationStatus({
				operationId: 'op-2',
				modelId: 'en-de',
				downloadedBytes: 75,
				totalBytes: 100,
			}),
		};
		const backend = backendWith(async (operationId) => statuses[operationId]!);
		const { result } = renderHook(() => useModelDownloadProgress(backend));

		act(() => {
			result.current.trackBatch({
				languages: ['ru', 'de'],
				operations: [
					{ operationId: 'op-1', modelId: 'en-ru' },
					{ operationId: 'op-2', modelId: 'en-de' },
				],
			});
		});

		await waitFor(() => expect(result.current.progress?.percentage).toBe(50));
		expect(result.current.progress).toMatchObject({
			languages: ['ru', 'de'],
			downloadedBytes: 100,
			totalBytes: 200,
		});
	});

	it('names the whole batch when one of its downloads fails', async () => {
		const statuses: Record<string, ModelOperationStatusResult> = {
			'op-1': operationStatus({ operationId: 'op-1', status: 'failed', downloadedBytes: 0 }),
			'op-2': operationStatus({ operationId: 'op-2', status: 'completed' }),
		};
		const backend = backendWith(async (operationId) => statuses[operationId]!);
		const { result } = renderHook(() => useModelDownloadProgress(backend));

		act(() => {
			result.current.trackBatch({
				languages: ['ru', 'de'],
				operations: [
					{ operationId: 'op-1', modelId: 'en-ru' },
					{ operationId: 'op-2', modelId: 'en-de' },
				],
			});
		});

		await waitFor(() => expect(result.current.failure).not.toBeNull());
		expect(result.current.failure).toMatchObject({
			title: 'error.downloadFailedTitle',
			languages: ['ru', 'de'],
		});
	});

	it('ignores a batch with nothing to download', async () => {
		const backend = backendWith(async () => operationStatus());
		const { result } = renderHook(() => useModelDownloadProgress(backend));

		act(() => {
			result.current.trackBatch({ languages: ['ru'], operations: [] });
		});

		expect(result.current.progress).toBeNull();
		expect(backend.getOperationStatus).not.toHaveBeenCalled();
	});

	it('reports a failed download and keeps the report until it is cleared', async () => {
		const backend = backendWith(async () =>
			operationStatus({ status: 'failed', downloadedBytes: 0 }),
		);
		const { result } = renderHook(() => useModelDownloadProgress(backend));

		act(() => {
			result.current.track({
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				operations: [{ operationId: 'op-1', modelId: 'en-ru' }],
			});
		});

		await waitFor(() => expect(result.current.failure).not.toBeNull());
		expect(result.current.failure).toEqual({
			title: 'error.downloadFailedTitle',
			sourceLanguage: 'en',
			targetLanguage: 'ru',
		});
		expect(result.current.progress).toBeNull();

		act(() => result.current.clearFailure());

		expect(result.current.failure).toBeNull();
	});

	it('does not report a cancelled or interrupted download as a failure', async () => {
		const backend = backendWith(async () =>
			operationStatus({ status: 'cancelled', downloadedBytes: 0 }),
		);
		const { result } = renderHook(() => useModelDownloadProgress(backend));

		act(() => {
			result.current.track({
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				operations: [{ operationId: 'op-1', modelId: 'en-ru' }],
			});
		});

		await waitFor(() => expect(backend.getOperationStatus).toHaveBeenCalled());

		expect(result.current.failure).toBeNull();
	});

	it('drops an earlier failure when another download starts', async () => {
		const backend = backendWith(async () =>
			operationStatus({ status: 'failed', downloadedBytes: 0 }),
		);
		const { result } = renderHook(() => useModelDownloadProgress(backend));

		act(() => {
			result.current.track({
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				operations: [{ operationId: 'op-1', modelId: 'en-ru' }],
			});
		});

		await waitFor(() => expect(result.current.failure).not.toBeNull());

		act(() => {
			result.current.track({
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				operations: [{ operationId: 'op-2', modelId: 'en-ru' }],
			});
		});

		expect(result.current.failure).toBeNull();
	});

	it('reports a problem found before a download starts', async () => {
		const backend = backendWith(async () => operationStatus());
		const { result } = renderHook(() => useModelDownloadProgress(backend));

		act(() => {
			result.current.report('error.modelsAlreadyDownloaded', 'en', 'ru');
		});

		expect(result.current.failure).toEqual({
			title: 'error.modelsAlreadyDownloaded',
			sourceLanguage: 'en',
			targetLanguage: 'ru',
		});

		act(() => result.current.clearFailure());

		expect(result.current.failure).toBeNull();
	});

	it('keeps the percentage unknown while a total size is missing', async () => {
		const backend = backendWith(async () =>
			operationStatus({ totalBytes: undefined, downloadedBytes: 25 }),
		);
		const { result } = renderHook(() => useModelDownloadProgress(backend));

		act(() => {
			result.current.track({
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				operations: [{ operationId: 'op-1', modelId: 'en-ru' }],
			});
		});

		await waitFor(() => expect(result.current.progress).not.toBeNull());
		expect(result.current.progress?.percentage).toBeUndefined();
	});
});
