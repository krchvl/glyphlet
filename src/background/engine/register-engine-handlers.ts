import type { MessageRouter } from '@/background/message-router';
import type { EngineHostAdapter } from './engine-host-adapter';

export function createEngineHandlerRegistration(
	adapter: EngineHostAdapter,
): (router: MessageRouter) => void {
	return (router: MessageRouter): void => {
		router.registerHandler('engine.initialize', () => adapter.initialize());
		router.registerHandler('engine.dispose', (payload) => adapter.dispose(payload));
		router.registerHandler('engine.status', () => adapter.getStatus());
	};
}
