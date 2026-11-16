import { FocusTrap, FocusTrapFeatures, Transition, TransitionChild } from '@headlessui/react';
import { useEffect, useId, useRef } from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';

import type { CatalogPairStatus } from '@/shared/messaging';
import type { LanguageOption } from '@/shared/languages';

import { LanguagePicker } from './LanguagePicker';
import type { PickerSide } from './LanguagePicker';

export interface LanguagePickerOverlayProps {
	open: boolean;
	value: string;
	options: LanguageOption[];
	onPick: (value: string) => void;
	onClose: () => void;
	ariaLabel: string;
	overlayTarget: HTMLElement | null;
	restoreFocusRef: RefObject<HTMLElement | null>;
	side?: PickerSide;
	oppositeValue?: string;
	pairStatuses?: Record<string, CatalogPairStatus>;
}

export function LanguagePickerOverlay({
	open,
	value,
	options,
	onPick,
	onClose,
	ariaLabel,
	overlayTarget,
	restoreFocusRef,
	side,
	oppositeValue,
	pairStatuses,
}: LanguagePickerOverlayProps) {
	const titleId = useId();
	const previousFocusRef = useRef<HTMLElement | null>(null);

	useEffect(() => {
		if (!open) {
			return;
		}

		const root = overlayTarget?.getRootNode();
		const active = root instanceof ShadowRoot ? root.activeElement : document.activeElement;

		previousFocusRef.current =
			restoreFocusRef.current ?? (active instanceof HTMLElement ? active : null);

		return () => {
			const previous = previousFocusRef.current;

			previousFocusRef.current = null;

			if (previous?.isConnected) {
				previous.focus();
			}
		};
	}, [open, overlayTarget, restoreFocusRef]);

	useEffect(() => {
		if (!open) {
			return;
		}

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				onClose();
			}
		};

		document.addEventListener('keydown', handleKeyDown);

		return () => document.removeEventListener('keydown', handleKeyDown);
	}, [open, onClose]);

	useEffect(() => {
		if (!open) {
			return;
		}

		const root = document.documentElement;
		const previousOverflow = root.style.overflow;

		root.style.overflow = 'hidden';

		return () => {
			root.style.overflow = previousOverflow;
		};
	}, [open]);

	const container = overlayTarget ?? document.body;

	return createPortal(
		<Transition show={open} as="div" className="gl-language-picker-overlay">
			<TransitionChild
				as="div"
				className="gl-language-picker-overlay__backdrop"
				onClick={(event) => {
					if (event.target === event.currentTarget) {
						onClose();
					}
				}}
			/>

			<TransitionChild
				as="div"
				className="gl-language-picker-overlay__panel"
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
			>
				<h2 id={titleId} className="gl-language-picker-overlay__title">
					Choose a language
				</h2>

				<FocusTrap features={FocusTrapFeatures.TabLock}>
					<LanguagePicker
						open
						value={value}
						options={options}
						onPick={onPick}
						onClose={onClose}
						ariaLabel={ariaLabel}
						side={side}
						oppositeValue={oppositeValue}
						pairStatuses={pairStatuses}
					/>
				</FocusTrap>
			</TransitionChild>
		</Transition>,
		container,
	);
}
