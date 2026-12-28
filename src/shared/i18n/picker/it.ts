import type { PickerMessageKey } from './en';
import type { Message } from '../types';

export const pickerIt = {
	'picker.title': 'Escludi un elemento dalla traduzione',
	'picker.hint':
		'Fai clic su un elemento per escluderlo, oppure scegli l’ambito e premi «Salva». Tieni premuto {modifier} per scegliere ciò che un livello sovrapposto nasconde, e Maiusc per risalire all’elemento contenitore. Il clic destro blocca un elemento; il clic destro altrove lo sblocca. Esc o «Annulla» lasciano la pagina invariata.',
	'picker.scope.single': 'Solo questo elemento',
	'picker.scope.similar': 'Elementi simili',
	'picker.save': 'Salva',
	'picker.cancel': 'Annulla',
	'picker.empty': '—',
	'picker.none': 'Indica un elemento nella pagina.',
	'picker.blocked': 'Questo elemento non può essere escluso.',
	'picker.noMatches': 'Questo selettore non corrisponde ad alcun elemento.',
	'picker.matches': {
		one: 'Corrisponde a {count} elemento.',
		other: 'Corrisponde a {count} elementi.',
		many: 'Corrisponde a {count} elementi.',
	},
	'picker.truncated': 'Vengono mostrati i primi {count}.',
} satisfies Record<PickerMessageKey, Message>;
