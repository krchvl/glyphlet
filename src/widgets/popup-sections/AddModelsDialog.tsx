import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';

import { useT } from '@/shared/i18n/react';
import { Button } from '@/shared/ui';
import { pairKey, resolveLanguagePairDefaults } from '@/shared/languages';
import type { LanguageOption } from '@/shared/languages';
import type { DefaultLanguages } from '@/shared/settings';
import type { CatalogPairStatus, ModelCheckResult, ModelDownloadResult } from '@/shared/messaging';
import { LanguagePicker } from '@/widgets/language-picker';
import type { PickerSide } from '@/widgets/language-picker';

export type ModelDownloadStart = {
	sourceLanguage: string;
	targetLanguage: string;
	operations: { operationId: string; modelId: string }[];
};

export interface AddModelsDialogProps {
	open: boolean;
	pairStatuses: Record<string, CatalogPairStatus>;
	languageOptions: LanguageOption[];
	defaults: DefaultLanguages;
	checkModel: (modelId: string) => Promise<ModelCheckResult>;
	downloadModel: (modelId: string) => Promise<ModelDownloadResult>;
	onDownloadsStarted: (download: ModelDownloadStart) => void;
	onStarted: () => void;
	// Every model of the pair is already on the device; the island reports it.
	onAlreadyDownloaded: (sourceLanguage: string, targetLanguage: string) => void;
	onClose: () => void;
}

export function AddModelsDialog({
	open,
	pairStatuses,
	languageOptions,
	defaults,
	checkModel,
	downloadModel,
	onDownloadsStarted,
	onStarted,
	onAlreadyDownloaded,
	onClose,
}: AddModelsDialogProps) {
	const preset = resolveLanguagePairDefaults(defaults, languageOptions);
	const [wasOpen, setWasOpen] = useState(open);
	const [sourceLanguage, setSourceLanguage] = useState(preset.sourceLanguage);
	const [targetLanguage, setTargetLanguage] = useState(preset.targetLanguage);
	const [picker, setPicker] = useState<PickerSide | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const t = useT();

	if (open !== wasOpen) {
		setWasOpen(open);

		if (open) {
			setSourceLanguage(preset.sourceLanguage);
			setTargetLanguage(preset.targetLanguage);
		}
	}

	const canDownload = sourceLanguage !== '' && targetLanguage !== '' && !busy;

	function reset() {
		setSourceLanguage('');
		setTargetLanguage('');
		setError(null);
	}

	function closeDialog() {
		if (busy) {
			return;
		}

		setPicker(null);
		reset();
		onClose();
	}

	function handleDialogClose() {
		if (picker !== null) {
			setPicker(null);

			return;
		}

		closeDialog();
	}

	function handlePickerKeyDown(event: KeyboardEvent<HTMLDivElement>) {
		if (event.key === 'Escape') {
			setPicker(null);
			event.stopPropagation();
		}
	}

	function pickSourceLanguage(code: string) {
		setSourceLanguage(code);

		if (code === targetLanguage) {
			setTargetLanguage('');
		}

		setPicker(null);
	}

	function pickTargetLanguage(code: string) {
		setTargetLanguage(code);
		setPicker(null);
	}

	async function startDownload(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();

		if (!canDownload) {
			return;
		}

		const status = pairStatuses[pairKey(sourceLanguage, targetLanguage)];

		if (status === undefined) {
			setError(t('models.dialog.unavailable'));

			return;
		}

		setBusy(true);
		setError(null);

		try {
			const checks = await Promise.all(status.modelIds.map((modelId) => checkModel(modelId)));
			const missingModelIds = checks
				.filter((check) => !check.available)
				.map((check) => check.modelId);

			if (missingModelIds.length === 0) {
				onAlreadyDownloaded(sourceLanguage, targetLanguage);
				reset();
				onClose();

				return;
			}

			const started = await Promise.all(
				missingModelIds.map(async (modelId) => ({
					modelId,
					result: await downloadModel(modelId),
				})),
			);

			onDownloadsStarted({
				sourceLanguage,
				targetLanguage,
				operations: started.map(({ modelId, result }) => ({
					modelId,
					operationId: result.operationId,
				})),
			});
			onStarted();
			reset();
			onClose();
		} catch {
			setError(t('models.dialog.failed'));
		} finally {
			setBusy(false);
		}
	}

	const sourceLabel = languageOptions.find((option) => option.value === sourceLanguage)?.label;
	const targetLabel = languageOptions.find((option) => option.value === targetLanguage)?.label;

	return (
		<Dialog open={open} onClose={handleDialogClose} className="gl-popup-dialog" transition>
			<DialogBackdrop className="gl-popup-dialog__backdrop" transition onClick={closeDialog} />

			<DialogPanel className="gl-popup-dialog__panel" transition>
				<DialogTitle className="gl-popup-dialog__title">{t('models.dialog.title')}</DialogTitle>

				<form className="gl-popup-dialog__form" onSubmit={(event) => void startDownload(event)}>
					<div className="gl-popup-dialog__field">
						<span className="gl-popup-dialog__label">{t('models.dialog.pair')}</span>
						<div className="gl-keep-words__pair">
							<button
								type="button"
								className="gl-keep-words__pair-trigger"
								disabled={busy}
								onClick={() => setPicker('source')}
							>
								{sourceLabel ?? t('language.source')}
							</button>
							<span className="gl-keep-words__pair-arrow" aria-hidden="true">
								→
							</span>
							<button
								type="button"
								className="gl-keep-words__pair-trigger"
								disabled={busy}
								onClick={() => setPicker('target')}
							>
								{targetLabel ?? t('language.target')}
							</button>
						</div>
					</div>

					{error !== null && (
						<p className="gl-popup-dialog__error" role="alert">
							{error}
						</p>
					)}

					<div className="gl-popup-dialog__actions">
						<Button variant="secondary" type="button" disabled={busy} onClick={closeDialog}>
							{t('common.cancel')}
						</Button>
						<Button type="submit" disabled={!canDownload}>
							{t('models.dialog.download')}
						</Button>
					</div>
				</form>
			</DialogPanel>

			<div
				className="gl-keep-words__pickers gl-keep-words__pickers--overlay"
				onKeyDown={handlePickerKeyDown}
			>
				<LanguagePicker
					open={picker === 'source'}
					value={sourceLanguage}
					options={languageOptions}
					onPick={pickSourceLanguage}
					onClose={() => setPicker(null)}
					ariaLabel={t('models.dialog.chooseSource')}
				/>
				<LanguagePicker
					open={picker === 'target'}
					value={targetLanguage}
					options={languageOptions.filter((option) => option.value !== sourceLanguage)}
					onPick={pickTargetLanguage}
					onClose={() => setPicker(null)}
					ariaLabel={t('models.dialog.chooseTarget')}
				/>
			</div>
		</Dialog>
	);
}
