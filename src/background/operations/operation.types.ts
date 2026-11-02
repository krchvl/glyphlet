import type { ProtocolError } from '@/shared/messaging/errors';
import type { OperationStatus } from '@/shared/messaging/messages';

export type ModelDownloadOperation = {
	operationId: string;
	modelId: string;
	status: OperationStatus;
	downloadedBytes: number;
	totalBytes?: number;
	createdAt: number;
	updatedAt: number;
	error?: ProtocolError;
};

export type OperationPatch = {
	status?: OperationStatus;
	downloadedBytes?: number;
	totalBytes?: number;
	error?: ProtocolError;
};

export const UNFINISHED_OPERATION_STATUSES = [
	'accepted',
	'downloading',
	'verifying',
	'installing',
] as const;

export type UnfinishedOperationStatus = (typeof UNFINISHED_OPERATION_STATUSES)[number];

export const TERMINAL_OPERATION_STATUSES = [
	'completed',
	'failed',
	'cancelled',
	'interrupted',
] as const;

export type TerminalOperationStatus = (typeof TERMINAL_OPERATION_STATUSES)[number];

// Implementation decision (docs/protocol.md §11.6): terminal statuses are immutable;
// a retried download always starts a new operation (protocol.md §11.4). Cancellation is
// excluded from "installing": the installation commit is atomic with the status
// transition, so once the status is "installing" the model is already installed
// (models.md §9.3). "failed" is excluded for the same reason — a failed operation with
// an installed model would be contradictory; recovery keeps "interrupted" as the
// fallback when the installation record cannot be confirmed.
export const OPERATION_TRANSITIONS: Readonly<Record<OperationStatus, readonly OperationStatus[]>> =
	{
		accepted: ['downloading', 'failed', 'cancelled', 'interrupted'],
		downloading: ['verifying', 'failed', 'cancelled', 'interrupted'],
		verifying: ['installing', 'failed', 'cancelled', 'interrupted'],
		installing: ['completed', 'interrupted'],
		completed: [],
		failed: [],
		cancelled: [],
		interrupted: [],
	};

export function canTransitionOperation(from: OperationStatus, to: OperationStatus): boolean {
	return OPERATION_TRANSITIONS[from].includes(to);
}

export function isTerminalOperationStatus(status: OperationStatus): boolean {
	return OPERATION_TRANSITIONS[status].length === 0;
}
