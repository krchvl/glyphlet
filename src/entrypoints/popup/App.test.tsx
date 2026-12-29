// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

import App from './App';
import type { PopupBackend } from './lib/backend';
import {
	createDictionaryRuleBackendStub,
	dictionaryBuiltinSetEntry,
	dictionaryRuleEntry,
	dictionaryState,
} from './lib/testing';
import { TEXT_TRANSLATION_DEBOUNCE_MS } from './lib/use-text-translation';

import type { ModelStatusChangedEvent, TranslationResult } from '@/shared/messaging';
import { PAGE_CARD_STORAGE_KEY, PAGE_OFFER_DISMISSED_STORAGE_KEY } from '@/shared/page-controls';
import { ONBOARDING_PENDING_STORAGE_KEY } from '@/shared/onboarding';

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

function createBackend(overrides: Partial<PopupBackend> = {}) {
	const pending: Array<Deferred<TranslationResult>> = [];
	const statusListeners = new Set<(event: ModelStatusChangedEvent) => void>();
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
		getDictionaryState: vi.fn(async () => dictionaryState()),
		...createDictionaryRuleBackendStub(),
		onModelStatusChanged: (listener) => {
			statusListeners.add(listener);

			return () => {
				statusListeners.delete(listener);
			};
		},

		getOperationStatus: vi.fn(),
		getPageControl: async () => ({ tabId: null, control: null }),
		getElementRules: vi.fn(async (origin: string) => ({ origin, rules: [] })),
		getElementRuleSites: vi.fn(async () => ({ sites: [] })),
		saveElementRule: vi.fn(async (origin: string, selector: string, label: string) => ({
			origin,
			rule: { id: 'rule', selector, label, enabled: true, createdAt: 0 },
			rules: [],
		})),
		toggleElementRule: vi.fn(async (origin: string) => ({ origin, rules: [] })),
		removeElementRule: vi.fn(async (origin: string) => ({ origin, rules: [] })),
		startElementPicker: vi.fn(async () => ({ started: true })),
		previewElementRule: vi.fn(async () => ({ previewing: true })),

		controlPage: async () => ({ tabId: null, control: null }),
		downloadModel: vi.fn(),
		deletePair: vi.fn(async () => ({
			deletedModelIds: [],
			keptModelIds: [],
			failedModelIds: [],
			affectedPairs: [],
		})),
		cancelPairDownload: vi.fn(async () => ({ cancelledModelIds: [] })),
		getModelInfo: vi.fn(),
		onModelDownloadCompleted: () => () => {},
		onModelDownloadFailed: () => () => {},
		destroy: vi.fn(),
		...overrides,
	};

	return { backend, pending, statusListeners };
}

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();

	fakeBrowser.runtime.getManifest = vi.fn(() => ({
		manifest_version: 3 as const,
		name: 'Glyphlet',
		version: '1.0.0',
	}));

	class ResizeObserverStub {
		observe() {}

		unobserve() {}

		disconnect() {}
	}

	window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

	function matchMediaStub(query: string): MediaQueryList {
		return {
			matches: false,
			media: query,
			onchange: null,
			addEventListener: () => {},
			removeEventListener: () => {},
			addListener: () => {},
			removeListener: () => {},
			dispatchEvent: () => false,
		} as MediaQueryList;
	}

	window.matchMedia ??= matchMediaStub as typeof window.matchMedia;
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

async function renderHydratedApp() {
	const { backend } = createBackend();

	render(<App backend={backend} />);
	await flushEffects();

	act(() => {
		vi.advanceTimersByTime(250);
	});

	return screen.getByRole('button', { name: 'Menu' });
}

