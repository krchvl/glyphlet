import { useCallback, useEffect, useRef, useState } from 'react';

import type { PopupBackend } from './backend';
import type { ModelDownloadProgress } from './use-text-translation';
import type { ModelDownloadStart } from '@/widgets/popup-sections/AddModelsDialog';

const POLL_INTERVAL_MS = 500;

type TrackedDownload = {
	sourceLanguage: string;
	targetLanguage: string;
	operationIds: string[];
};

function isTerminal(status: string): boolean {
	return (
		status === 'completed' ||
		status === 'failed' ||
		status === 'cancelled' ||
		status === 'interrupted'
	);
}

export function useModelDownloadProgress(backend: PopupBackend) {
	const [progress, setProgress] = useState<ModelDownloadProgress | null>(null);
	const trackedRef = useRef<TrackedDownload | null>(null);
	const timerRef = useRef<number | null>(null);

	const clearTimer = useCallback(() => {
		if (timerRef.current !== null) {
			window.clearTimeout(timerRef.current);
			timerRef.current = null;
		}
	}, []);

	const stop = useCallback(() => {
		clearTimer();
		trackedRef.current = null;
		setProgress(null);
	}, [clearTimer]);

	const poll = useCallback(async () => {
		const tracked = trackedRef.current;

		if (tracked === null) {
			return;
		}

		const statuses = await Promise.all(
			tracked.operationIds.map((operationId) =>
				backend.getOperationStatus(operationId).catch(() => null),
			),
		);

		if (trackedRef.current !== tracked) {
			return;
		}

		let downloadedBytes = 0;
		let totalBytes = 0;
		let totalKnown = true;
		let active = false;

		for (const status of statuses) {
			if (status === null || isTerminal(status.status)) {
				continue;
			}

			active = true;
			downloadedBytes += status.downloadedBytes;

			if (status.totalBytes === undefined) {
				totalKnown = false;
			} else {
				totalBytes += status.totalBytes;
			}
		}

		if (!active) {
			stop();

			return;
		}

		const percentage =
			totalKnown && totalBytes > 0
				? Math.min(100, Math.floor((downloadedBytes / totalBytes) * 100))
				: undefined;

		setProgress({
			sourceLanguage: tracked.sourceLanguage,
			targetLanguage: tracked.targetLanguage,
			downloadedBytes,
			...(totalKnown && totalBytes > 0 ? { totalBytes } : {}),
			...(percentage === undefined ? {} : { percentage }),
		});

		timerRef.current = window.setTimeout(() => void poll(), POLL_INTERVAL_MS);
	}, [backend, stop]);

	const track = useCallback(
		(download: ModelDownloadStart) => {
			clearTimer();
			trackedRef.current = {
				sourceLanguage: download.sourceLanguage,
				targetLanguage: download.targetLanguage,
				operationIds: download.operations.map((operation) => operation.operationId),
			};

			void poll();
		},
		[clearTimer, poll],
	);

	useEffect(() => stop, [stop]);

	return { progress, track };
}
