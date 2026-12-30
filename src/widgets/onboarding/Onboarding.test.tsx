// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '@/shared/i18n/provider';
import { createUiTranslator } from '@/shared/i18n/translator';
import type { CatalogPairStatus } from '@/shared/messaging';

import { Onboarding } from './Onboarding';
import type { OnboardingProps } from './Onboarding';

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();
	Element.prototype.scrollTo = vi.fn();

	class ResizeObserverStub {
		observe() {}

		unobserve() {}

		disconnect() {}
	}

	window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
});

afterEach(() => {
	cleanup();
});

function pairStatus(overrides: Partial<CatalogPairStatus>): CatalogPairStatus {
	return {
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		ready: false,
		status: 'not_installed',
		modelIds: [`${overrides.sourceLanguage}-${overrides.targetLanguage}`],
		downloadBytes: 10 * 1024 * 1024,
		...overrides,
	};
}

function renderOnboarding(overrides: Partial<OnboardingProps> = {}) {
	const props: OnboardingProps = {
		interfaceLanguage: 'system',
		theme: 'system',
		onInterfaceLanguageChange: vi.fn(),
		onThemeChange: vi.fn(),
		pairStatuses: {
			'en>ru': pairStatus({ sourceLanguage: 'en', targetLanguage: 'ru' }),
			'ru>en': pairStatus({ sourceLanguage: 'ru', targetLanguage: 'en' }),
		},
		languageCodes: ['en', 'ru', 'uk', 'de'],
		downloadLanguages: vi.fn(async () => ({
			batch: { languages: [], operations: [] },
			skipped: [],
		})),
		onDownloadStarted: vi.fn(),
		onComplete: vi.fn(),
		...overrides,
	};

	render(
		<I18nProvider translator={createUiTranslator('en')}>
			<Onboarding {...props} />
		</I18nProvider>,
	);

	return props;
}

function continueButton() {
	return screen.getByRole('button', { name: 'Continue' });
}

