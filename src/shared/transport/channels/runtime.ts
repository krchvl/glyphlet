import type { TransportChannel } from '../transport';
import { createAdapterChannel } from './adapter';
import type { AdapterChannelOptions, MessagingAdapter } from './adapter';
import { createChromeAdapter } from './chrome';
import { createFirefoxAdapter } from './firefox';

export function createRuntimeChannel(options: AdapterChannelOptions = {}): TransportChannel {
	return createAdapterChannel(selectAdapter(import.meta.env.BROWSER), options);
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
