import { createProtocolError } from '@/shared/messaging';
import type { ProtocolError } from '@/shared/messaging';
import type { DeliveryFailureKind, MessagingAdapterId } from './types';

const RETRYABLE_DELIVERY_FAILURE_KINDS: ReadonlySet<DeliveryFailureKind> = new Set([
	'context-unavailable',
	'response-channel-closed',
]);

export class TransportDeliveryError extends Error {
	readonly kind: DeliveryFailureKind;
	readonly browser: MessagingAdapterId;

	constructor(browser: MessagingAdapterId, kind: DeliveryFailureKind, cause: unknown) {
		super(describeTransportFailure(cause));
		this.name = 'TransportDeliveryError';
		this.kind = kind;
		this.browser = browser;
	}
}

export function toTransportError(cause: unknown): ProtocolError {
	const message = describeTransportFailure(cause);

	if (!(cause instanceof TransportDeliveryError)) {
		return createProtocolError('TRANSPORT_ERROR', message);
	}

	return createProtocolError('TRANSPORT_ERROR', message, {
		retryable: RETRYABLE_DELIVERY_FAILURE_KINDS.has(cause.kind),
		details: { failureKind: cause.kind },
	});
}

export function createRequestCancelledError(): ProtocolError {
	return createProtocolError(
		'REQUEST_CANCELLED',
		'Request was cancelled before a response was received.',
	);
}

function describeTransportFailure(cause: unknown): string {
	if (cause instanceof Error && cause.message.length > 0) {
		return `Message delivery failed: ${cause.message}`;
	}

	if (typeof cause === 'string' && cause.length > 0) {
		return `Message delivery failed: ${cause}`;
	}

	return 'Message delivery failed.';
}
