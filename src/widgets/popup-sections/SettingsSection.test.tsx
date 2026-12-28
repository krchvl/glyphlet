// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { SettingsSection } from './SettingsSection';

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();

	class ResizeObserverStub {
		observe() {}

		unobserve() {}

		disconnect() {}
	}

	window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
});

afterEach(() => cleanup());

function renderSettings(overrides: Partial<Parameters<typeof SettingsSection>[0]> = {}) {
	const props: Parameters<typeof SettingsSection>[0] = {
		theme: 'system',
		onThemeChange: vi.fn(),
		interfaceLanguage: 'system',
		onInterfaceLanguageChange: vi.fn(),
		defaults: { sourceLanguage: null, targetLanguage: null },
		onOpenDefaultLanguagePicker: vi.fn(),
		...overrides,
	};

	render(<SettingsSection {...props} />);

	return props;
}

describe('SettingsSection interface language', () => {
	it('shows System by default and lists every locale by its native name', async () => {
		const user = userEvent.setup();
		renderSettings();

		const trigger = screen.getByRole('button', { name: /Interface language/ });

		expect(trigger).toHaveTextContent('System');

		await user.click(trigger);

		expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
			'System',
			'English',
			'Русский',
			'Deutsch',
			'Español',
			'Français',
			'Italiano',
			'中文（中国）',
		]);
	});

	it('reports the selected locale', async () => {
		const user = userEvent.setup();
		const props = renderSettings();

		await user.click(screen.getByRole('button', { name: /Interface language/ }));
		await user.click(screen.getByRole('option', { name: 'Deutsch' }));

		expect(props.onInterfaceLanguageChange).toHaveBeenCalledWith('de');
	});

	it('shows the current explicit preference', () => {
		renderSettings({ interfaceLanguage: 'fr' });

		expect(screen.getByRole('button', { name: /Interface language/ })).toHaveTextContent(
			'Français',
		);
	});

	it('describes the trigger with the text below it', () => {
		renderSettings();

		const trigger = screen.getByRole('button', { name: /Interface language/ });
		const descriptionId = trigger.getAttribute('aria-describedby');

		expect(descriptionId).not.toBeNull();
		expect(document.getElementById(descriptionId!)).toHaveTextContent(
			'Follows your browser language',
		);
	});

	it('explains System and explicit choices differently', () => {
		const { rerender } = render(
			<SettingsSection
				theme="system"
				onThemeChange={vi.fn()}
				interfaceLanguage="system"
				onInterfaceLanguageChange={vi.fn()}
				defaults={{ sourceLanguage: null, targetLanguage: null }}
				onOpenDefaultLanguagePicker={vi.fn()}
			/>,
		);

		expect(screen.getByText('Follows your browser language')).toBeInTheDocument();

		rerender(
			<SettingsSection
				theme="system"
				onThemeChange={vi.fn()}
				interfaceLanguage="de"
				onInterfaceLanguageChange={vi.fn()}
				defaults={{ sourceLanguage: null, targetLanguage: null }}
				onOpenDefaultLanguagePicker={vi.fn()}
			/>,
		);

		expect(screen.getByText('Used for the extension interface')).toBeInTheDocument();
	});

	it('selects an option with the keyboard', async () => {
		const user = userEvent.setup();
		const props = renderSettings();

		await user.click(screen.getByRole('button', { name: /Interface language/ }));
		await user.keyboard('{ArrowDown}{Enter}');

		expect(props.onInterfaceLanguageChange).toHaveBeenCalledWith('en');
	});
});
