import { createBackgroundController } from '@/background/background-controller';

export default defineBackground(() => {
	createBackgroundController().start();
});
