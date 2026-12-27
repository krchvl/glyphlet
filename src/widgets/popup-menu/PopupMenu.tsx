import { memo, useEffect, useRef } from 'react';
import {
	ArrowDownToLine,
	Ban,
	Book,
	ChevronRight,
	CircleQuestionMark,
	Info,
	Settings,
	ShieldCheck,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { useT } from '@/shared/i18n/react';
import type { MessageKey } from '@/shared/i18n/catalogs/en';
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
	title: MessageKey;
	description: MessageKey;
	Icon: LucideIcon;
}

interface MenuSection {
	id: string;
	label?: MessageKey;
	items: MenuItem[];
}

const MENU_SECTIONS: MenuSection[] = [
	{
		id: 'settings-group',
		items: [
			{
				id: 'settings',
				title: 'menu.settings.title',
				description: 'menu.settings.description',
				Icon: Settings,
			},
			{
				id: 'dictionary',
				title: 'menu.dictionary.title',
				description: 'menu.dictionary.description',
				Icon: Book,
			},
			{
				id: 'exclusions',
				title: 'menu.exclusions.title',
				description: 'menu.exclusions.description',
				Icon: Ban,
			},
			{
				id: 'models',
				title: 'menu.models.title',
				description: 'menu.models.description',
				Icon: ArrowDownToLine,
			},
			{
				id: 'privacy',
				title: 'menu.privacy.title',
				description: 'menu.privacy.description',
				Icon: ShieldCheck,
			},
		],
	},
	{
		id: 'about-group',
		label: 'menu.group.about',
		items: [
			{
				id: 'about',
				title: 'menu.about.title',
				description: 'menu.about.description',
				Icon: Info,
			},
			{
				id: 'help',
				title: 'menu.help.title',
				description: 'menu.help.description',
				Icon: CircleQuestionMark,
			},
		],
	},
];

export const PopupMenu = memo(function PopupMenu({
	open,
	onNavigate,
	section,
	version,
}: PopupMenuProps) {
	const t = useT();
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
			aria-label={t('header.menu')}
			inert={open && section !== null ? true : undefined}
		>
			<div className="gl-popup-menu__body">
				{MENU_SECTIONS.map((menuSection) => (
					<section key={menuSection.id} className="gl-popup-menu__section">
						{menuSection.label && (
							<h2 className="gl-popup-menu__section-label">{t(menuSection.label)}</h2>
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
									<span className="gl-popup-menu__item-title">{t(item.title)}</span>
									<span className="gl-popup-menu__item-description">{t(item.description)}</span>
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
					<span>{t('menu.version', { version })}</span>
				</div>
			</div>
		</div>
	);
});
