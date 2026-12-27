import type { Message } from '../types';

// The element picker renders inside the page, in a content script that is
// injected into every visited document. It therefore carries its own small
// catalog instead of the popup's full message set.
export const pickerEn = {
	'picker.title': 'Exclude an element from translation',
	'picker.hint':
		'Click an element to exclude it, or pick the scope and press Save. Hold {modifier} to pick what a covering layer hides, and Shift to step up to the containing element. Right-click pins an element in place; right-click anywhere unpins it. Esc or Cancel leaves the page unchanged.',
	'picker.scope.single': 'Only this element',
	'picker.scope.similar': 'Similar elements',
	'picker.save': 'Save',
	'picker.cancel': 'Cancel',
	'picker.empty': '—',
	'picker.none': 'Point at an element on the page.',
	'picker.blocked': 'This element cannot be excluded.',
	'picker.noMatches': 'This selector matches no elements.',
	'picker.matches': {
		one: 'Matches {count} element.',
		other: 'Matches {count} elements.',
	},
	'picker.truncated': 'Showing the first {count}.',
} satisfies Record<string, Message>;

export type PickerMessageKey = keyof typeof pickerEn;
