import type { MessageRouter } from '@/background/message-router';
import type { ModelManager } from './model-manager';

export function createModelHandlerRegistration(
	manager: ModelManager,
): (router: MessageRouter) => void {
	return (router: MessageRouter): void => {
		router.registerHandler('model.check', (payload) => manager.checkModel(payload.modelId));
		router.registerHandler('model.download', (payload) =>
			manager.download(payload.modelId, payload.consumerId),
		);
		router.registerHandler('model.cancelDownload', (payload) =>
			manager.cancelDownload(payload.operationId),
		);
		router.registerHandler('model.delete', (payload) => manager.deleteModel(payload.modelId));
		router.registerHandler('model.operation.status', (payload) =>
			manager.getOperationStatus(payload.operationId),
		);
	};
}
