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
