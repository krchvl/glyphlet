// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { THEME_STORAGE_KEY } from '@/shared/settings';

import { createBannerThemeController } from './banner-theme';

type StorageChangeListener = (
	changes: Record<string, { newValue?: unknown }>,
	areaName: string,
) => void;

type StorageEventsStub = {
	addListener: (listener: StorageChangeListener) => void;
	removeListener: (listener: StorageChangeListener) => void;
	emit: (changes: Record<string, { newValue?: unknown }>, areaName?: string) => void;
	listenerCount: () => number;
};

type PrefersDarkStub = Omit<MediaQueryList, 'matches'> & {
	matches: boolean;
	emitChange: () => void;
	listenerCount: () => number;
};

function createStorage(initial: Record<string, unknown> = {}) {
	return {
		get: vi.fn(async (keys: string[]) =>
			Object.fromEntries(keys.map((key) => [key, initial[key]])),
		),
	};
}

function createStorageEvents(): StorageEventsStub {
	const listeners: StorageChangeListener[] = [];

	return {
		addListener: (listener) => {
			listeners.push(listener);
		},
		removeListener: (listener) => {
			const index = listeners.indexOf(listener);

			if (index !== -1) {
				listeners.splice(index, 1);
			}
		},
		emit: (changes, areaName = 'local') => {
			for (const listener of [...listeners]) {
				listener(changes, areaName);
			}
		},
		listenerCount: () => listeners.length,
	};
}

function createPrefersDark(initialMatches = false): PrefersDarkStub {
	const listeners: Array<() => void> = [];

	const query = {
		matches: initialMatches,
		media: '(prefers-color-scheme: dark)',
		onchange: null,
		addEventListener: (_type: string, listener: () => void) => {
			listeners.push(listener);
		},
		removeEventListener: (_type: string, listener: () => void) => {
			const index = listeners.indexOf(listener);

			if (index !== -1) {
				listeners.splice(index, 1);
			}
		},
		addListener: () => {},
		removeListener: () => {},
		dispatchEvent: () => false,
	};

	return {
		...query,
		emitChange: () => {
			for (const listener of [...listeners]) {
				listener();
			}
		},
		listenerCount: () => listeners.length,
	} as unknown as PrefersDarkStub;
}

function createWrapper(): HTMLElement {
	return document.createElement('div');
}

