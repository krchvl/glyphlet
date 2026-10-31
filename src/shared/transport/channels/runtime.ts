import type { TransportChannel } from '../types';
import { createAdapterChannel } from './adapter';
import type { MessagingAdapter } from './adapter';
import { createChromeAdapter } from './chrome';
import { createFirefoxAdapter } from './firefox';

export function createRuntimeChannel(): TransportChannel {
	return createAdapterChannel(selectAdapter(import.meta.env.BROWSER));
}

function selectAdapter(target: string | undefined): MessagingAdapter {
	if (target === 'firefox') {
		return createFirefoxAdapter();
	}

	if (target === 'chrome') {
		return createChromeAdapter();
	}

	throw new Error(`Unsupported browser build target: ${String(target)}`);
}
