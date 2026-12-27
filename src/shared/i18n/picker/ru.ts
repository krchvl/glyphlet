import type { PickerMessageKey } from './en';
import type { Message } from '../types';

export const pickerRu = {
	'picker.title': 'Исключить элемент из перевода',
	'picker.hint':
		'Нажмите на элемент, чтобы исключить его, либо выберите область и нажмите «Сохранить». Удерживайте {modifier}, чтобы выбрать то, что скрыто под слоем, и Shift, чтобы подняться к родительскому элементу. Правый щелчок закрепляет элемент, правый щелчок в любом месте открепляет его. Esc или «Отмена» оставляет страницу без изменений.',
	'picker.scope.single': 'Только этот элемент',
	'picker.scope.similar': 'Похожие элементы',
	'picker.save': 'Сохранить',
	'picker.cancel': 'Отмена',
	'picker.empty': '—',
	'picker.none': 'Укажите элемент на странице.',
	'picker.blocked': 'Этот элемент нельзя исключить.',
	'picker.noMatches': 'Этот селектор не соответствует ни одному элементу.',
	'picker.matches': {
		one: 'Совпадений: {count} элемент.',
		few: 'Совпадений: {count} элемента.',
		many: 'Совпадений: {count} элементов.',
		other: 'Совпадений: {count} элемента.',
	},
	'picker.truncated': 'Показаны первые {count}.',
} satisfies Record<PickerMessageKey, Message>;
