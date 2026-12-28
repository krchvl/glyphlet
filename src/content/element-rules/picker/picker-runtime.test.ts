// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { createTestDocument } from '@/content/page-translation/testing';

import { createElementPickerRuntime } from './picker-runtime';

describe('createElementPickerRuntime', () => {
	it('renders the picker in the stored interface language', async () => {
		const doc = createTestDocument('<main><p>Hello.</p></main>');
		const view = doc.defaultView as unknown as Window;
		const runtime = createElementPickerRuntime({
			document: doc,
			view,
			onConfirm: vi.fn(),
			readThemePreference: async () => 'light',
			readInterfaceLanguagePreference: async () => 'de',
		});

		runtime.start();

		await vi.waitFor(() => {
			expect(doc.querySelector('glyphlet-element-picker')).not.toBeNull();
		});

		const host = doc.querySelector('glyphlet-element-picker') as HTMLElement;

		expect(host.shadowRoot?.querySelector('.gl-picker__title')?.textContent).toBe(
			'Element von der Übersetzung ausnehmen',
		);

		runtime.stop();
	});
});
