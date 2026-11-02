export async function getStorageEstimate(): Promise<StorageEstimate> {
	return navigator.storage.estimate();
}

export async function requestPersistentStorage(): Promise<boolean> {
	return navigator.storage.persist();
}
