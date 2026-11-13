// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';

import { TranslationCards } from './TranslationCards';

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();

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

describe('TranslationCards', () => {
	it('shows placeholders and disabled copy buttons while empty', () => {
		render(<TranslationCards sourceText="" onSourceTextChange={() => {}} translatedText="" />);

		expect(screen.getByPlaceholderText('Type or paste text')).toBeInTheDocument();
		expect(screen.getByText('Translation will appear here')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Copy source text' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Copy translated text' })).toBeDisabled();
	});

	it('reports typed text to the consumer', async () => {
		const user = userEvent.setup();
		const onSourceTextChange = vi.fn();

		function Harness() {
			const [text, setText] = useState('');

			return (
				<TranslationCards
					sourceText={text}
					onSourceTextChange={(value) => {
						onSourceTextChange(value);
						setText(value);
					}}
					translatedText=""
				/>
			);
		}

		render(<Harness />);

		await user.type(screen.getByLabelText('Text to translate'), 'Hello');

		expect(onSourceTextChange).toHaveBeenLastCalledWith('Hello');
	});

	it('enables the copy buttons once text is present', () => {
		render(
			<TranslationCards sourceText="Привет" onSourceTextChange={() => {}} translatedText="Hello" />,
		);

		expect(screen.getByRole('button', { name: 'Copy source text' })).toBeEnabled();
		expect(screen.getByRole('button', { name: 'Copy translated text' })).toBeEnabled();
	});

	it('shows the status message instead of the placeholder while translating', () => {
		render(
			<TranslationCards
				sourceText="Hello"
				onSourceTextChange={() => {}}
				translatedText=""
				statusMessage="Translating…"
			/>,
		);

		expect(screen.getByText('Translating…')).toBeInTheDocument();
		expect(screen.queryByText('Translation will appear here')).not.toBeInTheDocument();
	});

	it('prefers the translated text over the status message', () => {
		render(
			<TranslationCards
				sourceText="Hello"
				onSourceTextChange={() => {}}
				translatedText="Hola"
				statusMessage="Translating…"
			/>,
		);

		expect(screen.getByText('Hola')).toBeInTheDocument();
		expect(screen.queryByText('Translating…')).not.toBeInTheDocument();
	});

	it('offers a retry action for errors', async () => {
		const user = userEvent.setup();
		const onRetry = vi.fn();

		render(
			<TranslationCards
				sourceText="Hello"
				onSourceTextChange={() => {}}
				translatedText=""
				statusMessage="The translation model download failed."
				statusTone="error"
				onRetry={onRetry}
			/>,
		);

		await user.click(screen.getByRole('button', { name: 'Try again' }));

		expect(onRetry).toHaveBeenCalledTimes(1);
	});

	it('limits the source text length', () => {
		render(
			<TranslationCards
				sourceText=""
				onSourceTextChange={() => {}}
				translatedText=""
				maxSourceLength={5000}
			/>,
		);

		expect(screen.getByLabelText('Text to translate')).toHaveAttribute('maxlength', '5000');
	});
});
