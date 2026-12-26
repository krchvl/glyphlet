// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { discoverTextRuns } from './dom-discovery';
import type { TextRun } from './dom-discovery';
import { createElementRulePolicy } from '@/content/element-rules/policy';
import type { ElementRule } from '@/shared/site-element-rules';

import { createTestDocument } from './testing';

function runText(run: TextRun): string {
	return run.tokens
		.filter((token) => token.kind === 'text')
		.map((token) => token.text)
		.join('');
}

function describeTokens(run: TextRun): string[] {
	return run.tokens.map((token) => {
		if (token.kind === 'text') {
			return `text(${JSON.stringify(token.text)})`;
		}
		if (token.kind === 'inline-open') {
			return `open(${token.element.localName})`;
		}
		return `close(${token.element.localName})`;
	});
}

describe('discoverTextRuns', () => {
	it('returns no runs while the document design mode is active', () => {
		const doc = createTestDocument('<div id="root"><p>Editable page.</p></div>');
		const root = doc.getElementById('root') as Element;

		doc.designMode = 'on';
		expect(discoverTextRuns(root)).toEqual([]);

		doc.designMode = 'off';
		expect(discoverTextRuns(root).map(runText)).toEqual(['Editable page.']);
	});

	describe('logical text blocks', () => {
		it('produces one segment per block of the page-translation.md §2.2 example', () => {
			const doc = createTestDocument(
				'<article id="root"><h1>Introduction</h1><p>First paragraph.</p><p>Second paragraph with <strong>emphasis</strong>.</p></article>',
			);
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(3);
			expect(runs.map(runText)).toEqual([
				'Introduction',
				'First paragraph.',
				'Second paragraph with emphasis.',
			]);
			expect(runs.map((run) => run.container.localName)).toEqual(['h1', 'p', 'p']);
		});

		it('does not collect the text of nested blocks a second time', () => {
			const doc = createTestDocument('<div id="root">abc<p>x</p>def</div>');
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs.map(runText)).toEqual(['abc', 'x', 'def']);
			expect(runs.map((run) => run.container.localName)).toEqual(['div', 'p', 'div']);
		});

		it('keeps structured inline markup inside one run for the generic container', () => {
			const doc = createTestDocument('<div id="root"><span>text</span></div>');
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.container.localName).toBe('div');
			expect(describeTokens(runs[0] as TextRun)).toEqual([
				'open(span)',
				'text("text")',
				'close(span)',
			]);
		});

		it('serializes nested inline elements exactly once with preserved nesting', () => {
			const doc = createTestDocument('<p id="root">A <strong>B <em>C</em></strong> D</p>');
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(describeTokens(runs[0] as TextRun)).toEqual([
				'text("A ")',
				'open(strong)',
				'text("B ")',
				'open(em)',
				'text("C")',
				'close(em)',
				'close(strong)',
				'text(" D")',
			]);
		});

		it('emits inline close tokens in reverse order when the walker leaves several elements', () => {
			const doc = createTestDocument(
				'<p id="root">A <strong>B <em>C</em></strong> D <span>E</span></p>',
			);
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(describeTokens(runs[0] as TextRun)).toEqual([
				'text("A ")',
				'open(strong)',
				'text("B ")',
				'open(em)',
				'text("C")',
				'close(em)',
				'close(strong)',
				'text(" D ")',
				'open(span)',
				'text("E")',
				'close(span)',
			]);
		});

		it('treats br as a segment boundary', () => {
			const doc = createTestDocument('<p id="root">a<br>b</p>');
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs.map(runText)).toEqual(['a', 'b']);
		});

		it('treats unsupported inline elements transparently', () => {
			const doc = createTestDocument('<p id="root">A <my-widget data-x="1">B</my-widget> C</p>');
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(describeTokens(runs[0] as TextRun)).toEqual(['text("A ")', 'text("B")', 'text(" C")']);
		});

		it('keeps a sentence whole across metadata elements', () => {
			const doc = createTestDocument(
				'<p id="root">A <meta name="verify" content="1"> B <link rel="canonical" href="/y"> C</p>',
			);
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(describeTokens(runs[0] as TextRun)).toEqual([
				'text("A ")',
				'text(" B ")',
				'text(" C")',
			]);
		});

		it('ignores a language declared on a metadata element', () => {
			const doc = createTestDocument('<p id="root">A <meta lang="de" name="v" content="1"> B</p>');
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs.map((run) => run.lang)).toEqual([null]);
			expect(describeTokens(runs[0] as TextRun)).toEqual(['text("A ")', 'text(" B")']);
		});

		it('does not start a run from a metadata element alone', () => {
			const doc = createTestDocument('<div id="root"><p>text</p><base href="/"></div>');
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(runText(runs[0] as TextRun)).toBe('text');
		});

		it('drops whitespace-only runs', () => {
			const doc = createTestDocument('<div id="root"><p>text</p>   </div>');
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(runText(runs[0] as TextRun)).toBe('text');
		});

		it('drops runs that contain only preserved Unicode whitespace', () => {
			const doc = createTestDocument('<p>\u00A0\u202F</p>');
			expect(discoverTextRuns(doc.body)).toEqual([]);
		});

		it('does not create a language boundary for a Unicode-whitespace-only lang element', () => {
			const doc = createTestDocument('<p lang="en">First <em lang="de">\u00A0</em> second</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.lang).toBe('en');
		});
	});

	describe('structural conflicts', () => {
		it('marks a run conflicted when br splits an open serialized inline element', () => {
			const doc = createTestDocument('<p><a href="/x">First<br>Second</a></p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual(['structure']);
			expect(runText(runs[0] as TextRun)).toBe('FirstSecond');
		});

		it('treats a serialized inline element containing excluded content as a boundary', () => {
			const doc = createTestDocument(
				'<p>Start <a href="/x">Before <span data-glyphlet-ignore>Ignored</span> After</a> End</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs.map((run) => run.conflicts)).toEqual([[], [], [], []]);
			expect(runs.map(runText)).toEqual(['Start ', 'Before ', ' After', ' End']);
			expect(runs.map((run) => run.container.localName)).toEqual(['p', 'a', 'a', 'p']);
		});

		it('keeps the paragraph text around a link that wraps excluded content', () => {
			const doc = createTestDocument('<p>Read <a href="/x"><code>eval</code></a> carefully.</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs.map((run) => run.conflicts)).toEqual([[], []]);
			expect(runs.map(runText)).toEqual(['Read ', ' carefully.']);
			expect(runs.every((run) => run.tokens.every((token) => token.kind === 'text'))).toBe(true);
		});

		it('treats the containing inline element as a boundary when its subtree contains excluded content', () => {
			const doc = createTestDocument(
				'<p>Start <strong>bold <a href="/x"><code>x</code></a> more</strong> End</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs.map(runText)).toEqual(['Start ', 'bold ', ' more', ' End']);
			expect(runs.map((run) => run.conflicts)).toEqual([[], [], [], []]);
		});

		it('does not treat a serialized inline element with a hidden descendant as a boundary', () => {
			const doc = createTestDocument(
				'<p>Start <a href="/x">Before <span hidden>Hidden</span> After</a> End</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual([]);
			expect(runText(runs[0] as TextRun)).toBe('Start Before  After End');
		});

		it('still translates a block inside an inline wrapper that contains excluded content', () => {
			const doc = createTestDocument(
				'<div id="root"><a href="/story"><div class="body"><p>Headline <code>x</code></p></div></a></div>',
			);
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs.map(runText)).toEqual(['Headline ']);
			expect(runs.map((run) => run.conflicts)).toEqual([[]]);
		});

		it('drops the inline serialization when a block element appears inside it', () => {
			const doc = createTestDocument('<p></p>');
			const p = doc.querySelector('p') as Element;
			const strong = doc.createElement('strong');
			strong.append('B');
			const div = doc.createElement('div');
			div.append('x');
			strong.append(div);
			strong.append('C');
			p.append('A ', strong, ' D');

			const runs = discoverTextRuns(doc.body);

			// Runs whose text keeps a real parent inside the abandoned inline
			// subtree can never be mapped back by the renderer, so they are
			// conflicted instead of producing segments that always fail to
			// apply. The plain-text runs keep no serialization and stay clean.
			expect(runs.map((run) => run.conflicts)).toEqual([['structure'], [], ['structure']]);
			expect(runs.map(runText)).toEqual(['A B', 'x', 'C D']);
			expect(runs.map((run) => run.container.localName)).toEqual(['p', 'div', 'p']);

			for (const run of runs) {
				expect(run.tokens.some((token) => token.kind !== 'text')).toBe(false);
			}
		});

		it('translates block content inside a block-level link without serializing the anchor', () => {
			const doc = createTestDocument(
				'<div id="root"><a href="/story"><div class="body"><p>Headline</p></div></a></div>',
			);
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual([]);
			expect(runs[0]?.container.localName).toBe('p');
			expect(runText(runs[0] as TextRun)).toBe('Headline');
		});

		it('translates a block-styled allowlist span inside an anchor through its own container', () => {
			const doc = createTestDocument(
				'<div id="root"><li><a href="/talk"><span style="display: block">Talk</span></a>\n</li></div>',
			);
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual([]);
			expect(runs[0]?.container.localName).toBe('span');
			expect(runText(runs[0] as TextRun)).toBe('Talk');
			expect((runs[0] as TextRun).tokens.some((token) => token.kind !== 'text')).toBe(false);
		});

		it('keeps text before a block inside a link as its own plain run', () => {
			const doc = createTestDocument(
				'<div id="root"><a href="/story">Kicker<div><p>Headline</p></div></a></div>',
			);
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			// The "Kicker" text node keeps the abandoned anchor as its real
			// parent, which the dropped serialization no longer records, so its
			// run is conflicted. The headline run belongs to its own block and
			// stays translatable.
			expect(runs.map((run) => run.conflicts)).toEqual([['structure'], []]);
			expect(runs.map(runText)).toEqual(['Kicker', 'Headline']);
			expect(runs.map((run) => run.container.localName)).toEqual(['div', 'p']);
		});

		it('accounts for the last excluded element when it precedes the end of the traversal', () => {
			const doc = createTestDocument('<p>Before <span data-glyphlet-ignore>Ignored</span></p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runText(runs[0] as TextRun)).toBe('Before ');
		});

		it('does not mark a structural conflict for a button sibling after a closed inline element', () => {
			const doc = createTestDocument(
				'<p>Before <a href="/page">link</a><button>Skip</button>after</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(3);
			expect(runs.map((run) => run.conflicts)).toEqual([[], [], []]);
			expect(runs.map(runText)).toEqual(['Before link', 'Skip', 'after']);
		});

		it('keeps SVG content inside buttons out of the label run', () => {
			const doc = createTestDocument(
				'<p id="root"><button>Filters<svg aria-hidden="true"><text>icon</text></svg></button></p>',
			);
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual([]);
			expect(runs.map(runText)).toEqual(['Filters']);
			expect(runs[0]?.container.localName).toBe('button');
		});

		it('marks a run conflicted when it crosses a non-serializable inline element', () => {
			const doc = createTestDocument(
				'<p>Plain <var><a href="/x">definition text</a></var> after</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual(['structure']);
			expect(runText(runs[0] as TextRun)).toBe('Plain definition text after');
		});

		it('serializes a cite element instead of conflicting the run', () => {
			const doc = createTestDocument(
				'<p>Plain <cite><a href="/x">citation text</a></cite> after</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual([]);
			expect(runText(runs[0] as TextRun)).toBe('Plain citation text after');
			expect(describeTokens(runs[0] as TextRun)).toEqual([
				'text("Plain ")',
				'open(cite)',
				'open(a)',
				'text("citation text")',
				'close(a)',
				'close(cite)',
				'text(" after")',
			]);
		});

		it('excludes a link annotation without conflicting the surrounding run', () => {
			const doc = createTestDocument(
				'<p>Plain text <link rel="mw:PageLink" href="./x" /> after</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual([]);
			expect(describeTokens(runs[0] as TextRun)).toEqual(['text("Plain text ")', 'text(" after")']);
		});

		it('marks conflicts for several unsupported inline element kinds', () => {
			for (const tag of ['var', 'dfn', 'custom-inline']) {
				const doc = createTestDocument(`<p>Before <${tag}>inner</${tag}> after</p>`);
				const runs = discoverTextRuns(doc.body);

				expect(runs, tag).toHaveLength(1);
				expect(runs[0]?.conflicts, tag).toEqual(['structure']);
			}
		});

		it('does not leak the conflict into an independent following run', () => {
			const doc = createTestDocument(
				'<div id="root"><p>With <var>definition</var> inside</p><p>Clean paragraph.</p></div>',
			);
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(2);
			expect(runs[0]?.conflicts).toEqual(['structure']);
			expect(runs[1]?.conflicts).toEqual([]);
			expect(runs[1]?.container.localName).toBe('p');
		});

		it('marks a conflict for inline markup nested inside the unsupported element', () => {
			const doc = createTestDocument(
				'<p><span class="reference-text"><var class="citation"><a class="external" href="/x">Augendre 1992</a>. <i>Cycling News</i></var></span></p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual(['structure']);
		});

		it('does not mark a conflict when the unsupported element is an ancestor of the run container', () => {
			const doc = createTestDocument(
				'<div id="root"><cite><p>Whole block inside cite.</p></cite></div>',
			);
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual([]);
			expect(runs[0]?.container.localName).toBe('p');
		});

		it('marks a conflict for text attached after an abandoned inline serialization', () => {
			const doc = createTestDocument('<p></p>');
			const p = doc.querySelector('p') as Element;
			const anchor = doc.createElement('a');
			anchor.append('Before block');
			const div = doc.createElement('div');
			div.append('block text');
			anchor.append(div);
			anchor.append('inside anchor');
			p.append(anchor, ' outside');

			const runs = discoverTextRuns(doc.body);

			// "inside anchor" keeps the anchor as its real parent after the
			// anchor's serialization was dropped at the block boundary.
			expect(runs.map((run) => run.conflicts)).toEqual([['structure'], [], ['structure']]);
			expect(runs.map(runText)).toEqual(['Before block', 'block text', 'inside anchor outside']);
		});
	});

	describe('language states', () => {
		it('splits a run when the lang attribute changes and restores the parent language after it', () => {
			const doc = createTestDocument(
				'<p lang="en">This is English. <span lang="de">Das ist Deutsch.</span> Back to English.</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(3);
			expect(runs.map((run) => run.lang)).toEqual(['en', 'de', 'en']);
			expect(runs.map(runText)).toEqual([
				'This is English. ',
				'Das ist Deutsch.',
				' Back to English.',
			]);
			expect(runs.map((run) => run.container.localName)).toEqual(['p', 'span', 'p']);
		});

		it('treats lang="" as an unknown language instead of inheriting the parent value', () => {
			const doc = createTestDocument('<p lang="en">One <span lang="">Two</span> Three</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(3);
			expect(runs[1]?.lang).toBeNull();
		});

		it('resolves the initial language from the nearest element that has the lang attribute', () => {
			const doc = createTestDocument('<main lang="" id="root"><p>Text</p></main>');
			doc.body.setAttribute('lang', 'en');
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.lang).toBeNull();
		});

		it('splits around nested explicit lang inside an unknown-language region', () => {
			const doc = createTestDocument('<p lang="">One <b lang="de">Zwei</b> Three</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(3);
			expect(runs.map((run) => run.lang)).toEqual([null, 'de', null]);
		});

		it('does not create a language boundary for an empty lang element', () => {
			const doc = createTestDocument('<p lang="en">First <em lang="de"></em> second</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.lang).toBe('en');
			expect(runText(runs[0] as TextRun)).toBe('First  second');
		});

		it('does not create a language boundary for a whitespace-only lang element', () => {
			const doc = createTestDocument('<p lang="en">First <em lang="de"> </em> second</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.lang).toBe('en');
		});

		it('does not create a language boundary for an empty inline pair inside a lang element', () => {
			const doc = createTestDocument('<p lang="en">A <em lang="de"><b></b></em> B</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.lang).toBe('en');
		});

		it('migrates trailing inline-open tokens into the language-split run', () => {
			const doc = createTestDocument('<p lang="en">A <em lang="de"><b>Text</b></em> B</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(3);
			expect(describeTokens(runs[1] as TextRun)).toEqual(['open(b)', 'text("Text")', 'close(b)']);
			expect(describeTokens(runs[0] as TextRun)).toEqual(['text("A ")']);
			expect(runs[1]?.lang).toBe('de');
			expect(runs[1]?.container.localName).toBe('em');
		});

		it('compares language tags case-insensitively', () => {
			const doc = createTestDocument('<p lang="en-US">A <span lang="en-us">B</span> C</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(describeTokens(runs[0] as TextRun)).toEqual([
				'text("A ")',
				'open(span)',
				'text("B")',
				'close(span)',
				'text(" C")',
			]);
		});

		it('applies a block lang change and restores the outer language in one transition', () => {
			const doc = createTestDocument(
				'<article lang="en"><p>English</p><section lang="de"><p>Deutsch</p></section><p>More English</p></article>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(3);
			expect(runs.map((run) => run.lang)).toEqual(['en', 'de', 'en']);
			expect(runs.map((run) => run.container.localName)).toEqual(['p', 'p', 'p']);
		});

		it('keeps the language semantics and container of a display:contents element', () => {
			const doc = createTestDocument(
				'<p lang="en">Start <span lang="de" style="display: contents">Deutscher Text</span> End</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(3);
			expect(runs.map((run) => run.lang)).toEqual(['en', 'de', 'en']);
			expect(runText(runs[1] as TextRun)).toBe('Deutscher Text');
			expect(runs[1]?.container.localName).toBe('span');
		});

		it('uses a lang-carrying allowlist inline element as the run container without serializing it', () => {
			const doc = createTestDocument(
				'<p lang="en">English <a lang="de" href="/de">Deutscher Link</a> more</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(3);
			expect(runs[1]?.container.localName).toBe('a');
			expect(runs[1]?.lang).toBe('de');
			expect(describeTokens(runs[1] as TextRun)).toEqual(['text("Deutscher Link")']);
			expect(runs[2]?.container.localName).toBe('p');
		});

		it('marks a language conflict when the language changes inside serialized inline markup', () => {
			const doc = createTestDocument(
				'<p lang="en"><strong>English <span lang="de">Deutsch</span> more</strong></p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual(['language']);
			expect(runs[0]?.lang).toBeNull();
			expect(runText(runs[0] as TextRun)).toBe('English Deutsch more');
		});

		it('does not mark a language conflict for an empty lang element inside serialized inline markup', () => {
			const doc = createTestDocument(
				'<p lang="en"><strong>English <em lang="de"></em> more English</strong></p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.conflicts).toEqual([]);
			expect(runs[0]?.lang).toBe('en');
		});

		it('does not mark a language conflict for whitespace-only or invisible lang content inside inline markup', () => {
			const whitespaceOnly = createTestDocument(
				'<p lang="en"><strong>English <em lang="de">   </em> more</strong></p>',
			);
			expect(discoverTextRuns(whitespaceOnly.body)[0]?.conflicts).toEqual([]);

			const invisible = createTestDocument(
				'<p lang="en"><strong>English <em lang="de"><span style="visibility: hidden">x</span></em> more</strong></p>',
			);
			expect(discoverTextRuns(invisible.body)[0]?.conflicts).toEqual([]);
		});
	});

	describe('exclusions', () => {
		it('translates button labels through their own run containers', () => {
			const doc = createTestDocument('<p id="root">Use the <button>Save</button> button.</p>');
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs.map(runText)).toEqual(['Use the ', 'Save', ' button.']);
			expect(runs.map((run) => run.container.localName)).toEqual(['p', 'button', 'p']);
			expect(runs.map((run) => run.conflicts)).toEqual([[], [], []]);
		});

		it('excludes script, style, pre and code content', () => {
			const doc = createTestDocument(
				'<p>A</p><script>var x = 1;</script><style>.x {}</style><pre>pre</pre><p>B <code>code</code> C</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs.map(runText)).toEqual(['A', 'B ', ' C']);
		});

		it('excludes elements with data-glyphlet-ignore', () => {
			const doc = createTestDocument('<p>A <span data-glyphlet-ignore>x</span> B</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs.map(runText)).toEqual(['A ', ' B']);
		});

		it('excludes inert and editable elements but includes visible aria-hidden labels', () => {
			const inert = createTestDocument('<p>A <span inert>x</span> B</p>');
			expect(discoverTextRuns(inert.body).map(runText)).toEqual(['A ', ' B']);

			const ariaHidden = createTestDocument('<p>A <span aria-hidden="true">x</span> B</p>');
			expect(discoverTextRuns(ariaHidden.body).map(runText)).toEqual(['A x B']);

			const editable = createTestDocument('<p>A <span contenteditable="">x</span> B</p>');
			expect(discoverTextRuns(editable.body).map(runText)).toEqual(['A ', ' B']);

			const notEditable = createTestDocument('<p>A <span contenteditable="false">x</span> B</p>');
			expect(discoverTextRuns(notEditable.body).map(runText)).toEqual(['A x B']);
		});

		it('excludes non-HTML namespace elements', () => {
			const doc = createTestDocument('<p>A <svg><text>x</text></svg> B</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs.map(runText)).toEqual(['A ', ' B']);
		});
	});

	describe('user exclusions', () => {
		function policyFor(doc: Document, selectors: string[]) {
			const rules: ElementRule[] = selectors.map((selector, index) => ({
				id: `rule-${index}`,
				selector,
				label: selector,
				enabled: true,
				createdAt: 0,
			}));

			return createElementRulePolicy(doc, rules);
		}

		it('keeps surrounding text translatable when an inline child is excluded', () => {
			const doc = createTestDocument(
				'<p id="root">Read the <span class="ad">sponsored offer</span> article.</p>',
			);
			const root = doc.getElementById('root') as Element;
			const runs = discoverTextRuns(root, { userExclusions: policyFor(doc, ['.ad']) });

			expect(runs.map(runText)).toEqual(['Read the ', ' article.']);
			expect(runs.every((run) => run.conflicts.length === 0)).toBe(true);
			expect(runs.every((run) => run.container === root)).toBe(true);
		});

		it('excludes a matching block and everything below it', () => {
			const doc = createTestDocument(
				'<main id="root"><p>Keep me.</p><aside class="promo"><p>Skip me.</p></aside></main>',
			);
			const root = doc.getElementById('root') as Element;
			const runs = discoverTextRuns(root, { userExclusions: policyFor(doc, ['.promo']) });

			expect(runs.map(runText)).toEqual(['Keep me.']);
		});

		it('applies the same rule to every matching element', () => {
			const doc = createTestDocument(
				'<div id="root"><p class="skip">One.</p><p>Two.</p><p class="skip">Three.</p></div>',
			);
			const root = doc.getElementById('root') as Element;
			const runs = discoverTextRuns(root, { userExclusions: policyFor(doc, ['p.skip']) });

			expect(runs.map(runText)).toEqual(['Two.']);
		});

		it('returns no runs for an excluded root', () => {
			const doc = createTestDocument('<div id="root" class="skip"><p>Text.</p></div>');
			const root = doc.getElementById('root') as Element;

			expect(discoverTextRuns(root, { userExclusions: policyFor(doc, ['.skip']) })).toEqual([]);
		});
	});

	describe('visibility', () => {
		it('rejects display:none subtrees declared through a stylesheet class', () => {
			const doc = createTestDocument(
				'<p>Visible <span class="hidden">invisible</span> tail</p>',
				'.hidden { display: none; }',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runText(runs[0] as TextRun)).toBe('Visible  tail');
		});

		it('rejects inline display:none and the hidden attribute without splitting the run', () => {
			const inline = createTestDocument('<p>A <span style="display: none">x</span> B</p>');
			expect(discoverTextRuns(inline.body)).toHaveLength(1);

			const hidden = createTestDocument('<p>A <span hidden>x</span> B</p>');
			expect(discoverTextRuns(hidden.body)).toHaveLength(1);
		});

		it('keeps visible descendants of a visibility:hidden ancestor', () => {
			const doc = createTestDocument(
				'<p>A <span style="visibility: hidden">hidden <b style="visibility: visible">visible</b></span> B</p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(describeTokens(runs[0] as TextRun)).toEqual([
				'text("A ")',
				'open(span)',
				'open(b)',
				'text("visible")',
				'close(b)',
				'close(span)',
				'text(" B")',
			]);
		});

		it('keeps the inline markup of an invisible anchor that contains visible descendants', () => {
			const doc = createTestDocument(
				'<p><a href="/x" style="visibility: hidden">Hidden <span style="visibility: visible">Link text</span></a></p>',
			);
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(describeTokens(runs[0] as TextRun)).toEqual([
				'open(a)',
				'open(span)',
				'text("Link text")',
				'close(span)',
				'close(a)',
			]);
		});

		it('drops an invisible inline pair without visible text from the emitted content', () => {
			const doc = createTestDocument('<p>A <a href="/x" style="visibility: hidden">gone</a> B</p>');
			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runText(runs[0] as TextRun)).toBe('A  B');
			expect(describeTokens(runs[0] as TextRun)).toEqual([
				'text("A ")',
				'open(a)',
				'close(a)',
				'text(" B")',
			]);
		});

		it('does not reject a root whose ancestors are only visibility-hidden', () => {
			const doc = createTestDocument(
				'<div style="visibility: hidden"><p id="root"><span style="visibility: visible">A</span></p></div>',
			);
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toHaveLength(1);
			expect(runText(runs[0] as TextRun)).toBe('A');
		});

		it('skips text that is invisible through inherited visibility', () => {
			const doc = createTestDocument('<div style="visibility: hidden"><p id="root">A</p></div>');
			const runs = discoverTextRuns(doc.getElementById('root') as Element);

			expect(runs).toEqual([]);
		});
	});

	describe('root validation', () => {
		it('returns no runs for an ignored root element', () => {
			const doc = createTestDocument('<div data-glyphlet-ignore id="root"><p>A</p></div>');
			expect(discoverTextRuns(doc.getElementById('root') as Element)).toEqual([]);
		});

		it('returns no runs when an ancestor above the root is excluded', () => {
			const doc = createTestDocument('<div data-glyphlet-ignore><p id="root">A</p></div>');
			expect(discoverTextRuns(doc.getElementById('root') as Element)).toEqual([]);
		});

		it('returns no runs when an ancestor above the root is display:none', () => {
			const doc = createTestDocument('<div style="display: none"><p id="root">A</p></div>');
			expect(discoverTextRuns(doc.getElementById('root') as Element)).toEqual([]);
		});

		it('treats the block role of a display:contents element as transparent', () => {
			const doc = createTestDocument('');
			const p = doc.createElement('p');
			p.append('Before ');
			const section = doc.createElement('section');
			section.style.display = 'contents';
			section.append('inside');
			p.append(section, ' after');
			doc.body.append(p);

			const runs = discoverTextRuns(doc.body);

			expect(runs).toHaveLength(1);
			expect(runs[0]?.container.localName).toBe('p');
			expect(runText(runs[0] as TextRun)).toBe('Before inside after');
		});
	});

	describe('cancellation and immutability', () => {
		it('rejects the traversal when the signal is already aborted', () => {
			const doc = createTestDocument('<p>A</p>');
			const controller = new AbortController();
			controller.abort();

			expect(() => discoverTextRuns(doc.body, { signal: controller.signal })).toThrow();
		});

		it('does not mutate the source DOM', () => {
			const doc = createTestDocument(
				'<article><h1>Title</h1><p>Text with <strong>bold</strong> and <a href="/x">a link</a>.</p></article>',
			);
			const before = doc.body.innerHTML;

			discoverTextRuns(doc.body);

			expect(doc.body.innerHTML).toBe(before);
		});
	});
});
