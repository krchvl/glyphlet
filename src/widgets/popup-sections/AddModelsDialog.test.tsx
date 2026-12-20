// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AddModelsDialog } from './AddModelsDialog';
import type { ModelDownloadStart } from './AddModelsDialog';
import type { CatalogPairStatus, ModelCheckResult, ModelDownloadResult } from '@/shared/messaging';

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
	defaultTargetLanguage?: string | null;
}) {
	const pairStatuses = Object.fromEntries(
		options.statuses.map((status) => [`${status.sourceLanguage}>${status.targetLanguage}`, status]),
	);

	const dialogElement = (open: boolean, defaultTargetLanguage: string | null) => (
		<AddModelsDialog
			open={open}
			pairStatuses={pairStatuses}
			languageOptions={LANGUAGE_OPTIONS}
			defaultTargetLanguage={defaultTargetLanguage}
			checkModel={options.checkModel}
			downloadModel={options.downloadModel}
			onDownloadsStarted={options.onDownloadsStarted ?? vi.fn()}
			onStarted={options.onStarted ?? vi.fn()}
			onClose={options.onClose ?? vi.fn()}
		/>
	);

	const { rerender } = render(dialogElement(true, options.defaultTargetLanguage ?? null));

	return {
		reopenWith(defaultTargetLanguage: string | null) {
			rerender(dialogElement(false, options.defaultTargetLanguage ?? null));
			rerender(dialogElement(true, defaultTargetLanguage));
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
			defaultTargetLanguage: 'ru',
		});

		const dialog = screen.getByRole('dialog', { name: 'Add models' });

		expect(within(dialog).getByRole('button', { name: 'Russian' })).toBeInTheDocument();
		expect(within(dialog).getByRole('button', { name: 'Download' })).toBeDisabled();

		fireEvent.click(within(dialog).getByRole('button', { name: 'Source language' }));
		await pickLanguage('Choose model source language', 'English');
		fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));

		await waitFor(() => expect(downloadModel).toHaveBeenCalledWith('en-ru'));
	});

	it('presets the default target again on every reopen', () => {
		const { reopenWith } = renderDialog({
			statuses: [pairStatus()],
			checkModel: vi.fn(),
			downloadModel: vi.fn(),
			defaultTargetLanguage: null,
		});
		const dialog = () => screen.getByRole('dialog', { name: 'Add models' });

		expect(within(dialog()).getByRole('button', { name: 'Target language' })).toBeInTheDocument();

		reopenWith('ru');

		expect(within(dialog()).getByRole('button', { name: 'Russian' })).toBeInTheDocument();

		reopenWith(null);

		expect(within(dialog()).getByRole('button', { name: 'Target language' })).toBeInTheDocument();
	});

	it('leaves the target empty when the default is not an available language', () => {
		renderDialog({
			statuses: [pairStatus()],
			checkModel: vi.fn(),
			downloadModel: vi.fn(),
			defaultTargetLanguage: 'fr',
		});

		const dialog = screen.getByRole('dialog', { name: 'Add models' });

		expect(within(dialog).getByRole('button', { name: 'Target language' })).toBeInTheDocument();
		expect(within(dialog).getByRole('button', { name: 'Download' })).toBeDisabled();
	});

	it('does not download models that are already installed', async () => {
		const checkModel = vi.fn(async (modelId: string) => ({
			modelId,
			available: true,
			status: 'installed' as const,
		}));
		const downloadModel = vi.fn();

		renderDialog({ statuses: [pairStatus()], checkModel, downloadModel });

		const dialog = screen.getByRole('dialog', { name: 'Add models' });

		await choosePair(dialog);
		fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));

		expect(
			await within(dialog).findByText('These models are already downloaded.'),
		).toBeInTheDocument();
		expect(downloadModel).not.toHaveBeenCalled();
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
