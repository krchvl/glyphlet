import { Switch as HeadlessSwitch } from '@headlessui/react';

import { cx } from '../utils';

import './switch.css';

export interface SwitchProps {
	checked: boolean;
	label: string;
	onChange: (checked: boolean) => void;
	disabled?: boolean;
	// The write is in flight: the switch stops responding and keeps the position it had, so a slow
	// answer never shows a second flip the user did not ask for.
	busy?: boolean;
	className?: string;
}

export function Switch({ checked, label, onChange, disabled, busy, className }: SwitchProps) {
	return (
		<HeadlessSwitch
			checked={checked}
			onChange={onChange}
			disabled={disabled === true || busy === true}
			aria-label={label}
			aria-busy={busy === true ? true : undefined}
			data-busy={busy === true ? true : undefined}
			className={cx('gl-switch', className)}
		>
			<span className="gl-switch__track" aria-hidden="true">
				<span className="gl-switch__thumb" />
			</span>
		</HeadlessSwitch>
	);
}
