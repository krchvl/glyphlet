// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import App from './App';
import type { PopupBackend } from './lib/backend';
import { TEXT_TRANSLATION_DEBOUNCE_MS } from './lib/use-text-translation';

import type { TranslationResult } from '@/shared/messaging';

type Deferred<T> = {
	promise: Promise<T>;
	resolve: (value: T) => void;
	reject: (error: unknown) => void;
};

function createDeferred<T>(): Deferred<T> {
	let resolve: (value: T) => void = () => {};
	let reject: (error: unknown) => void = () => {};
	const promise = new Promise<T>((promiseResolve, promiseReject) => {
		resolve = promiseResolve;
		reject = promiseReject;
	});

	return { promise, resolve, reject };
}

function result(text: string): TranslationResult {
	return {
		translatedText: text,
		sourceLanguage: 'en',
		targetLanguage: 'es',
		route: { languages: ['en', 'es'], modelIds: ['en-es'] },
	};
}

function createBackend() {
	const pending: Array<Deferred<TranslationResult>> = [];
	const backend: PopupBackend = {
		getLanguages: vi.fn(async () => ({
			languages: ['en', 'es'],
			pairs: [{ sourceLanguage: 'en', targetLanguage: 'es' }],
		})),
		translateText: vi.fn(() => {
			const deferred = createDeferred<TranslationResult>();

			pending.push(deferred);

			return deferred.promise;
		}),
		cancelText: vi.fn(async () => ({ cancelled: true })),
		checkModel: vi.fn(),
		getPairStatuses: vi.fn(async () => ({ statuses: [] })),
		onModelStatusChanged: () => () => {},

		getOperationStatus: vi.fn(),
		startPage: vi.fn(),
		preparePage: vi.fn(),
		getPageState: vi.fn(),
		cancelPage: vi.fn(),
		restorePage: vi.fn(),
		showBanner: vi.fn(async () => ({ shown: true as const, tabId: 1 })),
		downloadModel: vi.fn(),
		onModelDownloadCompleted: () => () => {},
		onModelDownloadFailed: () => () => {},
		destroy: vi.fn(),
	};

	return { backend, pending };
}

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();

	class ResizeObserverStub {
		observe() {}

		unobserve() {}

		disconnect() {}
	}

	window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
});

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(async () => {
	cleanup();
	vi.useRealTimers();
});

async function flushEffects() {
	await act(async () => {});
}

describe('App text translation', () => {
	it('keeps the settings action and no longer renders the pin control', async () => {
		const { backend } = createBackend();

		render(<App backend={backend} />);

		expect(document.querySelector('.popup__loading')).not.toBeNull();
		expect(document.querySelector('.popup__loading--fading')).toBeNull();
		expect(screen.queryByLabelText('Text to translate')).not.toBeInTheDocument();

		await flushEffects();

		expect(document.querySelector('.popup__loading--fading')).not.toBeNull();

		act(() => {
			vi.advanceTimersByTime(250);
		});

		expect(document.querySelector('.popup__loading')).toBeNull();

		expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Pin popup' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Unpin popup' })).not.toBeInTheDocument();
	});

	it('translates typed text after the debounce and shows the result', async () => {
		const { backend, pending } = createBackend();

		render(<App backend={backend} />);
		await flushEffects();

		fireEvent.change(screen.getByLabelText('Text to translate'), {
			target: { value: 'Hello' },
		});

		expect(screen.getByText('Translating…')).toBeInTheDocument();

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		expect(pending).toHaveLength(1);

		await act(async () => {
			pending[0]!.resolve(result('Hola'));
		});

		expect(screen.getByText('Hola')).toBeInTheDocument();
		expect(screen.queryByText('Translating…')).not.toBeInTheDocument();
	});

	it('shows a human-readable error without leaking the source text and retries', async () => {
		const { backend, pending } = createBackend();

		render(<App backend={backend} />);
		await flushEffects();

		fireEvent.change(screen.getByLabelText('Text to translate'), {
			target: { value: 'SECRET-TEXT' },
		});

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await act(async () => {
			pending[0]!.reject(
				Object.assign(new Error('SECRET-TEXT failed'), {
					code: 'UNSUPPORTED_LANGUAGE_PAIR',
					message: 'SECRET-TEXT failed',
					retryable: false,
				}),
			);
		});

		expect(screen.getByText('This language pair is not available.')).toBeInTheDocument();

		const status = document.querySelector('.gl-translation-cards__placeholder--error');
		expect(status?.textContent).toBe('This language pair is not available.');
		expect(status?.textContent).not.toContain('SECRET-TEXT');

		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		});

		expect(pending).toHaveLength(2);
	});

	it('shows the temporary banner trigger and reports injection failures', async () => {
		const { backend } = createBackend();

		backend.showBanner = vi.fn(async () => ({
			shown: false as const,
			tabId: 7,
			reason: 'injection-failed' as const,
		}));

		render(<App backend={backend} />);
		await flushEffects();

		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Show page banner' }));
		});

		expect(backend.showBanner).toHaveBeenCalledTimes(1);
		expect(screen.getByRole('status')).toHaveTextContent('Page unavailable');
	});
});