describe('App text translation', () => {
	it('covers the text translator with page controls and preserves its input when hidden and reopened', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const { backend } = createBackend({
			getPageControl: async () => ({
				tabId: 7,
				control: {
					sessionId: 'document',
					origin: 'https://example.com',
					declaredLanguage: 'en',
					sourceLanguage: 'en',
					targetLanguage: 'es',
					phase: 'ready',
					message: null,
					autoEligible: true,
					autoTranslate: false,
					revoked: false,
					snapshot: {
						state: 'idle',
						sourceLanguage: null,
						targetLanguage: null,
						counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
						hasAppliedContent: false,
						hasRestorationConflicts: false,
						error: null,
					},
				},
			}),
			controlPage: vi.fn(),
		});
		render(<App backend={backend} />);
		await flushEffects();
		act(() => vi.advanceTimersByTime(250));

		const textInput = screen.getByLabelText('Text to translate');
		const textView = textInput.closest('.popup__text-content');
		const header = screen.getByRole('banner');
		expect(within(header).getByRole('button', { name: 'Hide page controls' })).toHaveFocus();
		expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
		expect(screen.queryByText('Page translation')).toBeNull();
		expect(textView).toHaveAttribute('inert');
		expect(textView).toHaveAttribute('aria-hidden', 'true');
		expect(screen.queryByRole('textbox', { name: 'Text to translate' })).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Hide page controls' }));
		expect(textView).not.toHaveAttribute('inert');
		expect(textView).not.toHaveAttribute('aria-hidden');
		fireEvent.change(textInput, { target: { value: 'Keep this text' } });
		fireEvent.click(screen.getByRole('button', { name: /Page translation/ }));

		expect(screen.getByLabelText('Text to translate')).toBe(textInput);
		expect(textInput).toHaveValue('Keep this text');
		expect(textView).toHaveAttribute('inert');
		expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
		fireEvent.click(within(header).getByRole('button', { name: 'Hide page controls' }));
		fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
		expect(screen.getByRole('dialog', { name: 'Menu' })).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Back' }));
		expect(textInput).toHaveValue('Keep this text');
		expect(backend.controlPage).not.toHaveBeenCalled();

		await browser.storage.session.remove(PAGE_CARD_STORAGE_KEY + '7:document');
	});

	it('keeps the menu action and no longer renders the pin control', async () => {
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

		expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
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

	it('reports a long-running text translation in the top island', async () => {
		const { backend, pending } = createBackend();

		render(<App backend={backend} />);
		await flushEffects();

		fireEvent.change(screen.getByLabelText('Text to translate'), {
			target: { value: 'A text long enough to take a while' },
		});

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		expect(pending).toHaveLength(1);

		await act(async () => {
			vi.advanceTimersByTime(299);
		});

		expect(screen.queryByText('Translating text')).not.toBeInTheDocument();

		await act(async () => {
			vi.advanceTimersByTime(1);
		});

		expect(screen.getByText('Translating text')).toBeInTheDocument();

		await act(async () => {
			pending[0]!.resolve(result('Hola'));
		});

		expect(screen.queryByText('Translating text')).not.toBeInTheDocument();
	});

	it('swaps the languages and trades the card texts', async () => {
		const { backend, pending } = createBackend({
			getLanguages: vi.fn(async () => ({
				languages: ['en', 'es'],
				pairs: [
					{ sourceLanguage: 'en', targetLanguage: 'es' },
					{ sourceLanguage: 'es', targetLanguage: 'en' },
				],
			})),
		});

		render(<App backend={backend} />);
		await flushEffects();

		fireEvent.change(screen.getByLabelText('Text to translate'), {
			target: { value: 'Swap me' },
		});

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await act(async () => {
			pending[0]!.resolve(result('Cámbiame'));
		});

		fireEvent.click(screen.getByRole('button', { name: 'Swap languages' }));

		expect(screen.getByLabelText('Text to translate')).toHaveValue('Cámbiame');
		expect(screen.getByText('Swap me')).toBeInTheDocument();
	});

	it('shows model download progress in the top island', async () => {
		let checkCount = 0;
		const { backend, pending } = createBackend({
			checkModel: vi.fn(async (modelId: string) => {
				checkCount += 1;

				return checkCount === 1
					? { modelId, available: false, status: 'downloading' as const, operationId: 'op-en-es' }
					: { modelId, available: true, status: 'installed' as const };
			}),
			getOperationStatus: vi.fn(async (operationId: string) => ({
				operationId,
				modelId: 'en-es',
				status: 'downloading' as const,
				downloadedBytes: 40,
				totalBytes: 100,
			})),
		});

		render(<App backend={backend} />);
		await flushEffects();

		fireEvent.change(screen.getByLabelText('Text to translate'), {
			target: { value: 'Download me' },
		});

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await act(async () => {
			pending[0]!.reject(
				Object.assign(new Error('MODEL_NOT_FOUND'), {
					code: 'MODEL_NOT_FOUND',
					message: 'Missing models.',
					retryable: false,
					details: {
						models: [{ modelId: 'en-es', status: 'downloading', operationId: 'op-en-es' }],
					},
				}),
			);
		});

		expect(screen.getByText('Downloading models')).toBeInTheDocument();
		expect(screen.getByText('English → Spanish')).toBeInTheDocument();

		await act(async () => {
			vi.advanceTimersByTime(0);
		});

		expect(screen.getByText('40%')).toBeInTheDocument();
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'active');
		expect(document.querySelector('.gl-translation-cards__download')).toBeNull();

		await act(async () => {
			vi.advanceTimersByTime(1_100);
		});

		expect(screen.queryByText('Downloading models')).not.toBeInTheDocument();
		expect(pending).toHaveLength(2);

		await act(async () => {
			pending[1]!.resolve(result('Hola'));
		});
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

		const reported = screen.getAllByText('This language pair is not available.');

		expect(reported).toHaveLength(2);
		expect(screen.getByText('Translation failed')).toBeInTheDocument();

		const status = document.querySelector('.gl-translation-cards__placeholder--error');
		expect(status?.textContent).toBe('This language pair is not available.');
		expect(status?.textContent).not.toContain('SECRET-TEXT');

		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		});

		expect(pending).toHaveLength(2);
	});
});

