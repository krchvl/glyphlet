import {
	AUTO_SOURCE,
	buildSourceLanguageOptions,
	buildTargetLanguageOptions,
} from '@/shared/languages';
import { Button } from '@/shared/ui';
import { LanguageBar } from '@/widgets/language-bar';
import { PopupHeader } from '@/widgets/popup-header';

import { usePageTranslation } from './lib/use-page-translation';
import type { PagePhase } from './lib/use-page-translation';

import './app.css';

const AUTO_DETECT_OPTION = { value: AUTO_SOURCE, label: 'Auto-detect' };

function App() {
	const page = usePageTranslation();
	const sourceOptions = [AUTO_DETECT_OPTION, ...buildSourceLanguageOptions(page.languagePairs)];
	const targetOptions = buildTargetLanguageOptions(page.languagePairs, page.sourceLanguage);
	const action = primaryActionFor(page.phase);

	return (
		<div className="popup">
			<PopupHeader />

			<LanguageBar
				sourceValue={page.sourceLanguage}
				targetValue={page.targetLanguage}
				sourceOptions={sourceOptions}
				targetOptions={targetOptions}
				onSourceChange={page.setSourceLanguage}
				onTargetChange={page.setTargetLanguage}
				onSwap={page.swapLanguages}
			/>

			<main className="popup__content">
				<div className="popup__actions">
					<Button
						fullWidth
						loading={action.loading}
						disabled={action.disabled}
						onClick={action.run(page)}
					>
						{action.label}
					</Button>

					{page.phase === 'translating' && (
						<Button variant="secondary" onClick={page.cancel}>
							Cancel
						</Button>
					)}
				</div>

				{page.statusMessage && <p className="popup__status">{page.statusMessage}</p>}
			</main>
		</div>
	);
}

type PageActions = ReturnType<typeof usePageTranslation>;

type PrimaryAction = {
	label: string;
	loading: boolean;
	disabled: boolean;
	run: (page: PageActions) => () => void;
};

function primaryActionFor(phase: PagePhase): PrimaryAction {
	switch (phase) {
		case 'loading':
			return { label: 'Translate page', loading: false, disabled: true, run: () => () => {} };
		case 'unsupported-page':
			return { label: 'Translate page', loading: false, disabled: true, run: () => () => {} };
		case 'downloading':
			return { label: 'Downloading…', loading: true, disabled: true, run: () => () => {} };
		case 'translating':
			return { label: 'Translating…', loading: true, disabled: true, run: () => () => {} };
		case 'restoring':
			return { label: 'Restoring…', loading: true, disabled: true, run: () => () => {} };
		case 'translated':
			return {
				label: 'Restore original',
				loading: false,
				disabled: false,
				run: (page) => page.restore,
			};
		case 'partial':
			return {
				label: 'Restore original',
				loading: false,
				disabled: false,
				run: (page) => page.restore,
			};
		case 'error':
			return { label: 'Try again', loading: false, disabled: false, run: (page) => page.start };
		default:
			return {
				label: 'Translate page',
				loading: false,
				disabled: false,
				run: (page) => page.start,
			};
	}
}

export default App;
