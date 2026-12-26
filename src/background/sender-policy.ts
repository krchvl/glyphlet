import { isContentScriptSender, isInternalExtensionSender } from '@/shared/transport';
import type { SenderPolicy, SenderPolicyMap } from '@/shared/transport';

export const allowAnySender: SenderPolicy = () => true;

// The page-translation surface is callable by the extension's own internal
// pages and by its content runtime. The handler decides which tab each sender
// may act on: internal pages act on the active tab, content scripts on their
// own tab.
const isPageTranslationSender: SenderPolicy = (sender) =>
	isInternalExtensionSender(sender) || isContentScriptSender(sender);

export function createBackgroundSenderPolicy(): SenderPolicyMap {
	return {
		'engine.initialize': isInternalExtensionSender,
		'engine.dispose': isInternalExtensionSender,
		'engine.status': isInternalExtensionSender,

		'model.download': isInternalExtensionSender,
		'model.cancelDownload': isInternalExtensionSender,
		'model.delete': isInternalExtensionSender,
		'model.deletePair': isInternalExtensionSender,
		'model.cancelPairDownload': isInternalExtensionSender,

		'model.check': allowAnySender,
		'model.operation.status': allowAnySender,

		'translation.start': isContentScriptSender,
		'translation.cancel': isContentScriptSender,

		'translation.text.start': isInternalExtensionSender,
		'translation.text.cancel': isInternalExtensionSender,

		'translation.restore': isInternalExtensionSender,

		'catalog.languages': isPageTranslationSender,
		'catalog.pairStatuses': isPageTranslationSender,
		'catalog.modelInfo': isPageTranslationSender,
		'dictionary.state': isPageTranslationSender,
		// Editing is the extension's own surface only: a script running inside a translated page
		// must not be able to write the rules that later decide what its own text becomes.
		'dictionary.rule.list': isInternalExtensionSender,
		'dictionary.rule.save': isInternalExtensionSender,
		'dictionary.rule.delete': isInternalExtensionSender,
		'dictionary.set.toggle': isInternalExtensionSender,
		'dictionary.user.list': isInternalExtensionSender,
		'dictionary.user.create': isInternalExtensionSender,
		'dictionary.user.delete': isInternalExtensionSender,
		'dictionary.user.toggle': isInternalExtensionSender,
		'dictionary.user.word.add': isInternalExtensionSender,
		'dictionary.user.word.update': isInternalExtensionSender,
		'dictionary.user.word.delete': isInternalExtensionSender,
		'translation.page.start': isPageTranslationSender,
		'translation.page.prepare': isPageTranslationSender,
		'translation.page.state': isPageTranslationSender,
		'translation.page.cancel': isPageTranslationSender,
		'translation.page.restore': isPageTranslationSender,
		'translation.page.download': isPageTranslationSender,
		'translation.page.downloadStatus': isPageTranslationSender,
		'translation.page.cancelDownload': isPageTranslationSender,
		'translation.page.hello': isContentScriptSender,
		'translation.page.frames.sync': isContentScriptSender,

		'translation.page.controlState': isInternalExtensionSender,
		'translation.page.control': isInternalExtensionSender,
		'ui.page.sync': isInternalExtensionSender,

		// Element exclusions are edited from the popup only, for the same reason
		// as the dictionary rules: page script must not decide its own exclusions.
		'elementRule.list': isInternalExtensionSender,
		'elementRule.sites': isInternalExtensionSender,
		'elementRule.save': isInternalExtensionSender,
		'elementRule.toggle': isInternalExtensionSender,
		'elementRule.remove': isInternalExtensionSender,
		'ui.elementPicker.start': isInternalExtensionSender,
		'ui.elementPicker.stop': isInternalExtensionSender,
		'ui.elementRule.preview': isInternalExtensionSender,
		// The confirmed pick is reported by the content runtime of the picked tab.
		'elementPicker.capture': isContentScriptSender,
	};
}
