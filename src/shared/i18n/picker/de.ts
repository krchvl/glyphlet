import type { PickerMessageKey } from './en';
import type { Message } from '../types';

export const pickerDe = {
	'picker.title': 'Element von der Übersetzung ausnehmen',
	'picker.hint':
		'Klicken Sie ein Element an, um es auszunehmen, oder wählen Sie den Umfang und drücken Sie „Speichern“. Halten Sie {modifier} gedrückt, um zu wählen, was eine darüberliegende Ebene verbirgt, und Shift, um zum umgebenden Element aufzusteigen. Ein Rechtsklick heftet ein Element fest; ein Rechtsklick an beliebiger Stelle löst es wieder. Esc oder „Abbrechen“ lässt die Seite unverändert.',
	'picker.scope.single': 'Nur dieses Element',
	'picker.scope.similar': 'Ähnliche Elemente',
	'picker.save': 'Speichern',
	'picker.cancel': 'Abbrechen',
	'picker.empty': '—',
	'picker.none': 'Zeigen Sie auf ein Element auf der Seite.',
	'picker.blocked': 'Dieses Element kann nicht ausgenommen werden.',
	'picker.noMatches': 'Dieser Selektor trifft auf kein Element zu.',
	'picker.matches': {
		one: 'Trifft auf {count} Element zu.',
		other: 'Trifft auf {count} Elemente zu.',
	},
	'picker.truncated': 'Die ersten {count} werden angezeigt.',
} satisfies Record<PickerMessageKey, Message>;
