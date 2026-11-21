import { createProtocolError } from '@/shared/messaging';

export type ModelUsageLease = {
	release: () => void;
};

export type ModelUsageCoordinator = {
	acquire: (modelIds: readonly string[]) => Promise<ModelUsageLease>;
	beginDeletion: (modelId: string) => Promise<void>;
	endDeletion: (modelId: string) => void;
	leasedModelIds: () => ReadonlySet<string>;
};

type DrainWaiter = {
	promise: Promise<void>;
	resolve: () => void;
};

function createDrainWaiter(): DrainWaiter {
	let resolve!: () => void;

	const promise = new Promise<void>((resolveWaiter) => {
		resolve = resolveWaiter;
	});

	return { promise, resolve };
}

export function createModelUsageCoordinator(): ModelUsageCoordinator {
	const usageCounts = new Map<string, number>();
	const deletionWaits = new Map<string, DrainWaiter>();

	async function acquire(modelIds: readonly string[]): Promise<ModelUsageLease> {
		const uniqueModelIds = [...new Set(modelIds)];

		// The lease is all-or-nothing: a refusal on one model must not leave
		// usage counts on the others.
		for (const modelId of uniqueModelIds) {
			if (deletionWaits.has(modelId)) {
				throw createProtocolError('RESOURCE_UNAVAILABLE', `Model "${modelId}" is being deleted.`, {
					details: { modelIds: uniqueModelIds, deletingModelId: modelId },
					retryable: true,
				});
			}
		}

		for (const modelId of uniqueModelIds) {
			usageCounts.set(modelId, (usageCounts.get(modelId) ?? 0) + 1);
		}

		let released = false;

		return {
			release: () => {
				if (released) {
					return;
				}

				released = true;

				for (const modelId of uniqueModelIds) {
					const nextCount = (usageCounts.get(modelId) ?? 1) - 1;

					if (nextCount > 0) {
						usageCounts.set(modelId, nextCount);
						continue;
					}

					usageCounts.delete(modelId);
					deletionWaits.get(modelId)?.resolve();
				}
			},
		};
	}

	function beginDeletion(modelId: string): Promise<void> {
		if (deletionWaits.has(modelId)) {
			throw new Error(`Deletion of model "${modelId}" is already in progress.`);
		}

		const waiter = createDrainWaiter();
		deletionWaits.set(modelId, waiter);

		if (!usageCounts.has(modelId)) {
			return Promise.resolve();
		}

		return waiter.promise;
	}

	function endDeletion(modelId: string): void {
		deletionWaits.delete(modelId);
	}

	return {
		acquire,
		beginDeletion,
		endDeletion,
		leasedModelIds: () => new Set(usageCounts.keys()),
	};
}
