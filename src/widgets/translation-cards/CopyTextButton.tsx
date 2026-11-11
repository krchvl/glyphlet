import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { IconButton } from '@/shared/ui';

interface CopyTextButtonProps {
	text: string;
	label: string;
	disabled?: boolean;
}

export function CopyTextButton({ text, label, disabled = false }: CopyTextButtonProps) {
	const [copied, setCopied] = useState(false);
	const timeoutRef = useRef<number | undefined>(undefined);

	useEffect(() => () => window.clearTimeout(timeoutRef.current), []);

	async function handleCopy() {
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			// Clipboard writes can fail when the document loses focus; the button
			// then simply keeps showing the copy state.
			return;
		}

		setCopied(true);
		window.clearTimeout(timeoutRef.current);
		timeoutRef.current = window.setTimeout(() => setCopied(false), 1500);
	}

	return (
		<IconButton
			tone="light"
			icon={copied ? <Check size={16} /> : <Copy size={16} />}
			label={label}
			disabled={disabled}
			onClick={handleCopy}
		/>
	);
}
