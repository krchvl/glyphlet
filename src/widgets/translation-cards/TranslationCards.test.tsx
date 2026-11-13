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
});
