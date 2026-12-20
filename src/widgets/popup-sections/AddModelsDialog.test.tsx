// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AddModelsDialog } from './AddModelsDialog';
import type { ModelDownloadStart } from './AddModelsDialog';
import type { CatalogPairStatus, ModelCheckResult, ModelDownloadResult } from '@/shared/messaging';
import type { DefaultLanguages } from '@/shared/settings';

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();
	Element.prototype.scrollTo = vi.fn();

	class ResizeObserverStub {
		observe() {}

		unobserve() {}

		disconnect() {}
	}

	window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

	Object.defineProperty(HTMLElement.prototype, 'innerText', {
		get() {
			return this.textContent;
		},
		configurable: true,
	});
});

const LANGUAGE_OPTIONS = [
	{ value: 'en', label: 'English' },
	{ value: 'ru', label: 'Russian' },
];

function pairStatus(overrides: Partial<CatalogPairStatus> = {}): CatalogPairStatus {
	return {
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		ready: false,
		status: 'not_installed',
		modelIds: ['en-ru'],
		...overrides,
	};
}

function renderDialog(options: {
	statuses: CatalogPairStatus[];
	checkModel: (modelId: string) => Promise<ModelCheckResult>;
	downloadModel: (modelId: string) => Promise<ModelDownloadResult>;
	onDownloadsStarted?: (download: ModelDownloadStart) => void;
	onStarted?: () => void;
	onClose?: () => void;
	onAlreadyDownloaded?: (sourceLanguage: string, targetLanguage: string) => void;
	defaults?: DefaultLanguages;
}) {
	const pairStatuses = Object.fromEntries(
		options.statuses.map((status) => [`${status.sourceLanguage}>${status.targetLanguage}`, status]),
	);

	const dialogElement = (open: boolean, defaults: DefaultLanguages) => (
		<AddModelsDialog
			open={open}
			pairStatuses={pairStatuses}
			languageOptions={LANGUAGE_OPTIONS}
			defaults={defaults}
			checkModel={options.checkModel}
			downloadModel={options.downloadModel}
			onDownloadsStarted={options.onDownloadsStarted ?? vi.fn()}
			onStarted={options.onStarted ?? vi.fn()}
			onAlreadyDownloaded={options.onAlreadyDownloaded ?? vi.fn()}
			onClose={options.onClose ?? vi.fn()}
		/>
	);

	const { rerender } = render(
		dialogElement(true, options.defaults ?? { sourceLanguage: null, targetLanguage: null }),
	);

	return {
		reopenWith(defaults: DefaultLanguages) {
			rerender(
				dialogElement(false, options.defaults ?? { sourceLanguage: null, targetLanguage: null }),
			);
			rerender(dialogElement(true, defaults));
		},
	};
}

async function pickLanguage(dialogLabel: string, optionLabel: string) {
	const user = userEvent.setup();
	const dialog = screen.getByRole('dialog', { name: dialogLabel });

	await user.click(within(dialog).getByRole('option', { name: optionLabel }));
}

async function choosePair(dialog: HTMLElement) {
	fireEvent.click(within(dialog).getByRole('button', { name: 'Source language' }));
	await pickLanguage('Choose model source language', 'English');

	fireEvent.click(within(dialog).getByRole('button', { name: 'Target language' }));
	await pickLanguage('Choose model target language', 'Russian');
}

