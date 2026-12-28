import type { Message, PluralForms, TranslateParams } from './types';

const PLACEHOLDER = /\{(\w+)\}/g;

export function isPluralForms(message: Message): message is PluralForms {
	return typeof message !== 'string';
}

// A placeholder whose parameter is missing stays visible, so a broken call is
// obvious in the UI instead of silently rendering a sentence with a hole in it.
export function interpolate(template: string, params: TranslateParams | undefined): string {
	if (params === undefined) {
		return template;
	}

	return template.replace(PLACEHOLDER, (match, name: string) =>
		name in params ? String(params[name]) : match,
	);
}

export function readPluralForm(forms: PluralForms, category: string): string {
	const form = forms[category as keyof PluralForms];

	return form ?? forms.other;
}
