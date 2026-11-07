import type { RequestSender } from './sender';
import type { TransportChannel, TransportChannelListener } from './transport';

type BusConnection = {
	listeners: Set<TransportChannelListener>;
	sender: RequestSender | undefined;
};

export type MemoryBus = {
	connect: (options?: { sender?: RequestSender }) => TransportChannel;
};

export function createMemoryBus(): MemoryBus {
	const connections: BusConnection[] = [];

	function connect(options: { sender?: RequestSender } = {}): TransportChannel {
		const connection: BusConnection = { listeners: new Set(), sender: options.sender };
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

								const willRespond = listener(message, connection.sender, respond) === true;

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
