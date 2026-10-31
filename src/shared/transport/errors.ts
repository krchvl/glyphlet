import { createProtocolError } from '@/shared/messaging';
import type { ProtocolError } from '@/shared/messaging';

export function toTransportError(cause: unknown): ProtocolError {
	return createProtocolError('TRANSPORT_ERROR', describeTransportFailure(cause));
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
