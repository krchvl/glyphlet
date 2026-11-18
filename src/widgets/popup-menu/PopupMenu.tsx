import { useEffect, useRef } from 'react';
import {
	ArrowDownToLine,
	Book,
	ChevronRight,
	CircleQuestionMark,
	Info,
	Settings,
	ShieldCheck,
	SlidersHorizontal,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { cx } from '@/shared/ui';
import type { PopupSectionId } from '@/widgets/popup-sections';

import './popup-menu.css';

export interface PopupMenuProps {
	open: boolean;
	onNavigate: (section: PopupSectionId) => void;
	section: PopupSectionId | null;
	version: string;
}

interface MenuItem {
	id: PopupSectionId;
	title: string;
	description: string;
	Icon: LucideIcon;
}

interface MenuSection {
	id: string;
	label?: string;
	items: MenuItem[];
}

const MENU_SECTIONS: MenuSection[] = [
	{
		id: 'settings-group',
		items: [
			{
				id: 'settings',
				title: 'Settings',
				description: 'Languages, models, behavior',
				Icon: Settings,
			},
			{
				id: 'dictionary',
				title: 'Dictionary',
				description: 'Translation overrides',
				Icon: Book,
			},
			{
				id: 'models',
				title: 'Downloaded Models',
				description: 'Management & storage',
				Icon: ArrowDownToLine,
			},
			{
				id: 'privacy',
				title: 'Privacy',
				description: 'Data, permissions, security',
				Icon: ShieldCheck,
			},
			{
				id: 'advanced',
				title: 'Advanced',
				description: 'Advanced settings',
				Icon: SlidersHorizontal,
			},
		],
	},
	{
		id: 'about-group',
		label: 'About product',
		items: [
			{
				id: 'about',
				title: 'About Glyphlet',
				description: 'Extension info',
				Icon: Info,
			},
			{
				id: 'help',
				title: 'Help & Support',
				description: 'FAQ & feedback',
				Icon: CircleQuestionMark,
			},
		],
	},
];

export function PopupMenu({ open, onNavigate, section, version }: PopupMenuProps) {
	const rowRefs = useRef(new Map<PopupSectionId, HTMLButtonElement>());
	const previousSectionRef = useRef<PopupSectionId | null>(null);

	useEffect(() => {
		if (section === null && previousSectionRef.current !== null) {
			rowRefs.current.get(previousSectionRef.current)?.focus();
		}

		previousSectionRef.current = section;
	}, [section]);

	return (
		<div
			className={cx(
				'gl-popup-menu',
				open && 'gl-popup-menu--open',
				open && section !== null && 'gl-popup-menu--pushed',
			)}
			role="dialog"
			aria-modal="true"
			aria-label="Menu"
			inert={open && section !== null ? true : undefined}
		>
			<div className="gl-popup-menu__body">
				{MENU_SECTIONS.map((menuSection) => (
					<section key={menuSection.id} className="gl-popup-menu__section">
						{menuSection.label && (
							<h2 className="gl-popup-menu__section-label">{menuSection.label}</h2>
						)}

						{menuSection.items.map((item) => (
							<button
								key={item.id}
								ref={(node) => {
									if (node) {
										rowRefs.current.set(item.id, node);
									} else {
										rowRefs.current.delete(item.id);
									}
								}}
								type="button"
								className="gl-popup-menu__item"
								onClick={() => onNavigate(item.id)}
							>
								<item.Icon size={18} aria-hidden="true" className="gl-popup-menu__item-icon" />

								<span className="gl-popup-menu__item-text">
									<span className="gl-popup-menu__item-title">{item.title}</span>
									<span className="gl-popup-menu__item-description">{item.description}</span>
								</span>

								<ChevronRight
									size={16}
									aria-hidden="true"
									className="gl-popup-menu__item-chevron"
								/>
							</button>
						))}
					</section>
				))}

				<div className="gl-popup-menu__divider" role="separator" />

				{/* TODO: Open the project page when the version row is activated, once the URL is decided. */}
				<div className="gl-popup-menu__version">
					<span className="gl-popup-menu__item-title">Version {version}</span>
				</div>
			</div>
		</div>
	);
}
