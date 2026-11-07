import { describe, expect, it } from 'vitest';

import { createModelUsageCoordinator } from './model-usage-coordinator';

function flushAsync(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('createModelUsageCoordinator', () => {
	it('resolves beginDeletion immediately when the model is unused', async () => {
		const coordinator = createModelUsageCoordinator();

		await expect(coordinator.beginDeletion('en-es')).resolves.toBeUndefined();
	});

	it('holds beginDeletion until the active lease is released', async () => {
		const coordinator = createModelUsageCoordinator();
		const lease = await coordinator.acquire(['en-es']);

		let deletionFinished = false;
		const deletion = coordinator.beginDeletion('en-es').then(() => {
			deletionFinished = true;
		});

		await flushAsync();
		expect(deletionFinished).toBe(false);

		lease.release();
		await expect(deletion).resolves.toBeUndefined();
		expect(deletionFinished).toBe(true);
	});

	it('waits for all concurrent leases before the deletion proceeds', async () => {
		const coordinator = createModelUsageCoordinator();
		const firstLease = await coordinator.acquire(['en-es']);
		const secondLease = await coordinator.acquire(['en-es']);

		const deletion = coordinator.beginDeletion('en-es');

		await flushAsync();

		let deletionFinished = false;
		void deletion.then(() => {
			deletionFinished = true;
		});

		secondLease.release();
		await flushAsync();
		expect(deletionFinished).toBe(false);

		firstLease.release();
		await expect(deletion).resolves.toBeUndefined();
		expect(deletionFinished).toBe(true);
	});

	it('rejects acquire while the model is being deleted and accepts it after endDeletion', async () => {
		const coordinator = createModelUsageCoordinator();
		const deletion = coordinator.beginDeletion('en-es');

		await expect(coordinator.acquire(['en-es'])).rejects.toMatchObject({
			code: 'RESOURCE_UNAVAILABLE',
			retryable: true,
			details: { deletingModelId: 'en-es' },
		});

		coordinator.endDeletion('en-es');
		await expect(deletion).resolves.toBeUndefined();

		const lease = await coordinator.acquire(['en-es']);
		lease.release();
	});

	it('acquires all models or none when one of them is being deleted', async () => {
		const coordinator = createModelUsageCoordinator();
		await coordinator.beginDeletion('fr-ru');

		await expect(coordinator.acquire(['en-fr', 'fr-ru'])).rejects.toMatchObject({
			code: 'RESOURCE_UNAVAILABLE',
		});

		// The refused acquire must not have leased en-fr: a deletion of it
		// must not have to wait for anything.
		await expect(coordinator.beginDeletion('en-fr')).resolves.toBeUndefined();
	});

	it('treats a repeated release as a no-op', async () => {
		const coordinator = createModelUsageCoordinator();
		const lease = await coordinator.acquire(['en-es']);

		lease.release();
		lease.release();

		await expect(coordinator.beginDeletion('en-es')).resolves.toBeUndefined();
	});

	it('counts a model listed twice in one acquire once', async () => {
		const coordinator = createModelUsageCoordinator();
		const lease = await coordinator.acquire(['en-es', 'en-es']);

		lease.release();

		await expect(coordinator.beginDeletion('en-es')).resolves.toBeUndefined();
	});

	it('tolerates endDeletion for a model that is not being deleted', () => {
		const coordinator = createModelUsageCoordinator();

		expect(() => coordinator.endDeletion('en-es')).not.toThrow();
	});

	it('rejects a nested beginDeletion for the same model', async () => {
		const coordinator = createModelUsageCoordinator();
		void coordinator.beginDeletion('en-es');

		expect(() => coordinator.beginDeletion('en-es')).toThrow();
	});
});