describe('AddModelsDialog', () => {
	afterEach(() => cleanup());

	it('downloads only the missing models of the chosen pair', async () => {
		const checkModel = vi.fn(async (modelId: string) => ({
			modelId,
			available: false,
			status: 'not_installed' as const,
		}));
		const downloadModel = vi.fn(async (modelId: string) => ({
			operationId: `op-${modelId}`,
			status: 'accepted' as const,
		}));
		const onDownloadsStarted = vi.fn();
		const onStarted = vi.fn();
		const onClose = vi.fn();

		renderDialog({
			statuses: [pairStatus()],
			checkModel,
			downloadModel,
			onDownloadsStarted,
			onStarted,
			onClose,
		});

		const dialog = screen.getByRole('dialog', { name: 'Add models' });

		await choosePair(dialog);
		fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));

		await waitFor(() => expect(downloadModel).toHaveBeenCalledWith('en-ru'));

		expect(checkModel).toHaveBeenCalledWith('en-ru');
		expect(onDownloadsStarted).toHaveBeenCalledWith({
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			operations: [{ modelId: 'en-ru', operationId: 'op-en-ru' }],
		});
		expect(onStarted).toHaveBeenCalledTimes(1);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('presets the default target language', async () => {
		const checkModel = vi.fn(async (modelId: string) => ({
			modelId,
			available: false,
			status: 'not_installed' as const,
		}));
		const downloadModel = vi.fn(async (modelId: string) => ({
			operationId: `op-${modelId}`,
			status: 'accepted' as const,
		}));

		renderDialog({
			statuses: [pairStatus()],
			checkModel,
			downloadModel,
			defaults: { sourceLanguage: 'en', targetLanguage: 'ru' },
		});

		const dialog = screen.getByRole('dialog', { name: 'Add models' });

		expect(within(dialog).getByRole('button', { name: 'English' })).toBeInTheDocument();
		expect(within(dialog).getByRole('button', { name: 'Russian' })).toBeInTheDocument();
		expect(within(dialog).getByRole('button', { name: 'Download' })).toBeEnabled();

		fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));

		await waitFor(() => expect(downloadModel).toHaveBeenCalledWith('en-ru'));
	});

	it('presets the default target again on every reopen', () => {
		const { reopenWith } = renderDialog({
			statuses: [pairStatus()],
			checkModel: vi.fn(),
			downloadModel: vi.fn(),
			defaults: { sourceLanguage: null, targetLanguage: null },
		});
		const dialog = () => screen.getByRole('dialog', { name: 'Add models' });

		expect(within(dialog()).getByRole('button', { name: 'Target language' })).toBeInTheDocument();

		reopenWith({ sourceLanguage: null, targetLanguage: 'ru' });

		expect(within(dialog()).getByRole('button', { name: 'Russian' })).toBeInTheDocument();

		reopenWith({ sourceLanguage: null, targetLanguage: null });

		expect(within(dialog()).getByRole('button', { name: 'Target language' })).toBeInTheDocument();
	});

	it('presets only the target when the defaults name the same language', () => {
		renderDialog({
			statuses: [pairStatus()],
			checkModel: vi.fn(),
			downloadModel: vi.fn(),
			defaults: { sourceLanguage: 'ru', targetLanguage: 'ru' },
		});

		const dialog = screen.getByRole('dialog', { name: 'Add models' });

		expect(within(dialog).getByRole('button', { name: 'Source language' })).toBeInTheDocument();
		expect(within(dialog).getByRole('button', { name: 'Russian' })).toBeInTheDocument();
	});

	it('leaves the target empty when the default is not an available language', () => {
		renderDialog({
			statuses: [pairStatus()],
			checkModel: vi.fn(),
			downloadModel: vi.fn(),
			defaults: { sourceLanguage: null, targetLanguage: 'fr' },
		});

		const dialog = screen.getByRole('dialog', { name: 'Add models' });

		expect(within(dialog).getByRole('button', { name: 'Target language' })).toBeInTheDocument();
		expect(within(dialog).getByRole('button', { name: 'Download' })).toBeDisabled();
	});

	it('reports already downloaded models through the island instead of an inline message', async () => {
		const checkModel = vi.fn(async (modelId: string) => ({
			modelId,
			available: true,
			status: 'installed' as const,
		}));
		const downloadModel = vi.fn();
		const onAlreadyDownloaded = vi.fn();
		const onClose = vi.fn();

		renderDialog({
			statuses: [pairStatus()],
			checkModel,
			downloadModel,
			onAlreadyDownloaded,
			onClose,
		});

		const dialog = screen.getByRole('dialog', { name: 'Add models' });

		await choosePair(dialog);
		fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));

		await waitFor(() => expect(onAlreadyDownloaded).toHaveBeenCalledWith('en', 'ru'));

		expect(onClose).toHaveBeenCalledTimes(1);
		expect(downloadModel).not.toHaveBeenCalled();
		expect(screen.queryByText('These models are already downloaded.')).not.toBeInTheDocument();
	});

	it('reports a pair that has no executable route', async () => {
		const checkModel = vi.fn();
		const downloadModel = vi.fn();

		renderDialog({ statuses: [], checkModel, downloadModel });

		const dialog = screen.getByRole('dialog', { name: 'Add models' });

		await choosePair(dialog);
		fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));

		expect(
			await within(dialog).findByText('This language pair is not available.'),
		).toBeInTheDocument();
		expect(checkModel).not.toHaveBeenCalled();
	});
});
