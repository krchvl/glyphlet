import { createContentController } from '@/content/content-controller';
import { createPageTranslationRuntime } from '@/content/page-translation/controller/content-wiring';

export default defineContentScript({
	matches: ['*://*.google.com/*'],
	main() {
		const content = createContentController({
			registerHandlers: (registration) => {
				// Sends happen after start(): the closure reads the controller
				// once registration has completed.
				createPageTranslationRuntime(registration, (type, payload, options) =>
					content.send(type, payload, options),
				);
			},
		});

		content.start();
	},
});
