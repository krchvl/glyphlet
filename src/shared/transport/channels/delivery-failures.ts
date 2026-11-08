import type { DeliveryFailureKind, MessagingAdapterId } from '../transport';
import { matchDeliveryFailureKind } from './adapter';

type DeliveryFailureClassifier = (cause: unknown) => DeliveryFailureKind;

type DeliveryFailurePatterns = ReadonlyArray<readonly [RegExp, DeliveryFailureKind]>;

const CHROME_PATTERNS: DeliveryFailurePatterns = [
	[/extension context invalidated/, 'context-invalidated'],
	[/receiving end does not exist/, 'context-unavailable'],
	[/message port closed/, 'response-channel-closed'],
	[/message channel closed/, 'response-channel-closed'],
];

const FIREFOX_PATTERNS: DeliveryFailurePatterns = [
	[/extension context invalidated/, 'context-invalidated'],
	[/receiving end does not exist/, 'context-unavailable'],
	[/message port closed/, 'response-channel-closed'],
	[/message manager disconnected/, 'response-channel-closed'],
];

export function createDeliveryFailureClassifier(
	browser: MessagingAdapterId,
): DeliveryFailureClassifier {
	const patterns = selectPatterns(browser);

	return (cause) => matchDeliveryFailureKind(cause, patterns);
}

function selectPatterns(browser: MessagingAdapterId): DeliveryFailurePatterns {
	if (browser === 'chrome') {
		return CHROME_PATTERNS;
	}

	if (browser === 'firefox') {
		return FIREFOX_PATTERNS;
	}

	throw new Error(`Unsupported browser build target: ${String(browser)}`);
}
