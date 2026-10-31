import { createContentController } from '@/content/content-controller';

export default defineContentScript({
	matches: ['*://*.google.com/*'],
	main() {
		createContentController().start();
	},
});