describe('App menu view', () => {
	function menuState() {
		return {
			open: document.querySelector('.gl-popup-menu--open') !== null,
			pushed: document.querySelector('.popup__translate--pushed') !== null,
			inert: document.querySelector('.popup__translate')?.hasAttribute('inert') ?? false,
		};
	}

	it('opens the menu as a pushed panel and morphs the toggle to Back', async () => {
		const menuButton = await renderHydratedApp();

		fireEvent.click(menuButton);

		expect(menuState()).toEqual({ open: true, pushed: true, inert: true });
		expect(screen.getByRole('button', { name: 'Back' })).toBe(menuButton);
		expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
	});

	it('closes the menu on Escape and morphs the toggle back to Menu', async () => {
		const menuButton = await renderHydratedApp();

		fireEvent.click(menuButton);

		fireEvent.keyDown(document, { key: 'Escape' });

		expect(menuState()).toEqual({ open: false, pushed: false, inert: false });
		expect(screen.getByRole('button', { name: 'Menu' })).toBe(menuButton);
	});

	it('closes the menu via the same toggle button', async () => {
		const menuButton = await renderHydratedApp();

		fireEvent.click(menuButton);
		fireEvent.click(screen.getByRole('button', { name: 'Back' }));

		expect(menuState()).toEqual({ open: false, pushed: false, inert: false });
		expect(screen.getByRole('button', { name: 'Menu' })).toBe(menuButton);
	});

	it('keeps a single menu panel across rapid toggles', async () => {
		const menuButton = await renderHydratedApp();

		fireEvent.click(menuButton);
		fireEvent.click(screen.getByRole('button', { name: 'Back' }));
		fireEvent.click(menuButton);

		expect(document.querySelectorAll('.gl-popup-menu')).toHaveLength(1);
		expect(menuState()).toEqual({ open: true, pushed: true, inert: true });

		fireEvent.keyDown(document, { key: 'Escape' });

		expect(menuState()).toEqual({ open: false, pushed: false, inert: false });
	});

	it('renders the menu content with the manifest version', async () => {
		const menuButton = await renderHydratedApp();

		fireEvent.click(menuButton);

		expect(document.querySelectorAll('.gl-popup-menu__item')).toHaveLength(7);
		expect(document.querySelectorAll('.gl-popup-menu__item-chevron')).toHaveLength(7);

		for (const title of [
			'Settings',
			'Dictionary',
			'Excluded elements',
			'Models',
			'Privacy',
			'About Glyphlet',
			'Help & Support',
		]) {
			expect(screen.getByText(title)).toBeInTheDocument();
		}

		expect(screen.getByText('Languages, models, behavior')).toBeInTheDocument();
		expect(screen.getByRole('heading', { name: 'About product' })).toBeInTheDocument();

		const settingsRow = screen.getByText('Settings').closest('button');
		expect(settingsRow).not.toHaveAttribute('aria-current');

		expect(screen.getByText('v1.0.0')).toBeInTheDocument();
		expect(screen.getByText('v1.0.0').closest('button')).toBeNull();
	});
});

