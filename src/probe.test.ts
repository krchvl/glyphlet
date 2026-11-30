// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { discoverTextRuns } from './content/page-translation/dom-discovery';
import { createTestDocument } from './content/page-translation/testing';
it('keeps metadata elements transparent', () => {
	const doc = createTestDocument('<p id="root">A <meta lang="de" name="v" content="1"> B</p>');
	const runs = discoverTextRuns(doc.getElementById('root') as Element);
	expect({
		runContainers: runs.map((r) => r.container.localName),
		langs: runs.map((r) => r.lang),
		text: runs.map((r) => r.tokens.filter((t) => t.kind === 'text').length),
	}).toEqual({
		runContainers: ['p'],
		langs: [null],
		text: [2],
	});
});
