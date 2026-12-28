import type { PickerMessageKey } from './en';
import type { Message } from '../types';

export const pickerFr = {
	'picker.title': 'Exclure un élément de la traduction',
	'picker.hint':
		'Cliquez sur un élément pour l’exclure, ou choisissez la portée puis appuyez sur « Enregistrer ». Maintenez {modifier} pour choisir ce qu’une couche superposée masque, et Maj pour remonter à l’élément conteneur. Un clic droit épingle un élément ; un clic droit ailleurs le détache. Échap ou « Annuler » laisse la page inchangée.',
	'picker.scope.single': 'Seulement cet élément',
	'picker.scope.similar': 'Éléments similaires',
	'picker.save': 'Enregistrer',
	'picker.cancel': 'Annuler',
	'picker.empty': '—',
	'picker.none': 'Désignez un élément sur la page.',
	'picker.blocked': 'Cet élément ne peut pas être exclu.',
	'picker.noMatches': 'Ce sélecteur ne correspond à aucun élément.',
	'picker.matches': {
		one: 'Correspond à {count} élément.',
		other: 'Correspond à {count} éléments.',
		many: 'Correspond à {count} éléments.',
	},
	'picker.truncated': 'Les {count} premiers sont affichés.',
} satisfies Record<PickerMessageKey, Message>;
