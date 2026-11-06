import type { TransportChannel } from '@/shared/transport/types';

// Wraps a channel for send-only use: responses arrive through the send promise,
// and no message listener is registered. Background senders (the engine host
// adapter, the offscreen zstd decoder host) use this to coexist with the
// MessageRouter's listener on the same runtime events.
export function createSendOnlyChannel(channel: TransportChannel): TransportChannel {
	return {
		send: (message) => channel.send(message),
		onMessage: () => () => {},
	};
}
