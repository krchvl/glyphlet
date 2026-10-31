import type { TransportChannel, TransportChannelListener } from '../types';

type BusConnection = {
	listeners: Set<TransportChannelListener>;
};

export type MemoryBus = {
	connect: () => TransportChannel;
};

/**
 * In-memory message bus for tests. A channel connected to the bus receives
 * messages sent by every other connected channel, mirroring the broadcast
 * behavior of runtime messaging. The first response wins. When no listener
 * claims the response channel, the sending promise resolves with undefined,
 * matching the one-shot runtime messaging semantics.
 */
export function createMemoryBus(): MemoryBus {
	const connections: BusConnection[] = [];

	function connect(): TransportChannel {
		const connection: BusConnection = { listeners: new Set() };
		connections.push(connection);

		return {
			send(message) {
				return new Promise((resolveSend) => {
					let settled = false;

					const settle = (value: unknown): void => {
						if (settled) {
							return;
						}

						settled = true;
						resolveSend(value);
					};

					queueMicrotask(() => {
						let anyListenerClaimedResponse = false;

						for (const target of connections) {
							if (target === connection) {
								continue;
							}

							for (const listener of [...target.listeners]) {
								let responded = false;

								const respond = (response: unknown): void => {
									if (responded) {
										return;
									}

									responded = true;
									settle(response);
								};

								const willRespond = listener(message, respond) === true;

								if (willRespond || responded) {
									anyListenerClaimedResponse = true;
								}
							}
						}

						if (!anyListenerClaimedResponse) {
							settle(undefined);
						}
					});
				});
			},
			onMessage(listener) {
				connection.listeners.add(listener);

				return () => {
					connection.listeners.delete(listener);
				};
			},
		};
	}

	return { connect };
}

export function createMemoryChannelPair(): [TransportChannel, TransportChannel] {
	const bus = createMemoryBus();

	return [bus.connect(), bus.connect()];
}
