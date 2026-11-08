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

// tabs.sendMessage is a separate API surface and reports failures the runtime
// messaging API never produces, such as addressing a tab that no longer exists.
const CHROME_TAB_PATTERNS: DeliveryFailurePatterns = [
	...CHROME_PATTERNS,
	[/no tab with id/, 'context-unavailable'],
];

export function createDeliveryFailureClassifier(
	browser: MessagingAdapterId,
): DeliveryFailureClassifier {
	const patterns = selectPatterns(browser);

	return (cause) => matchDeliveryFailureKind(cause, patterns);
}

export function createTabDeliveryFailureClassifier(
	browser: MessagingAdapterId,
): DeliveryFailureClassifier {
	const patterns = selectTabPatterns(browser);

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

function selectTabPatterns(browser: MessagingAdapterId): DeliveryFailurePatterns {
	if (browser === 'chrome') {
		return CHROME_TAB_PATTERNS;
	}

	if (browser === 'firefox') {
		// TODO(#49): Add the Firefox wording for a missing tab after verifying it in a real-browser smoke; unclassified causes stay non-retryable "unknown".
		return FIREFOX_PATTERNS;
	}

	throw new Error(`Unsupported browser build target: ${String(browser)}`);
}
