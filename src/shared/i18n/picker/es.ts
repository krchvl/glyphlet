import type { PickerMessageKey } from './en';
import type { Message } from '../types';

export const pickerEs = {
	'picker.title': 'Excluir un elemento de la traducción',
	'picker.hint':
		'Haz clic en un elemento para excluirlo, o elige el alcance y pulsa «Guardar». Mantén {modifier} para elegir lo que oculta una capa superpuesta y Mayús para subir al elemento contenedor. El clic derecho fija un elemento; el clic derecho en cualquier otro sitio lo suelta. Esc o «Cancelar» deja la página sin cambios.',
	'picker.scope.single': 'Solo este elemento',
	'picker.scope.similar': 'Elementos similares',
	'picker.save': 'Guardar',
	'picker.cancel': 'Cancelar',
	'picker.empty': '—',
	'picker.none': 'Señala un elemento en la página.',
	'picker.blocked': 'Este elemento no se puede excluir.',
	'picker.noMatches': 'Este selector no coincide con ningún elemento.',
	'picker.matches': {
		one: 'Coincide con {count} elemento.',
		other: 'Coincide con {count} elementos.',
		many: 'Coincide con {count} elementos.',
	},
	'picker.truncated': 'Se muestran los primeros {count}.',
} satisfies Record<PickerMessageKey, Message>;