describe('createBannerThemeController', () => {
	it('applies the resolved system theme synchronously', () => {
		const wrapper = createWrapper();

		createBannerThemeController({
			wrapper,
			storage: createStorage(),
			storageEvents: createStorageEvents(),
			prefersDark: createPrefersDark(false),
		});

		expect(wrapper.dataset.theme).toBe('light');
	});

	it('applies the dark system theme synchronously', () => {
		const wrapper = createWrapper();

		createBannerThemeController({
			wrapper,
			storage: createStorage(),
			storageEvents: createStorageEvents(),
			prefersDark: createPrefersDark(true),
		});

		expect(wrapper.dataset.theme).toBe('dark');
	});

	it('refines the theme from the stored preference', async () => {
		const wrapper = createWrapper();

		createBannerThemeController({
			wrapper,
			storage: createStorage({ [THEME_STORAGE_KEY]: 'dark' }),
			storageEvents: createStorageEvents(),
			prefersDark: createPrefersDark(false),
		});

		expect(wrapper.dataset.theme).toBe('light');

		await vi.waitFor(() => {
			expect(wrapper.dataset.theme).toBe('dark');
		});
	});

	it('keeps a live preference change that races the initial read', async () => {
		const wrapper = createWrapper();
		const events = createStorageEvents();

		let releaseGet: () => void = () => {};
		const getGate = new Promise<void>((resolve) => {
			releaseGet = resolve;
		});

		createBannerThemeController({
			wrapper,
			storage: {
				get: async () => {
					await getGate;

					return { [THEME_STORAGE_KEY]: 'light' };
				},
			},
			storageEvents: events,
			prefersDark: createPrefersDark(false),
		});

		events.emit({ [THEME_STORAGE_KEY]: { newValue: 'dark' } }, 'local');

		expect(wrapper.dataset.theme).toBe('dark');

		releaseGet();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(wrapper.dataset.theme).toBe('dark');
	});

	it('prefers the stored light preference over a dark color scheme', async () => {
		const wrapper = createWrapper();

		createBannerThemeController({
			wrapper,
			storage: createStorage({ [THEME_STORAGE_KEY]: 'light' }),
			storageEvents: createStorageEvents(),
			prefersDark: createPrefersDark(true),
		});

		await vi.waitFor(() => {
			expect(wrapper.dataset.theme).toBe('light');
		});
	});

	it('falls back to the system theme for an invalid stored value', async () => {
		const wrapper = createWrapper();

		createBannerThemeController({
			wrapper,
			storage: createStorage({ [THEME_STORAGE_KEY]: 'blue' }),
			storageEvents: createStorageEvents(),
			prefersDark: createPrefersDark(true),
		});

		await vi.waitFor(() => {
			expect(wrapper.dataset.theme).toBe('dark');
		});
	});

	it('keeps the system theme when the storage read fails', async () => {
		const wrapper = createWrapper();
		const storage = {
			get: vi.fn(async () => {
				throw new Error('unavailable');
			}),
		};

		createBannerThemeController({
			wrapper,
			storage,
			storageEvents: createStorageEvents(),
			prefersDark: createPrefersDark(false),
		});

		await vi.waitFor(() => {
			expect(storage.get).toHaveBeenCalled();
		});

		expect(wrapper.dataset.theme).toBe('light');
	});

	it('follows storage changes while mounted', () => {
		const wrapper = createWrapper();
		const storageEvents = createStorageEvents();

		createBannerThemeController({
			wrapper,
			storage: createStorage(),
			storageEvents,
			prefersDark: createPrefersDark(false),
		});

		storageEvents.emit({ [THEME_STORAGE_KEY]: { newValue: 'dark' } });
		expect(wrapper.dataset.theme).toBe('dark');

		storageEvents.emit({ [THEME_STORAGE_KEY]: { newValue: 'light' } });
		expect(wrapper.dataset.theme).toBe('light');

		storageEvents.emit({ [THEME_STORAGE_KEY]: { newValue: 'pink' } });
		expect(wrapper.dataset.theme).toBe('light');
	});

	it('ignores storage changes outside the theme key and area', () => {
		const wrapper = createWrapper();
		const storageEvents = createStorageEvents();

		createBannerThemeController({
			wrapper,
			storage: createStorage(),
			storageEvents,
			prefersDark: createPrefersDark(false),
		});

		storageEvents.emit({ 'other:key': { newValue: 'dark' } });
		expect(wrapper.dataset.theme).toBe('light');

		storageEvents.emit({ [THEME_STORAGE_KEY]: { newValue: 'dark' } }, 'sync');
		expect(wrapper.dataset.theme).toBe('light');
	});

	it('follows color scheme changes under the system preference', () => {
		const wrapper = createWrapper();
		const media = createPrefersDark(false);

		createBannerThemeController({
			wrapper,
			storage: createStorage(),
			storageEvents: createStorageEvents(),
			prefersDark: media,
		});

		expect(wrapper.dataset.theme).toBe('light');

		media.matches = true;
		media.emitChange();

		expect(wrapper.dataset.theme).toBe('dark');
	});

	it('keeps a forced preference on color scheme changes', () => {
		const wrapper = createWrapper();
		const media = createPrefersDark(false);
		const storageEvents = createStorageEvents();

		createBannerThemeController({
			wrapper,
			storage: createStorage(),
			storageEvents,
			prefersDark: media,
		});

		storageEvents.emit({ [THEME_STORAGE_KEY]: { newValue: 'light' } });

		media.matches = true;
		media.emitChange();

		expect(wrapper.dataset.theme).toBe('light');
	});

	it('stops following changes after dispose', () => {
		const wrapper = createWrapper();
		const storageEvents = createStorageEvents();
		const media = createPrefersDark(false);
		const controller = createBannerThemeController({
			wrapper,
			storage: createStorage(),
			storageEvents,
			prefersDark: media,
		});

		controller.dispose();

		expect(storageEvents.listenerCount()).toBe(0);
		expect(media.listenerCount()).toBe(0);

		storageEvents.emit({ [THEME_STORAGE_KEY]: { newValue: 'dark' } });
		media.matches = true;
		media.emitChange();

		expect(wrapper.dataset.theme).toBe('light');
	});

	it('ignores a late storage read after dispose', async () => {
		const wrapper = createWrapper();
		let resolveRead: (value: Record<string, unknown>) => void = () => {};
		const storage = {
			get: vi.fn(
				() =>
					new Promise<Record<string, unknown>>((resolve) => {
						resolveRead = resolve;
					}),
			),
		};
		const controller = createBannerThemeController({
			wrapper,
			storage,
			storageEvents: createStorageEvents(),
			prefersDark: createPrefersDark(false),
		});

		controller.dispose();
		resolveRead({ [THEME_STORAGE_KEY]: 'dark' });

		await vi.waitFor(() => {
			expect(storage.get).toHaveBeenCalled();
		});

		expect(wrapper.dataset.theme).toBe('light');
	});
});