describe('Onboarding', () => {
	it('walks every step and finishes with the final button', async () => {
		const props = renderOnboarding();

		expect(screen.getByRole('heading', { name: 'Welcome to Glyphlet' })).toBeInTheDocument();

		act(() => {
			fireEvent.click(continueButton());
		});

		expect(screen.getByRole('heading', { name: 'Choose your language' })).toBeInTheDocument();

		act(() => {
			fireEvent.click(continueButton());
		});

		expect(screen.getByRole('heading', { name: 'Choose a theme' })).toBeInTheDocument();

		act(() => {
			fireEvent.click(continueButton());
		});

		expect(screen.getByRole('heading', { name: 'Add translation languages' })).toBeInTheDocument();

		act(() => {
			fireEvent.click(continueButton());
		});

		expect(screen.getByRole('heading', { name: 'You’re all set' })).toBeInTheDocument();

		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Start translating' }));
		});

		expect(props.onComplete).toHaveBeenCalledTimes(1);
		// The interface language was left at System, so no starter language was
		// preselected and nothing is downloaded.
		expect(props.downloadLanguages).not.toHaveBeenCalled();
		expect(props.onDownloadStarted).not.toHaveBeenCalled();
	});

	it('applies the interface language and theme as they are picked', async () => {
		const props = renderOnboarding();

		act(() => {
			fireEvent.click(continueButton());
		});

		act(() => {
			fireEvent.click(screen.getByRole('radio', { name: 'Русский' }));
		});

		expect(props.onInterfaceLanguageChange).toHaveBeenCalledWith('ru');

		act(() => {
			fireEvent.click(continueButton());
		});

		act(() => {
			fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
		});

		expect(props.onThemeChange).toHaveBeenCalledWith('dark');
	});

	it('preselects the interface language as the first pack language', async () => {
		renderOnboarding({ interfaceLanguage: 'ru' });

		act(() => {
			fireEvent.click(continueButton());
		});

		act(() => {
			fireEvent.click(continueButton());
		});

		act(() => {
			fireEvent.click(continueButton());
		});

		expect(screen.getByRole('button', { name: /Русский/ })).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByRole('button', { name: /Deutsch/ })).toHaveAttribute(
			'aria-pressed',
			'false',
		);
	});

	it('downloads the selected languages when the flow finishes', async () => {
		const props = renderOnboarding({ interfaceLanguage: 'ru' });

		act(() => {
			fireEvent.click(continueButton());
		});
		act(() => {
			fireEvent.click(continueButton());
		});
		act(() => {
			fireEvent.click(continueButton());
		});

		act(() => {
			fireEvent.click(screen.getByRole('button', { name: /Deutsch/ }));
		});
		act(() => {
			fireEvent.click(continueButton());
		});

		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Start translating' }));
		});

		expect(props.downloadLanguages).toHaveBeenCalledWith(['ru', 'de']);
	});

	it('reports a started download and finishes even when the pack fails', async () => {
		const downloadLanguages = vi.fn(async () => {
			throw new Error('offline');
		});
		const props = renderOnboarding({ interfaceLanguage: 'ru', downloadLanguages });

		act(() => {
			fireEvent.click(continueButton());
		});
		act(() => {
			fireEvent.click(continueButton());
		});
		act(() => {
			fireEvent.click(continueButton());
		});
		act(() => {
			fireEvent.click(continueButton());
		});

		await act(async () => {
			fireEvent.click(screen.getByRole('button', { name: 'Start translating' }));
		});

		// The flow is not a gate: a download that cannot start still ends it, and
		// the models stay reachable from the Models section.
		await waitFor(() => expect(props.onComplete).toHaveBeenCalledTimes(1));
		expect(props.onDownloadStarted).not.toHaveBeenCalled();
	});

	it('adds a picked language as a selected tile in the same grid', async () => {
		const user = userEvent.setup();
		renderOnboarding();

		act(() => {
			fireEvent.click(continueButton());
		});
		act(() => {
			fireEvent.click(continueButton());
		});
		act(() => {
			fireEvent.click(continueButton());
		});

		await user.click(screen.getByRole('button', { name: 'Add another language' }));
		await user.click(screen.getByRole('option', { name: 'Ukrainian' }));

		expect(screen.getByRole('button', { name: /Українська/ })).toHaveAttribute(
			'aria-pressed',
			'true',
		);

		await user.click(screen.getByRole('button', { name: /Українська/ }));

		expect(screen.queryByRole('button', { name: /Українська/ })).not.toBeInTheDocument();
	});

	it('lights the illustration bars of the selected languages only', async () => {
		const user = userEvent.setup();
		renderOnboarding();

		act(() => {
			fireEvent.click(continueButton());
		});
		act(() => {
			fireEvent.click(continueButton());
		});
		act(() => {
			fireEvent.click(continueButton());
		});

		const bars = () => document.querySelectorAll('.gl-onboarding__segment');
		const activeBars = () => document.querySelectorAll('.gl-onboarding__segment--active');

		expect(bars()).toHaveLength(7);
		expect(activeBars()).toHaveLength(0);

		await user.click(screen.getByRole('button', { name: /Deutsch/ }));
		await user.click(screen.getByRole('button', { name: /Français/ }));

		expect(activeBars()).toHaveLength(2);

		await user.click(screen.getByRole('button', { name: /Deutsch/ }));

		expect(activeBars()).toHaveLength(1);

		await user.click(screen.getByRole('button', { name: 'Add another language' }));
		await user.click(screen.getByRole('option', { name: 'Ukrainian' }));

		expect(bars()).toHaveLength(8);
		expect(activeBars()).toHaveLength(2);
	});

	it('skips the flow from the welcome step with no downloads', async () => {
		const props = renderOnboarding();

		act(() => {
			fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
		});

		expect(props.onComplete).toHaveBeenCalledTimes(1);
		expect(props.downloadLanguages).not.toHaveBeenCalled();
		expect(props.onDownloadStarted).not.toHaveBeenCalled();
		expect(props.onInterfaceLanguageChange).not.toHaveBeenCalled();
		expect(props.onThemeChange).not.toHaveBeenCalled();
	});

	it('goes back to a previous step without losing the answer', async () => {
		const props = renderOnboarding();

		act(() => {
			fireEvent.click(continueButton());
		});
		act(() => {
			fireEvent.click(screen.getByRole('radio', { name: 'Deutsch' }));
		});
		act(() => {
			fireEvent.click(screen.getByRole('button', { name: 'Back' }));
		});

		expect(screen.getByRole('heading', { name: 'Welcome to Glyphlet' })).toBeInTheDocument();
		expect(props.onInterfaceLanguageChange).toHaveBeenCalledWith('de');
	});
});