describe('App menu sections', () => {
	function sectionBody(): HTMLElement {
		const container = document.querySelector<HTMLElement>('.gl-popup-sections');

		if (container === null) {
			throw new Error('The section panel is not mounted.');
		}

		return container;
	}

	function sectionState() {
		return {
			open: document.querySelector('.gl-popup-sections--open') !== null,
			menuPushed: document.querySelector('.gl-popup-menu--pushed') !== null,
			menuInert: document.querySelector('.gl-popup-menu')?.hasAttribute('inert') ?? false,
		};
	}

	async function openSection(title: string) {
		const menuButton = await renderHydratedApp();

		fireEvent.click(menuButton);
		fireEvent.click(screen.getByText(title));

		return menuButton;
	}

	it('opens a section over the pushed menu and returns via the header button', async () => {
		const menuButton = await openSection('Settings');

		expect(sectionState()).toEqual({ open: true, menuPushed: true, menuInert: true });
		expect(within(sectionBody()).getByText('Theme')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Back' })).toBe(menuButton);

		// The crossed lines stay in the X state under the crossfade, so the
		// toggle transitions from X to the arrow instead of un-crossing first.
		expect(menuButton).toHaveClass('gl-popup-header__menu-toggle--back');
		expect(menuButton).toHaveClass('gl-popup-header__menu-toggle--section');

		fireEvent.click(menuButton);

		expect(sectionState()).toEqual({ open: false, menuPushed: false, menuInert: false });
		expect(screen.getByRole('button', { name: 'Back' })).toBe(menuButton);
	});

	it('renders the static sections', async () => {
		const menuButton = await renderHydratedApp();
		const backToMenu = () => {
			fireEvent.click(screen.getByRole('button', { name: 'Back' }));
			expect(sectionState()).toEqual({ open: false, menuPushed: false, menuInert: false });
		};

		fireEvent.click(menuButton);
		fireEvent.click(screen.getByText('Dictionary'));
		await act(async () => {});
		expect(within(sectionBody()).getByText('Dictionaries')).toBeInTheDocument();
		backToMenu();

		fireEvent.click(screen.getByText('About Glyphlet'));
		const about = within(sectionBody());
		expect(about.getByText('Version')).toBeInTheDocument();
		expect(about.getByText('1.0.0')).toBeInTheDocument();
		expect(about.getByText('Project page')).toHaveAttribute('rel', 'noopener noreferrer');
		backToMenu();

		fireEvent.click(screen.getByText('Help & Support'));
		expect(within(sectionBody()).getByText('How does translation work?')).toBeInTheDocument();
	});

	it('opens a built-in dictionary and edits its words through the popup backend', async () => {
		const esRuSet = dictionaryBuiltinSetEntry({
			id: 'glyphlet.en-es.ui-phrases',
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		const { backend } = createBackend({
			...createDictionaryRuleBackendStub({ sets: [esRuSet] }),
			getDictionaryRules: vi.fn(async () => ({
				sets: [esRuSet],
				words: [
					{
						setId: esRuSet.id,
						source: 'Skip',
						target: 'Пропустить',
						overriddenBy: null,
					},
				],
				rules: [
					dictionaryRuleEntry({
						id: 'user-1',
						sourceLanguage: 'en',
						targetLanguage: 'es',
						source: 'Destinations',
						target: 'Destinos',
					}),
				],
				diagnostics: [],
				state: dictionaryState(),
			})),
		});

		render(<App backend={backend} />);
		await flushEffects();

		fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
		fireEvent.click(screen.getByText('Dictionary'));
		await act(async () => {});

		expect(backend.getDictionaryRules).toHaveBeenCalledWith('en', 'es');
		expect(screen.queryByText('Destinations')).toBeNull();
		expect(screen.queryByRole('button', { name: 'Add word' })).toBeNull();

		fireEvent.click(screen.getByText('Glyphlet Surfing').closest('button')!);
		await act(async () => {});
		expect(screen.getByText('Destinations')).toBeInTheDocument();
		expect(screen.getByText('Skip')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('switch', { name: 'Glyphlet Surfing built-in dictionary' }));
		await act(async () => {});

		expect(backend.toggleDictionarySet).toHaveBeenCalledWith(esRuSet.id, false);

		fireEvent.click(screen.getByRole('button', { name: 'Add word' }));
		const addDialog = screen.getByRole('dialog', { name: 'Add word' });
		fireEvent.change(within(addDialog).getByLabelText('Word'), {
			target: { value: 'Destinations' },
		});
		fireEvent.change(within(addDialog).getByLabelText('Translation'), {
			target: { value: 'Направления' },
		});
		fireEvent.click(within(addDialog).getByRole('button', { name: 'Save' }));
		await act(async () => {});

		expect(backend.saveDictionaryRule).toHaveBeenCalledWith({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			source: 'Destinations',
			target: 'Направления',
		});
	});

	it('opens a user dictionary and edits its words through the popup backend', async () => {
		const userDictionary = {
			id: 'dict-1',
			name: 'Product names',
			enabled: true,
			sourceLanguage: 'en',
			targetLanguage: 'es',
			words: [{ id: 'word-1', source: 'Glyphlet', target: 'Глифлет', enabled: true }],
		};
		const { backend } = createBackend({
			...createDictionaryRuleBackendStub(),
			getUserDictionaries: vi.fn(async () => ({
				dictionaries: [userDictionary],
				state: dictionaryState(),
			})),
			updateUserDictionaryWord: vi.fn(
				async (dictionaryId: string, id: string, source: string, target: string) => ({
					dictionary: {
						...userDictionary,
						id: dictionaryId,
						words: [{ id, source, target, enabled: true }],
					},
					state: dictionaryState(),
				}),
			),
		});

		render(<App backend={backend} />);
		await flushEffects();

		fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
		fireEvent.click(screen.getByText('Dictionary'));
		await act(async () => {});

		expect(screen.getByText('Dictionaries')).toBeInTheDocument();
		fireEvent.click(screen.getByText('Product names').closest('button')!);
		await act(async () => {});
		expect(screen.getByRole('button', { name: 'Edit Glyphlet' })).toBeInTheDocument();
		expect(document.querySelector('.gl-popup-sections__detail--open')).not.toBeNull();
		expect(document.querySelector('.gl-popup-sections__body--pushed')).not.toBeNull();

		fireEvent.click(screen.getByRole('button', { name: 'Edit Glyphlet' }));
		const dialog = screen.getByRole('dialog', { name: 'Edit word' });
		fireEvent.change(within(dialog).getByLabelText('Translation'), {
			target: { value: 'Глифлет App' },
		});
		fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
		await act(async () => {});

		expect(backend.updateUserDictionaryWord).toHaveBeenCalledWith(
			'dict-1',
			'word-1',
			'Glyphlet',
			'Глифлет App',
		);
		expect(screen.getByRole('button', { name: 'Edit Glyphlet' })).toBeInTheDocument();
		expect(screen.getByText('Глифлет App')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('button', { name: 'Back' }));
		await act(async () => {});

		expect(sectionState().open).toBe(true);
		expect(within(sectionBody()).getByText('Dictionaries')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Edit Glyphlet' })).toBeNull();
		expect(document.querySelector('.gl-popup-sections__detail--open')).toBeNull();
		expect(document.querySelector('.gl-popup-sections__body--pushed')).toBeNull();

		fireEvent.click(screen.getByRole('button', { name: 'Back' }));
		expect(sectionState().open).toBe(false);
	});

	it('switches the theme and persists the choice', async () => {
		await openSection('Settings');

		fireEvent.click(within(sectionBody()).getByText('Dark'));

		expect(document.documentElement.dataset.theme).toBe('dark');

		const darkCard = within(sectionBody()).getByText('Dark').closest('button');
		expect(darkCard).toHaveClass('gl-popup-section__theme-card--selected');
		expect(darkCard).toHaveAttribute('aria-pressed', 'true');

		await act(async () => {});

		await expect(fakeBrowser.storage.local.get('settings:theme')).resolves.toEqual({
			'settings:theme': 'dark',
		});

		fireEvent.click(within(sectionBody()).getByText('Light'));

		expect(document.documentElement.dataset.theme).toBe('light');
	});

	it('covers the theme change with the splash and its progress bar', async () => {
		await openSection('Settings');

		fireEvent.click(within(sectionBody()).getByText('Dark'));

		expect(document.documentElement.dataset.theme).toBe('dark');
		expect(document.querySelector('.popup__loading')).not.toBeNull();
		expect(document.querySelector('.popup__canvas-dimming')).not.toBeNull();
		expect(document.querySelector('.gl-progress-bar--determinate')).not.toBeNull();

		act(() => {
			vi.advanceTimersByTime(30);
		});

		expect(document.querySelector('.gl-progress-bar__fill')).toHaveStyle({ width: '100%' });

		act(() => {
			vi.advanceTimersByTime(600);
		});

		expect(document.querySelector('.popup__loading--fading')).not.toBeNull();
		expect(document.querySelector('.popup__canvas-dimming--fading')).not.toBeNull();

		act(() => {
			vi.advanceTimersByTime(180);
		});

		expect(document.querySelector('.popup__loading')).toBeNull();
		expect(document.querySelector('.popup__canvas-dimming')).toBeNull();
	});

	it('skips the splash when the resolved theme stays the same', async () => {
		await fakeBrowser.storage.local.set({ 'settings:theme': 'light' });

		await openSection('Settings');

		fireEvent.click(within(sectionBody()).getByText('Light'));

		expect(document.documentElement.dataset.theme).toBe('light');
		expect(document.querySelector('.popup__loading')).toBeNull();
	});

	it('falls back to the system theme when the stored value is invalid', async () => {
		await fakeBrowser.storage.local.set({ 'settings:theme': 'blue' });

		await renderHydratedApp();

		expect(document.documentElement.dataset.theme).toBe('light');
	});

	it('switches the interface language and persists the choice', async () => {
		await openSection('Settings');

		const trigger = within(sectionBody()).getByRole('button', { name: /Interface language/ });

		expect(trigger).toHaveTextContent('System');

		fireEvent.click(trigger);
		fireEvent.click(screen.getByRole('option', { name: 'Deutsch' }));

		// The splash is committed first and the locale is stored only after that
		// commit has painted, so the blocking re-render happens behind an overlay
		// that is already on screen.
		expect(document.querySelector('.popup__loading')).not.toBeNull();
		expect(within(sectionBody()).getByText('Settings')).toBeInTheDocument();

		// How long the swap blocks is not known in advance, so the language
		// splash keeps the indeterminate bar the startup splash uses.
		expect(document.querySelector('.gl-progress-bar--determinate')).toBeNull();

		act(() => {
			// Advances the frames the swap waits for before it stores the locale.
			vi.advanceTimersByTime(32);
		});

		expect(within(sectionBody()).getByText('Einstellungen')).toBeInTheDocument();
		expect(document.documentElement.lang).toBe('de');
		await expect(fakeBrowser.storage.local.get('settings:interfaceLanguage')).resolves.toEqual({
			'settings:interfaceLanguage': 'de',
		});

		await fakeBrowser.storage.local.remove('settings:interfaceLanguage');
	});

	it('confirms the language change in the island once the splash fades', async () => {
		await openSection('Settings');

		fireEvent.click(within(sectionBody()).getByRole('button', { name: /Interface language/ }));
		fireEvent.click(screen.getByRole('option', { name: 'Deutsch' }));

		act(() => {
			// The frames the swap waits for before it stores the locale.
			vi.advanceTimersByTime(32);
		});

		expect(screen.queryByText('Sprache der Oberfläche geändert')).toBeNull();

		act(() => {
			// The frames that wait for the swapped interface to paint.
			vi.advanceTimersByTime(32);
		});

		expect(screen.queryByText('Sprache der Oberfläche geändert')).toBeNull();

		act(() => {
			// The settle hold counted from that first paint.
			vi.advanceTimersByTime(80);
		});

		const island = document.querySelector('.gl-progress-island');

		// The notice appears as the splash starts fading, not after it is gone.
		expect(document.querySelector('.popup__loading')).not.toBeNull();
		expect(screen.getByText('Sprache der Oberfläche geändert')).toBeInTheDocument();
		expect(within(island as HTMLElement).getByText('Deutsch')).toBeInTheDocument();
		expect(island).toHaveAttribute('data-notice', 'true');
		expect(document.querySelector('.gl-progress-island-slot')).toHaveAttribute('data-raised');

		act(() => {
			vi.advanceTimersByTime(180);
		});

		expect(document.querySelector('.popup__loading')).toBeNull();

		act(() => {
			vi.advanceTimersByTime(2200);
		});

		// The notice leaves through the same short transition as an error.
		expect(screen.getByText('Sprache der Oberfläche geändert')).toBeInTheDocument();

		act(() => {
			vi.advanceTimersByTime(220);
		});

		expect(screen.queryByText('Sprache der Oberfläche geändert')).toBeNull();
		expect(document.querySelector('.gl-progress-island-slot')).not.toHaveAttribute('data-raised');

		await fakeBrowser.storage.local.remove('settings:interfaceLanguage');
	});

	it('lets the language confirmation be dismissed', async () => {
		await openSection('Settings');

		fireEvent.click(within(sectionBody()).getByRole('button', { name: /Interface language/ }));
		fireEvent.click(screen.getByRole('option', { name: 'Deutsch' }));

		act(() => {
			// The swap, its first paint, and the settle hold that ends the splash.
			vi.advanceTimersByTime(32 + 32 + 80);
		});

		fireEvent.click(screen.getByRole('button', { name: /ausblenden/ }));

		act(() => {
			vi.advanceTimersByTime(220);
		});

		expect(screen.queryByText('Sprache der Oberfläche geändert')).toBeNull();
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'hidden');

		await fakeBrowser.storage.local.remove('settings:interfaceLanguage');
	});

	it('skips the splash and the confirmation when the locale stays the same', async () => {
		await fakeBrowser.storage.local.set({ 'settings:interfaceLanguage': 'de' });

		try {
			const { backend } = createBackend();

			render(<App backend={backend} />);
			await flushEffects();

			act(() => {
				vi.advanceTimersByTime(250);
			});

			fireEvent.click(screen.getByRole('button', { name: 'Menü' }));
			fireEvent.click(screen.getByText('Einstellungen'));

			fireEvent.click(
				within(sectionBody()).getByRole('button', { name: /Sprache der Oberfläche/ }),
			);
			fireEvent.click(screen.getByRole('option', { name: 'Deutsch' }));

			expect(document.querySelector('.popup__loading')).toBeNull();

			act(() => {
				vi.advanceTimersByTime(600);
			});

			expect(screen.queryByText('Sprache der Oberfläche geändert')).toBeNull();
		} finally {
			await fakeBrowser.storage.local.remove('settings:interfaceLanguage');
		}
	});

	it('ends the language splash when React remounts the tree in StrictMode', async () => {
		// `main.tsx` renders inside `StrictMode`, which runs every effect as
		// mount -> cleanup -> mount. A cleanup that left the mounted flag false
		// stranded the splash, because the frame callback that ends it never ran.
		const { backend } = createBackend();

		render(
			<StrictMode>
				<App backend={backend} />
			</StrictMode>,
		);
		await flushEffects();

		act(() => {
			vi.advanceTimersByTime(250);
		});

		fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
		fireEvent.click(screen.getByText('Settings'));

		fireEvent.click(within(sectionBody()).getByRole('button', { name: /Interface language/ }));
		fireEvent.click(screen.getByRole('option', { name: 'Deutsch' }));

		expect(document.querySelector('.popup__loading')).not.toBeNull();

		act(() => {
			// The swap and the frames that wait for the re-rendered interface.
			vi.advanceTimersByTime(32 + 32);
		});

		act(() => {
			// The settle hold and the splash fade.
			vi.advanceTimersByTime(80 + 180);
		});

		expect(document.querySelector('.popup__loading')).toBeNull();
		expect(
			within(sectionBody()).getByRole('button', { name: /Sprache der Oberfläche/ }),
		).toBeInTheDocument();

		await fakeBrowser.storage.local.remove('settings:interfaceLanguage');
	});

	it('closes the interface language list before the Settings section on Escape', async () => {
		await openSection('Settings');

		fireEvent.click(within(sectionBody()).getByRole('button', { name: /Interface language/ }));

		const listbox = screen.getByRole('listbox', { name: 'Interface language' });

		fireEvent.keyDown(listbox, { key: 'Escape' });
		await act(async () => {
			vi.advanceTimersByTime(300);
		});

		expect(screen.queryByRole('listbox', { name: 'Interface language' })).toBeNull();
		expect(sectionState().open).toBe(true);

		fireEvent.keyDown(document, { key: 'Escape' });

		expect(sectionState().open).toBe(false);
	});

	it('follows the browser language while System is selected', async () => {
		const getUILanguage = vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('de');

		try {
			const { backend } = createBackend();

			render(<App backend={backend} />);
			await flushEffects();

			act(() => {
				vi.advanceTimersByTime(250);
			});

			expect(screen.getByLabelText('Zu übersetzender Text')).toBeInTheDocument();
			expect(document.documentElement.lang).toBe('de');
		} finally {
			getUILanguage.mockRestore();
		}
	});

	it('uses a stored interface language instead of the browser language', async () => {
		await fakeBrowser.storage.local.set({ 'settings:interfaceLanguage': 'fr' });
		const getUILanguage = vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('de');

		try {
			const { backend } = createBackend();

			render(<App backend={backend} />);
			await flushEffects();

			act(() => {
				vi.advanceTimersByTime(250);
			});

			expect(screen.getByLabelText('Texte à traduire')).toBeInTheDocument();
			expect(document.documentElement.lang).toBe('fr');
		} finally {
			getUILanguage.mockRestore();
			await fakeBrowser.storage.local.remove('settings:interfaceLanguage');
		}
	});

	it('clears the typed text across storage and the visible state', async () => {
		await renderHydratedApp();

		fireEvent.change(screen.getByLabelText('Text to translate'), {
			target: { value: 'SECRET-NOTE' },
		});

		await act(async () => {
			vi.advanceTimersByTime(400);
		});

		fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
		fireEvent.click(screen.getByText('Privacy'));

		const privacy = within(sectionBody());
		const clearButtons = privacy.getAllByText('Clear');

		fireEvent.click(clearButtons[1]!);
		fireEvent.click(privacy.getByText('Confirm'));

		expect(screen.getByLabelText('Text to translate')).toHaveValue('');

		await act(async () => {});

		const stored = await fakeBrowser.storage.local.get([
			'translation:sourceText',
			'translation:lastTextResult',
		]);

		expect(stored).toEqual({});
	});

	it('clears the dismissed page-offer preference with page-translation preferences', async () => {
		await fakeBrowser.storage.local.set({ [PAGE_OFFER_DISMISSED_STORAGE_KEY]: true });
		const menuButton = await renderHydratedApp();

		fireEvent.click(menuButton);
		fireEvent.click(screen.getByText('Privacy'));

		const privacy = within(sectionBody());
		fireEvent.click(privacy.getAllByText('Clear')[0]!);
		fireEvent.click(privacy.getByText('Confirm'));

		await act(async () => {});

		expect(await fakeBrowser.storage.local.get(PAGE_OFFER_DISMISSED_STORAGE_KEY)).toEqual({});
	});

	it('deletes a downloaded pair on the first click and refreshes the list', async () => {
		const installedPair = {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			ready: true,
			status: 'installed' as const,
			modelIds: ['en-es'],
			installedAt: new Date(2026, 10, 12).getTime(),
			installedBytes: 44 * 1024 * 1024,
		};
		const { backend, statusListeners } = createBackend({
			getPairStatuses: vi.fn(async () => ({ statuses: [installedPair] })),
		});

		render(<App backend={backend} />);
		await flushEffects();
		act(() => {
			vi.advanceTimersByTime(250);
		});

		fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
		fireEvent.click(screen.getByText('Models'));

		const models = within(sectionBody());
		expect(models.getByText(/English.*Spanish/)).toBeInTheDocument();
		expect(models.getByText('44 MB')).toBeInTheDocument();
		expect(models.getByText('Downloaded Nov 12, 2026')).toBeInTheDocument();

		fireEvent.click(models.getByRole('button', { name: 'Delete model' }));

		await act(async () => {});

		expect(backend.deletePair).toHaveBeenCalledWith('en', 'es', true);

		vi.mocked(backend.getPairStatuses).mockResolvedValue({ statuses: [] });
		act(() => {
			for (const listener of statusListeners) {
				listener({ modelId: 'en-es', status: 'not_installed' });
			}
		});
		await flushEffects();

		expect(models.queryByText('English → Spanish')).not.toBeInTheDocument();
	});

	it('lists a loaded pair with the Loaded meta and a delete action', async () => {
		const loadedPair = {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			ready: true,
			status: 'loaded' as const,
			modelIds: ['en-es'],
			installedAt: new Date(2026, 10, 12).getTime(),
			installedBytes: 44 * 1024 * 1024,
		};
		const { backend } = createBackend({
			getPairStatuses: vi.fn(async () => ({ statuses: [loadedPair] })),
		});

		render(<App backend={backend} />);
		await flushEffects();
		act(() => {
			vi.advanceTimersByTime(250);
		});

		fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
		fireEvent.click(screen.getByText('Models'));

		const models = within(sectionBody());
		expect(models.getByText(/English.*Spanish/)).toBeInTheDocument();
		expect(models.getByText('Ready')).toBeInTheDocument();
		expect(models.getByText('44 MB')).toBeInTheDocument();
		expect(models.getByRole('button', { name: 'Delete model' })).toBeInTheDocument();
	});

	it('opens the model detail with catalog metadata on a row click', async () => {
		const installedPair = {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			ready: true,
			status: 'installed' as const,
			modelIds: ['en-es'],
			installedAt: new Date(2026, 10, 12).getTime(),
			installedBytes: 44 * 1024 * 1024,
		};
		const { backend } = createBackend({
			getPairStatuses: vi.fn(async () => ({ statuses: [installedPair] })),
			getModelInfo: vi.fn(async () => ({
				id: 'en-es',
				revision: 'a'.repeat(64),
				name: 'English to Spanish',
				sourceLanguage: 'en',
				targetLanguage: 'es',
				architecture: 'base',
				upstreamVersion: '3.0',
				runtimeCompatibility: { modelFormatVersion: '3.0', gemmPrecision: 'int8shiftAlphaAll' },
				files: [
					{
						id: 'model.enes.intgemm.alphas.bin',
						role: 'model',
						sizeBytes: 31_561_787,
						sha256: 'b'.repeat(64),
						sources: [
							{
								provider: 'mozilla',
								url: 'https://example.com/model.zst',
								sizeBytes: 23_075_105,
								sha256: 'c'.repeat(64),
								encoding: 'zstd',
							},
						],
						provenance: { recordId: 'record-1', lastModified: 1_758_912_285_903 },
					},
				],
				license: { spdxId: 'MPL-2.0', url: 'https://www.mozilla.org/MPL/2.0/' },
			})),
			checkModel: vi.fn(async (modelId: string) => ({
				modelId,
				available: true,
				status: 'installed' as const,
				installedAt: new Date(2026, 10, 12).getTime(),
				installedBytes: 44 * 1024 * 1024,
			})),
		});

		render(<App backend={backend} />);
		await flushEffects();
		act(() => {
			vi.advanceTimersByTime(250);
		});

		fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
		fireEvent.click(screen.getByText('Models'));

		const closedDetail = document.querySelector<HTMLElement>('.gl-popup-sections__detail');

		expect(closedDetail).not.toBeNull();
		expect(closedDetail?.classList.contains('gl-popup-sections__detail--open')).toBe(false);

		fireEvent.click(within(sectionBody()).getByRole('button', { name: /English.*Spanish/ }));

		await flushEffects();

		const detail = document.querySelector<HTMLElement>('.gl-popup-sections__detail--open');

		expect(detail).not.toBeNull();

		const detailScope = within(detail!);

		expect(detailScope.getByText('English to Spanish')).toBeInTheDocument();
		expect(detailScope.getByText('en-es')).toBeInTheDocument();
		expect(detailScope.getByText('base')).toBeInTheDocument();
		expect(detailScope.getByText('MPL-2.0')).toBeInTheDocument();
		expect(detailScope.getByRole('link', { name: 'mozilla' })).toHaveAttribute(
			'href',
			'https://mozilla.github.io/translations/firefox-models/',
		);
		expect(backend.getModelInfo).toHaveBeenCalledWith('en-es');
		expect(backend.checkModel).toHaveBeenCalledWith('en-es');
	});

	it('shows a retry state when only part of the pair could be removed', async () => {
		const installedPair = {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			ready: true,
			status: 'installed' as const,
			modelIds: ['en-es'],
		};
		const { backend } = createBackend({
			getPairStatuses: vi.fn(async () => ({ statuses: [installedPair] })),
			deletePair: vi.fn(async () => ({
				deletedModelIds: [],
				keptModelIds: [],
				failedModelIds: ['m-en-es'],
				affectedPairs: [],
			})),
		});

		render(<App backend={backend} />);
		await flushEffects();
		act(() => {
			vi.advanceTimersByTime(250);
		});

		fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
		fireEvent.click(screen.getByText('Models'));

		const models = within(sectionBody());
		fireEvent.click(models.getByRole('button', { name: 'Delete model' }));

		await act(async () => {});

		expect(models.getByText("Couldn't remove all files.")).toBeInTheDocument();
		expect(models.getByRole('button', { name: 'Retry deleting model' })).toBeInTheDocument();
	});

	it('shows the pivot intermediate of a pair status', async () => {
		const { backend } = createBackend({
			getPairStatuses: vi.fn(async () => ({
				statuses: [
					{
						sourceLanguage: 'uk',
						targetLanguage: 'es',
						ready: true,
						status: 'installed' as const,
						viaLanguage: 'en',
						modelIds: ['uk-en', 'en-es'],
					},
				],
			})),
		});

		render(<App backend={backend} />);
		await flushEffects();
		act(() => {
			vi.advanceTimersByTime(250);
		});

		fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
		fireEvent.click(screen.getByText('Models'));

		expect(within(sectionBody()).getByText('via English')).toBeInTheDocument();
	});

	it('deletes shared files on the first click without showing a pair list', async () => {
		const installedPair = {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			ready: true,
			status: 'installed' as const,
			modelIds: ['en-es'],
		};
		const { backend } = createBackend({
			getPairStatuses: vi.fn(async () => ({ statuses: [installedPair] })),
			deletePair: vi.fn(async () => ({
				deletedModelIds: ['m-en-es'],
				keptModelIds: [],
				failedModelIds: [],
				affectedPairs: [],
			})),
		});

		render(<App backend={backend} />);
		await flushEffects();
		act(() => {
			vi.advanceTimersByTime(250);
		});

		fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
		fireEvent.click(screen.getByText('Models'));

		const models = within(sectionBody());
		fireEvent.click(models.getByRole('button', { name: 'Delete model' }));

		await act(async () => {});

		expect(backend.deletePair).toHaveBeenCalledWith('en', 'es', true);
		expect(models.queryByText(/Used by:/)).not.toBeInTheDocument();
	});

	it('closes exactly one layer per Escape press', async () => {
		await openSection('Privacy');

		fireEvent.keyDown(document, { key: 'Escape' });

		expect(sectionState()).toEqual({ open: false, menuPushed: false, menuInert: false });
		expect(document.querySelector('.gl-popup-menu--open')).not.toBeNull();

		fireEvent.keyDown(document, { key: 'Escape' });

		expect(document.querySelector('.gl-popup-menu--open')).toBeNull();
		expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
	});

	it('restores focus to the originating menu row when the section closes', async () => {
		await openSection('Settings');

		fireEvent.click(screen.getByRole('button', { name: 'Back' }));

		const menuItem = within(document.querySelector('.gl-popup-menu') as HTMLElement).getByText(
			'Settings',
		);

		expect(document.activeElement).toBe(menuItem.closest('button'));
	});
});

describe('App first run', () => {
	it('replaces the popup with the onboarding flow while the first run is pending', async () => {
		await browser.storage.local.set({ [ONBOARDING_PENDING_STORAGE_KEY]: true });
		const { backend } = createBackend();

		render(<App backend={backend} />);
		await flushEffects();
		act(() => vi.advanceTimersByTime(250));

		const flow = screen.getByRole('dialog', { name: 'Welcome to Glyphlet' });

		expect(flow).toBeInTheDocument();
		// The translator stays mounted behind the flow so its session survives, but
		// it is taken out of the accessibility tree and out of reach.
		expect(screen.getByRole('banner').closest('.popup')).toHaveAttribute('inert');

		await browser.storage.local.remove(ONBOARDING_PENDING_STORAGE_KEY);
	});

	it('clears the pending flag and returns to the translator when the flow finishes', async () => {
		await browser.storage.local.set({ [ONBOARDING_PENDING_STORAGE_KEY]: true });
		const { backend } = createBackend();

		render(<App backend={backend} />);
		await flushEffects();
		act(() => vi.advanceTimersByTime(250));

		for (let step = 0; step < 4; step += 1) {
			act(() => {
				fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
			});
		}

		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Start translating' }));
		});
		await flushEffects();

		expect(screen.queryByRole('heading', { name: 'Welcome to Glyphlet' })).toBeNull();
		expect(screen.getByRole('banner')).toBeInTheDocument();
		await expect(browser.storage.local.get(ONBOARDING_PENDING_STORAGE_KEY)).resolves.toEqual({});
	});

	it('leaves a returning user in the translator', async () => {
		const { backend } = createBackend();

		render(<App backend={backend} />);
		await flushEffects();
		act(() => vi.advanceTimersByTime(250));

		expect(screen.queryByRole('heading', { name: 'Welcome to Glyphlet' })).toBeNull();
		expect(screen.getByRole('banner')).toBeInTheDocument();
	});
});

describe('App element picker', () => {
	it('closes the popup window after the page picker starts', async () => {
		const close = vi.fn();

		vi.spyOn(window, 'close').mockImplementation(close);
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const { backend } = createBackend({
			getPageControl: async () => ({
				tabId: 7,
				control: {
					sessionId: 'document',
					origin: 'https://example.com',
					declaredLanguage: 'en',
					sourceLanguage: 'en',
					targetLanguage: 'es',
					phase: 'ready',
					message: null,
					autoEligible: true,
					autoTranslate: false,
					revoked: false,
					snapshot: {
						state: 'idle',
						sourceLanguage: null,
						targetLanguage: null,
						counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
						hasAppliedContent: false,
						hasRestorationConflicts: false,
						error: null,
					},
				},
			}),
			startElementPicker: vi.fn(async () => ({ started: true })),
			previewElementRule: vi.fn(async () => ({ previewing: true })),
		});

		render(<App backend={backend} />);
		await flushEffects();
		act(() => vi.advanceTimersByTime(250));

		fireEvent.click(screen.getByRole('button', { name: 'Select element' }));

		await act(async () => {});

		expect(backend.startElementPicker).toHaveBeenCalledWith(7, 'document');
		expect(close).toHaveBeenCalledTimes(1);

		await browser.storage.session.remove(PAGE_CARD_STORAGE_KEY + '7:document');
	});
});
