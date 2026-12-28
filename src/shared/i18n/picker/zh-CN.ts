import type { PickerMessageKey } from './en';
import type { Message } from '../types';

export const pickerZhCN = {
	'picker.title': '从翻译中排除元素',
	'picker.hint':
		'点击某个元素即可排除它，或选择范围后按“保存”。按住 {modifier} 可选择被上层遮挡的元素，按住 Shift 可上移到包含它的元素。右键可固定一个元素，在任意位置右键可取消固定。按 Esc 或“取消”不会改动页面。',
	'picker.scope.single': '仅此元素',
	'picker.scope.similar': '相似元素',
	'picker.save': '保存',
	'picker.cancel': '取消',
	'picker.empty': '—',
	'picker.none': '请在页面上指向一个元素。',
	'picker.blocked': '此元素无法排除。',
	'picker.noMatches': '此选择器不匹配任何元素。',
	'picker.matches': {
		other: '匹配 {count} 个元素。',
	},
	'picker.truncated': '仅显示前 {count} 个。',
} satisfies Record<PickerMessageKey, Message>;
