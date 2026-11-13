import { createContentController } from '@/content/content-controller';
import { createPageTranslationRuntime } from '@/content/page-translation/controller/content-wiring';

// The isolated-world runtime for page translation. Injected on demand by the
// background through scripting.executeScript instead of a static manifest
// registration (activeTab model: access follows explicit user actions).
export default defineUnlistedScript(() => {
	const guarded = window as Window & { __glyphletRuntimeInstalled?: boolean };

	if (guarded.__glyphletRuntimeInstalled) {
		return;
	}

	guarded.__glyphletRuntimeInstalled = true;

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
});
