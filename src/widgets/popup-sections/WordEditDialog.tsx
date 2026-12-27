import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';

import { useT } from '@/shared/i18n/react';
import { Button } from '@/shared/ui';

import './word-edit-dialog.css';

export type WordEditField = {
	id: string;
	label: string;
	value: string;
	maxLength: number;
	readOnly?: boolean;
	onChange: (value: string) => void;
};

export type WordEditDialogProps = {
	open: boolean;
	title: string;
	fields: WordEditField[];
	error: string | null;
	busy: boolean;
	canSubmit: boolean;
	onSubmit: () => void;
	onClose: () => void;
};

export function WordEditDialog(props: WordEditDialogProps) {
	const t = useT();
	const { open, title, fields, error, busy, canSubmit, onSubmit, onClose } = props;

	return (
		<Dialog
			open={open}
			onClose={() => {
				if (!busy) {
					onClose();
				}
			}}
			className="gl-word-dialog"
			transition
		>
			<DialogBackdrop className="gl-word-dialog__backdrop" transition />

			<DialogPanel className="gl-word-dialog__panel" transition>
				<DialogTitle className="gl-word-dialog__title">{title}</DialogTitle>

				<form
					className="gl-word-dialog__form"
					onSubmit={(event) => {
						event.preventDefault();
						onSubmit();
					}}
				>
					{fields.map((field) => (
						<div className="gl-word-dialog__field" key={field.id}>
							<label className="gl-word-dialog__label" htmlFor={field.id}>
								{field.label}
							</label>
							<input
								id={field.id}
								className="gl-word-dialog__input"
								value={field.value}
								maxLength={field.maxLength}
								readOnly={field.readOnly}
								disabled={busy}
								onChange={(event) => field.onChange(event.target.value)}
							/>
						</div>
					))}

					{error !== null && (
						<p className="gl-word-dialog__error" role="alert">
							{error}
						</p>
					)}

					<div className="gl-word-dialog__actions">
						<Button variant="secondary" type="button" disabled={busy} onClick={onClose}>
							{t('common.cancel')}
						</Button>
						<Button type="submit" disabled={busy || !canSubmit}>
							{t('common.save')}
						</Button>
					</div>
				</form>
			</DialogPanel>
		</Dialog>
	);
}
