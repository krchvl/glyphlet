# Webpage Translation Architecture

## 1. Purpose and Scope

This document describes Glyphlet's webpage translation architecture and algorithms: DOM traversal, text segmentation, language detection, request scheduling, rendering, dynamic content handling, and original content restoration.

The goal is to translate webpage content without breaking document structure, interactive behavior, or website functionality.

This document complements `architecture.md`, `protocol.md`, `bergamot.md`, and `models.md`.

Core principles:

- The original DOM is website-owned and is never replaced wholesale.
- Translation is performed on logical text blocks, not individual Text nodes.
- Structured page segments use a constrained inline-markup representation and Bergamot HTML processing.
- Page attributes and arbitrary source HTML are never sent to the translation engine.
- Translation output is untrusted, even when it comes from the local engine.
- The renderer accepts only validated output with an unambiguous mapping to original DOM elements.
- Unsupported or ambiguous segments remain unchanged; no adjacent translated copy is inserted.
- The page-translation experience has one user-facing mode: Translated.
- Website mutations must not be lost during restoration, and stale results must not be applied.
- All translation is performed locally through Bergamot.

### 1.1. Component Responsibilities

| Component | Responsibility |
|---|---|
| DOM Traversal | DOM traversal and discovery of candidate text content |
| Segmenter | Logical text segment construction and constrained markup serialization |
| LanguageDetector | Source language detection |
| TranslationScheduler | Queueing, prioritization, batching, and request dispatch |
| TranslationService | Request coordination in Background |
| Bergamot Worker | Translation execution |
| Renderer | Rendering translated text in the DOM |
| MutationObserver Handler | Detection of original page mutations |
| RestorationManager | Restoration of original content |
| OutputCache | Reuse of previously translated results |

DOM Traversal, Segmenter, TranslationScheduler, Renderer, and MutationObserver Handler run in the Content Script.

TranslationService runs in Background and communicates with EngineHost. Bergamot Worker performs the actual translation.

The Content Script owns references to page DOM nodes and is the only component allowed to modify the page DOM.

### 1.2. Support Scope

The MVP targets ordinary HTML documents containing textual content.

The MVP does not provide full translation support for:

- closed Shadow DOM content;
- cross-origin iframe content;
- canvas and image text;
- arbitrary CSS-generated content;
- text available only through HTML attributes;
- complex interactive editors and applications with their own text models.

Open Shadow DOM remains outside this implementation. Accessible same-origin and cross-origin iframe documents participate in the tab translation described below.

## 2. DOM Traversal and Text Discovery

### 2.1. Traversal Strategy

A `TreeWalker` is used to discover text nodes while also inspecting elements.

Traversal must support:

- visiting Text nodes;
- inspecting their parent elements;
- excluding entire subtrees;
- avoiding content that must not be translated.

Using only `NodeFilter.SHOW_TEXT` is insufficient when entire element subtrees must be excluded. Element nodes must also be available to the traversal when subtree exclusion is required.

The initial traversal root is the main document, usually `document.body`. If the page has not created its body yet, initialization waits until an appropriate root element becomes available.

DOM Traversal must not mutate source nodes.

### 2.2. Logical Text Blocks

Translation is performed on logical text blocks rather than individual Text nodes.

Typical boundaries include:

- paragraphs (`p`);
- headings (`h1`–`h6`);
- list items (`li`);
- table cells (`td`, `th`);
- block quotes (`blockquote`);
- captions (`figcaption`);
- textual sections (`article`, `section`, `main`);
- other suitable block containers.

Nested block elements form separate segments. An outer container must not include the text of nested segments a second time.

For example:

```html
<article>
  <h1>Introduction</h1>
  <p>First paragraph.</p>
  <p>Second paragraph with <strong>emphasis</strong>.</p>
</article>
```

produces three logical segments rather than one segment for the entire article.

Adjacent paragraphs, table cells, and list items must not be merged because they have independent contextual boundaries.

For generic containers such as `div`, the nearest suitable text block is selected. Nested containers must not cause duplicated text.

### 2.3. Inline Elements

Inline elements are not necessarily translation boundaries.

For example:

```html
<p>
  Read <strong>this important</strong> paragraph.
</p>
```

The text and supported inline markup are sent to the translator as one structured segment. The sentence is not split into independent requests merely because it crosses a `strong` element.

The serializer emits only approved inline tag names. It escapes Text node content and strips all source attributes; it adds a generated opaque reference attribute to each serialized source element. The reference maps back to the original DOM element inside the Content Script and is not a page-provided identifier.

Anchor text is part of the same logical segment. The `a` tag is represented to Bergamot without `href`, `target`, `rel`, event handlers, classes, styles, or any other source attribute. The live anchor can later be reused by the renderer if the returned structure maps to it exactly once.

Text collection preserves source order and meaningful whitespace. The serializer must not concatenate raw `outerHTML` or normalize whitespace across inline boundaries.

Some elements remain segment boundaries regardless of CSS display, including `<br>`, nested block containers, and elements whose contents are excluded from translation. A block-level descendant of an inline element (for example a whole-card link such as `<a><div><p>…</p></div></a>`) is such a boundary: the block becomes the segment container, the inline wrapper is not serialized, and the wrapper node itself stays untouched in the DOM. This applies to block-styled elements on the serializer allowlist as well (for example a `display: block` label `<span>` inside a tab or navigation link): the span acts as the run container and its text is translated as the span's own segment, so such labels translate even though the wrapper anchor cannot be serialized. Empty and non-text inline elements are excluded unless a dedicated, tested representation is defined for them.

Inline-display elements that are not on the serializer allowlist (for example `<var>`, `<dfn>`, or custom elements) are treated as transparent: their text joins the surrounding run, but they are not serialized. A run that crosses such an element is structurally conflicted and excluded from translation at discovery: the renderer's ancestor-chain validation could never map its segments back, because the real DOM path between the container and the text contains an element the token stream does not represent. The same applies to text left inside an inline subtree whose serialization was dropped at a block boundary. Conflicted runs are counted in the run statistics (`counts.skipped`) and reported through the partial-translation status instead of producing segments that always fail to apply.

An inline element on the serializer allowlist whose subtree contains an excluded descendant (for example a link wrapping inline code, `<a><code>…</code></a>`) cannot be serialized either: the serializer has no representation for the excluded child. Such an element is treated as a run boundary instead of conflicting the enclosing run: it becomes its own run container rather than being serialized into the surrounding run. Discovery still visits its eligible descendants; only the excluded children stay untouched. Text before and after the container forms separate runs. This preserves SVG icons, inline code and citation styles while translating neighboring labels and citation prose.

Metadata elements — `TRANSPARENT_ELEMENTS` in `element-policy.ts`, currently `<base>`, `<link>`, and `<meta>` — are a separate category. They carry information only in attributes and render no text, so they must neither join the token stream nor interrupt the sentence they sit in. Discovery skips them before classification. They are not put on the exclusion list because excluded elements are run boundaries, which would split every paragraph that contains one of the Parsoid annotations measured on `en.wikipedia.org/wiki/Cat` (`<link rel="mw-deduplicated-inline-style">` inside paragraphs, 263 of them, and `<link rel="mw:PageProp/Category">`) into several shorter segments.

### 2.4. Text Node References

Each segment retains references to:

- the root DOM container;
- all contributing source Text nodes;
- every serialized inline element and its generated reference;
- the original text and relevant element structure;
- relevant link attributes that must remain unchanged while the request is pending.

These references are used only inside the Content Script. They are not sent through extension messaging.

The renderer uses element references to rebuild the translated inline structure, not to distribute translated words across source Text nodes. A stored text snapshot alone is insufficient because the DOM may change before translation completes. Renderer is bound to the document captured when it is created: a segment whose container has been adopted by another document is stale, including before its first application.

### 2.5. Text Normalization

Text is normalized before being sent to the translator.

Rules:

- preserve meaningful whitespace;
- remove redundant whitespace only when it does not change meaning;
- never merge separate logical blocks;
- preserve sentence and paragraph boundaries;
- preserve punctuation;
- avoid modifying numbers, URLs, and special sequences unnecessarily.

Original Text node values remain unchanged during text collection. Normalized text is used only as translation input.

## 3. Excluded Elements and Translation Boundaries

### 3.1. Hard Exclusions

The following elements and their subtrees are excluded from automatic translation:

- `script`;
- `style`;
- `noscript`;
- `template`;
- `iframe` elements and their fallback children in the parent document; iframe documents are processed independently;
- `canvas`;
- `svg`;
- `math`;
- `pre`;
- `code`;
- `kbd`;
- `samp`;
- `textarea`;
- `select`;
- `option`;
- form elements that accept user input or selection;
- elements with `contenteditable`;
- elements with `inert`;
- `aria-hidden="true"` alone is not an exclusion: it controls accessibility exposure, not visual visibility. Visible label text inside such elements is translated; CSS visibility, `hidden`, `inert` and hard exclusions still apply. Accessible names stored in attributes remain unchanged.

The following are also excluded:

- hidden DOM subtrees;
- Glyphlet's own UI elements;
- elements explicitly marked for exclusion (the `data-glyphlet-ignore` attribute and the per-site rules of §3.4);
- Glyphlet's own UI, including its registered page-injected picker;
- system and page-internal UI regions.

Visibility must not be determined only by the presence of the `hidden` attribute. Actual styles and ancestor state must also be considered. Computed styles should be cached during a traversal pass rather than recalculated for every Text node.

### 3.2. Interactive Elements

Interactive elements require an explicit policy.

`input`, `textarea`, `select`, form controls, and editable regions remain excluded from automatic page translation; their values are never translated. Button label text is translated through the button's own run container (the button is treated as a boundary like a block element): the label text nodes are the only thing touched, while the button element, its attributes, icons and event listeners stay untouched. Collapse headers and accordion toggles implemented as buttons therefore translate, which static text alone would leave in the source language (2026-11-20).

Anchor text (`a`) may be translated as part of its surrounding logical segment. The source `a` element is represented with a generated reference, but its URL and other attributes are not passed to Bergamot. The renderer must reuse the original anchor node, preserving its attributes and event listeners.

An inline element is renderable only when the validated Bergamot output contains exactly one compatible occurrence of its reference. If an anchor or another source element is missing, duplicated, changed to a different tag, or otherwise ambiguous, the entire segment remains unchanged.

Interactive nodes must never be cloned to imitate an original link or control. A segment that cannot preserve the original interactive node is unsupported; it does not receive a second translation block.

### 3.3. Visibility and Hidden Content

Elements that are not actually displayed to the user are excluded, including:

- `display: none`;
- `visibility: hidden`;
- `hidden`;
- hidden subtrees;
- elements inside a hidden ancestor.

Actual visibility checks account for styles and ancestors. Elements outside the viewport are not considered hidden: they may be translated later through visibility-based scheduling.

### 3.4. User-Defined Exclusions

Users can exclude elements from translation per site with CSS selectors. The rules are implemented in `src/shared/site-element-rules.ts`, the policy in `src/content/element-rules/policy.ts`, the selector generator in `src/content/element-rules/selector-generator.ts` and the picker in `src/content/element-rules/picker/`.

Scope and storage:

- A rule is bound to the **origin** of the document it was picked on (`location.origin`), not to a language pair, a dictionary or `dictionaryFingerprint`. The same rule applies to every translation of that origin.
- Rules live in `storage.local` under `page:elementRules` as a per-origin list of `{ id, selector, label, enabled, createdAt }`. At most 100 rules per origin, selectors at most 400 characters, labels at most 80 characters. Nothing but selectors is stored: no DOM references and no page text.
- Rules can be disabled, re-enabled and deleted from the popup. A disabled rule is stored but matches nothing.
- The Privacy action that clears page-translation preferences also removes this key.

Merge into the exclusion policy:

- Discovery treats a matching element exactly like a hard exclusion: the element and its whole subtree are untranslated, the element is a run boundary, and text before and after it stays translatable. An excluded inline child inside a paragraph therefore splits that paragraph into separate runs instead of conflicting the enclosing run.
- The policy is asked per element with a per-scan cache and is refreshed before every traversal, so elements added, removed or re-classed after the previous scan are judged against the current DOM and the current rule set.
- Every mutation rescan (`segmenter.segmentRoot`) goes through the same policy, so dynamically added elements that match a rule are never translated and an attribute change that makes or breaks a match is honoured on the next scan.
- In the renderer, a user-excluded subtree inside a translated block is a keepable non-token child: it re-enters the applied sequence as the original node by reference, and restoration is unchanged. No renderer change was needed for this; `renderer.test.ts` pins it.

Rule changes on a live page:

- A change that alters which elements the enabled rules cover restores the applied translation and re-runs it with the same pair (§13.1 transition, `refreshExclusions`). Blocks whose text is unchanged are served from the output cache, so only regions affected by the exclusions are requested again.
- A page whose translation the user stopped is restored instead of restarted: the applied output goes back to the original so no translated text stays inside a newly excluded region, but nothing is translated again behind the user's Cancel.
- A conflicting restoration keeps its region under the previous output; the fresh scan leaves renderer-managed content alone, so the conflict is reported through the existing restoration-conflict path rather than overwriting page changes.

Selector generation and the picker:

- The picker runs only in the top frame. Selectors are generated from stable anchors first (unique non-generated `id`, then identity attributes such as `data-testid`, `data-component` or `aria-label`, then a path anchored at the nearest stable ancestor id) and fall back to a positional `:nth-of-type` path only when nothing stable exists. `html` and `body` cannot be picked.
- An element that covers the content — a consent banner, a modal backdrop, a sticky header, a full-row button — captures every hit test at the point, and the content it covers is often `pointer-events: none`, which no hit test reports at all. Holding Alt (Option on macOS) resolves the point against the stack from `elementsFromPoint`: the picker ignores the covering element and its ancestors, takes the nearest element of another branch, and descends into it by geometry to the deepest element whose box contains the pointer. That descent is what reaches content marked `pointer-events: none`, because it never relies on hit testing. Releasing the modifier returns to the normal target, and nothing on the page is modified, so no styles have to be restored. A click with the modifier held confirms the same element the hover resolves, and `html` and `body` are never offered as a result.
- The picker lets the user choose either the single element or a selector covering its look-alikes. It shows the candidate selector, the picked element's label and the number of matches. The solid outline always marks the picked element, even when its selector covers several, and every other match gets a dashed outline. A right-click on a page element pins it as the selection, so it stays selected while the pointer moves elsewhere; any further right-click unpins it and hovering resumes. The pinned element is highlighted with a solid box. Clicking an element excludes it whether or not anything is pinned, and the panel's Save confirms the candidate it shows, so the scope can be applied without aiming at the page again. A selector that matches nothing excludes nothing, and Save stays disabled while the candidate matches nothing.
- The panel carries no level controls: two modifiers move the selection instead. Holding Alt (Option on macOS) goes behind a covering layer into the content, and holding Shift goes the other way, up to the element that contains the one under the pointer, which is what replaces the former parent and grandparent steps. Pointing at a container's own area with Shift held steps up again from that container.
- The picker is temporary extension-owned UI in an open Shadow DOM host appended to the document. The host carries `data-glyphlet-ignore` and is also registered in `src/content/owned-ui.ts`; discovery treats registered roots as Glyphlet UI even if the attribute is removed, so the picker can never be discovered. Closed Shadow DOM is not treated as a security boundary: the picker only reads what the content script can already read.
- Clicks, pointer presses, the page context menu and Escape are captured and stopped while the picker is open, so the site's own action never runs. All listeners are removed with one `AbortController` and the host is detached on confirm, cancel, Escape, SPA navigation and runtime disposal.
- Starting the picker closes the popup, so a confirmed pick reopens it: the background opens the popup of the sender tab's window after it stores the rule. The page screen keeps its stored preference, so the popup comes back on the screen the pick started from, with the new rule listed. A cancelled picker reopens nothing.

Frames:

- Each document applies the rules of its own origin. A rule created on the top document never applies to a cross-origin child document, because that document has a different origin. The picker does not run inside child documents; excluding content of a same-origin frame requires a rule whose origin is the frame document's origin.
- A rule whose selector no longer matches anything on the current document is kept and simply matches nothing; it is never deleted automatically.

## 4. Language Detection and Grouping

### 4.1. Language Resolution Priority

The source language is resolved in this order:

1. Explicitly configured source language.
2. `lang` attribute of the nearest applicable element.
3. Inherited `lang` attributes from ancestor elements.
4. `document.documentElement.lang`.
5. Automatic language detection based on segment content.

If the language cannot be detected reliably, the segment is not automatically translated or requires an explicitly configured source language.

### 4.2. Language Inheritance

The `lang` attribute may appear at any level of the DOM tree.

Language resolution must account for the nearest applicable inherited value. A nested element with its own `lang` value may contain a different language and must be treated as a separate language group.

For example:

```html
<p lang="en">
  This is English.
  <span lang="de">Das ist Deutsch.</span>
</p>
```

The nested German text must not automatically be sent as English.

### 4.3. Automatic Detection

Automatic language detection is applied to sufficiently long text segments or combined fragments from the same context.

Short strings, names, numbers, and isolated words are often insufficient for reliable detection.

When the detection result is ambiguous, Glyphlet must not confidently assign a language based on a weak signal.

The specific LanguageDetector library or model is selected separately. In the MVP, language detection must run locally without sending text to a third-party service.

### 4.4. Language Grouping

Segments are grouped by source and target languages.

Segments with different source languages must not be combined into a single translation request.

An explicitly selected source language takes priority over automatic detection, except for segments with explicit local `lang` metadata unless the user's configuration explicitly forces all text to be treated as one source language.

Segments already matching the target language are skipped.

## 5. Segmentation and Translation Payloads

### 5.1. Segment Structure

Each logical segment contains:

- `segmentId`;
- a reference to its root DOM container;
- references to source Text nodes and serialized inline elements;
- original text and source-structure snapshot;
- constrained serialized input (plain text or inline HTML);
- in-memory reference map for original elements;
- detected source language;
- target language;
- generation/version;
- current status;
- priority;
- internal input format (`text` or `html`).

The input format is an implementation detail, not a user-selectable translation mode.

`segmentId` must be unique within the current document and translation session.

### 5.2. Segment Size

Oversized blocks must not be sent as unrestricted requests.

When a segment exceeds the configured limit, it is split into smaller units at the following boundaries where possible:

1. paragraph boundaries;
2. sentence boundaries;
3. other natural text boundaries.

Splitting must not arbitrarily divide words.

The maximum segment size depends on Bergamot limitations and performance measurements for the selected models. A single global limit may not be suitable for all models.

In addition to the size limit, every structured segment carries at most one reference marker (the marker budget). The pinned engine duplicates or empties markers on multi-marker inputs when alignment is discontinuous (bergamot.md §6.5), so after the size pass, a chunk holding more than one marker is re-split at sentence boundaries and at depth-0 boundaries directly before an inline element. A span that cannot be split further (nested inline markup inside one sentence) ships as is; when the engine mis-reconstructs such a segment's markers, the controller retries with progressively smaller fallback segments: every top-level inline element becomes its own segment (the element stays in place, preserving links and emphasis) and every group of adjacent container text nodes becomes a plain-text segment; every meaningful source range must be covered exactly once or the fallback is abandoned and the original segment stays failed. The fallback sub-segments are the accounting unit for that region — the rejected parent is not counted. A fallback child rejected for marker corruption may be split again only when every resulting child has strictly fewer inline markers than its parent. This makes retry depth finite; plain-text failures and splits that make no structural progress stay failed.

The same decreasing-marker fallback applies when Background rejects the engine output with `TRANSLATION_FAILED` and `details.reason: 'html-structure'`, including a missing or duplicated marker on either translation leg. The rejected output is never rendered. Only a current segment and generation may create fallback children; cancelled or superseded work cannot restart translation, and stale fallback children remain ineligible for further splitting.

### 5.3. Translation Context

Sentences within one logical block should retain as much context as the request size permits.

Individual Text nodes must not be translated separately: HTML can split a single sentence across multiple inline elements, and translating those fragments independently reduces translation quality.

For a structured segment, the serialized inline markup is submitted as one string and the worker receives `options.html: true`. For a plain-text segment, HTML processing remains disabled. The format must be explicit in the typed request contract; it must never be inferred by inspecting whether a string happens to contain angle brackets.

The generated markup is a narrow transport representation, not a copy of the page's HTML. DOM references and source attributes remain in the Content Script.

### 5.4. Payload Contract

A translation request contains:

- request identifier;
- segment identifier;
- source and target languages;
- normalized text;
- selected model or route identifier;
- generation/version for freshness validation.

Transport message contracts are defined in `protocol.md`.

The Content Script must not send arbitrary DOM objects through runtime messaging. Only the serialized segment string and necessary metadata are transmitted. DOM node references and the element-reference map remain inside the Content Script.

The `translation.start` contract carries the explicit `format: "text" | "html"` discriminator (protocol.md §6.1): the background enables Bergamot HTML processing only for `html` segments and never interprets `text` segments as markup. The format travels through the typed request contract and is never inferred by inspecting whether a string happens to contain angle brackets.

## 6. Translation Scheduling and Batching

### 6.1. Scheduler Responsibilities

TranslationScheduler is responsible for:

- adding segments to the queue;
- prioritization;
- grouping compatible requests;
- limiting batch size;
- preventing duplicate requests;
- cancelling stale work;
- handling progress and errors.

### 6.2. Request Grouping

Segments may be grouped into a batch when they share the same:

- source language;
- target language;
- model route;
- compatible runtime configuration.

A batch must have limits on the number of segments and total text size.

Grouping must not merge different DOM segments into a single string: results must remain individually associated with their source segments.

### 6.3. Concurrency

The MVP uses a sequential translation queue per Bergamot Worker, as specified in `bergamot.md` and `models.md`.

The Scheduler may prepare the next batch in advance but must not create an unbounded number of concurrently executing tasks.

The page runtime dispatches up to two scheduler operations at once. In Chromium the offscreen host composes those operations over a pool of at most two engine workers, so two translations can execute in parallel; the per-worker queue stays sequential, and a single in-flight request still runs on one worker with no second worker created (`bergamot.md` §15.8). In Firefox the host keeps one worker, so the second operation only overlaps its own per-request preparation — model availability checks, engine initialization and model-load probes — with the engine work of the first one. Settlements may arrive out of order either way; every subscriber is validated against its segment generation and acceptance epoch individually before its result is applied.

Cancelling operations retain their own request identity and occupy a concurrency slot until settlement, even when the same payload is queued again. A replacement cannot overwrite an older pending cancellation or hide it from later cancellation commands.

Concurrency can be increased further only after profiling and confirmation of thread safety in the selected WASM build.

### 6.4. Backpressure

When text discovery is faster than translation:

- the scheduler queue is bounded (by queued segment count, total queued characters, and subscribers per merged operation);
- duplicate segments are merged into a shared operation;
- overflow is lossless: a segment that does not fit is never dropped, the controller retains it in a pending pool and re-offers it as dispatched operations settle;
- stale entries are removed;
- newly visible segments receive higher priority.

The only condition that discards a dispatched segment is cancellation (stop, restore, navigation, superseding rescan); overflow must not lose work.

The pending pool and the segment registry scale with the amount of discovered page content — they hold references and payload data the page's own DOM already implies — while the scheduler queue itself stays bounded. Superseded and removed pooled segments are released when they leave the registry, without waiting for an engine request to settle. Repeated rescans of the same content are served from the output cache and do not accumulate.

## 7. Visibility-Based Prioritization

### 7.1. Visibility Detection

`IntersectionObserver` is used to determine whether a text block intersects the viewport.

The Scheduler distinguishes:

- visible segments;
- segments near the viewport;
- segments far outside the viewport.

`IntersectionObserver` reports geometric intersection. It does not guarantee that an element is unobscured or visually perceivable in every sense.

The MVP does not need `trackVisibility`: it has limited support and additional computational costs.

### 7.2. Priority Levels

Recommended priority levels:

| Priority | Description |
|---|---|
| `visible` | Segment is inside the viewport |
| `near_viewport` | Segment is close to the viewport and may be needed soon |
| `document` | Other meaningful page text |

Segments currently visible to the user are translated first. A queued operation shared by several segments uses the highest priority of its remaining subscribers; cancelling the visible subscriber recalculates that priority.

`rootMargin` is selected based on measurements. It should allow translation to start before a block enters the viewport without causing the entire page to be translated in advance.

### 7.3. Priority Recalculation

Pending segment priorities are recalculated during scrolling.

An active translation is not cancelled merely because its segment leaves the viewport. Cancellation is reserved for stale data, translation-configuration changes, or an explicit stop action.

### 7.4. Fallback

If IntersectionObserver is unavailable or cannot be used for a particular element, the Scheduler uses document order with bounded processing.


## 8. Single-Mode Rendering and Inline Markup

### 8.1. One User-Facing Mode

Page translation has one user-facing rendering mode: **Translated**. It replaces eligible source content in place while preserving supported inline structure and original interactive elements.

A segment is not classified as unsupported merely because it contains formatting or a link. Eligibility and renderability are separate checks:

- eligibility determines whether the source content should be translated;
- renderability determines whether the returned structure can be applied without losing source semantics or DOM behavior.

A segment that fails either check remains unchanged. Glyphlet does not append an adjacent translation, hide the source text, or switch to another display mode. Partial page translation is preferable to displaying duplicate content or corrupting a segment.

### 8.2. Plain-Text Rendering

A segment consisting only of plain text is applied in place by mutating `Text` node values. No `Text` node is removed, inserted, or moved. For every touched node the renderer keeps a record with the node's original value and the applied spans in original-value coordinates: the translation becomes a span on the first touched node, and the remaining touched nodes are consumed as empty spans. The node value is assembled from the original value and the applied spans, so the segments of one oversized run can be applied in any order, partially, and with translations of any length. A multi-node segment is accepted only when its ranges are adjacent siblings; an unrepresented node between the ranges makes the segment unsupported, because the renderer cannot distinguish a harmless comment from a framework-controlled DOM marker.

The result is always applied as `Text` node content, never interpreted as HTML.

### 8.3. Structured Inline Rendering

Segments containing supported inline elements use Bergamot's HTML processing mode. Bergamot parses the source markup, translates the text, and reconstructs inline tags using its internal source-to-target hard alignment. Glyphlet must not create its own word-to-Text-node alignment or distribute a translated string across original Text nodes.

The structured path follows this contract:

1. Segmenter serializes only a narrow allowlist of inline tags. Text is escaped; source attributes are removed. Every serialized source element receives a unique opaque reference marker. The marker is generated by Glyphlet and exists only in the translation payload, not on the live page.
2. The original element references and their tag names remain in a Content Script registry. Source attributes such as link URLs, targets, relations, classes, styles, and event handlers are never sent to Bergamot.
3. The worker translates the serialized string with `options.html: true`. The pinned build's handling of the marker attribute must be verified with real-engine tests before this path is enabled.
4. Renderer sanitizes the returned markup into an inert `DocumentFragment` using the strict allowlist in `security.md`. It does not use `innerHTML`, `outerHTML`, or `insertAdjacentHTML`.
5. Renderer validates every returned element, attribute, and reference marker. Every marker must resolve to a source element of the same tag name and must occur exactly once. The relative ancestor/descendant relationships between marked source elements must also remain compatible with the original structure; a marker cannot be moved under a different marked ancestor merely because it is unique. Unknown, missing, duplicated, malformed, or structurally incompatible references invalidate the entire segment.
6. After source freshness and generation checks pass, Renderer builds the translated child structure with DOM APIs. It reuses the original referenced elements rather than cloning them, preserving their identity, attributes, and event listeners. Translated words remain new Text nodes; they are not heuristically assigned to source Text nodes.
7. Children of the segment parent that the serializer deliberately dropped from the token stream (whitespace-only text, comments, excluded subtrees, contentless inline pairs) re-enter the translated sequence as the original nodes themselves, moved into place at their original DOM positions; they are never cloned, dropped, or appended out of order. A filler whose neighbors on both sides are meaningful text nodes cannot be placed back precisely, because the serializer merges those nodes into one payload text run: that source shape is rejected fail-closed. The plain-text path keeps interleaved non-text nodes at their positions and records the whole translation in the first covered range, because splitting translated text back across source nodes is prohibited.
8. The source block is committed only after all validation succeeds. Any failed check leaves the whole segment unchanged.

The exact marker format is an internal implementation detail. It must not be exposed as a stable page attribute or accepted from page-controlled DOM.

### 8.4. Links and Other Interactive Content

Links are supported only through identity-preserving reuse of the original `a` node. This preserves the real `href`, target, relation, event listeners, and application behavior without exposing those attributes to the translation engine.

Bergamot may reopen or split a source tag when target-word alignment is discontinuous. If that produces more than one output occurrence for the same link marker, Glyphlet cannot safely reuse one live anchor in multiple positions. The whole segment must remain untranslated; Renderer must not clone the link or invent replacement behavior.

The same conservative rule applies to other source elements whose identity or behavior must be preserved. Buttons, form controls, editors, custom elements, media, and arbitrary interactive widgets remain excluded.

### 8.5. Limits of HTML Alignment

Bergamot's HTML processing is a useful alignment mechanism, not a guarantee of perfect semantic reconstruction. It transfers source tag stacks to target subwords using hard alignment, handles some empty and void tags separately, and may introduce sentence boundaries around block-like tags. Its own documentation describes HTML restoration as imperfect.

Consequently:

- only explicitly supported inline tags are serialized;
- block boundaries are handled by Segmenter, not embedded as arbitrary nested page markup;
- empty, void, custom, and non-text elements remain excluded unless separately tested;
- marker preservation, nested tags, reordered phrases, discontinuous formatting, and links require real-runtime regression tests;
- ambiguous output is rejected instead of being repaired with position-based or text-similarity heuristics.

Bergamot's JavaScript bindings expose sentence ranges, but not the internal word-level alignment map. Glyphlet must rely on the engine's reconstructed markup and structural markers, not invent a second alignment algorithm.

### 8.6. Renderer Ownership

Renderer does not insert a parallel translation container. It records the original DOM nodes and the exact child structure it applies to each modified parent.

No ownership marker is added to live website elements. Internal WeakMaps or equivalent private records track renderer-owned mutations and prevent the MutationObserver from treating them as new source content.

Renderer never replaces the entire page, reparses a saved page snapshot, or uses broad selectors to locate output.

## 9. MutationObserver and Dynamic Content

### 9.1. Observer Scope

MutationObserver watches changes within the page content root.

The MVP observes:

- `childList`;
- `characterData`;
- `subtree`;
- `attributes` limited to a bounded filter (`class`, `style`, `hidden`, `aria-hidden`, `open`, `aria-expanded`, `lang`).

Broad observation of all attributes is disabled by default because it may generate substantial event traffic on dynamic websites.

Attribute mutations drive the visibility rescan: when the effective visibility of a mutated element flips (or the first observed mutation finds a visible text-bearing element), the nearest block container is re-scanned. Navigation dropdowns, drawers and tabs reveal server-rendered hidden content through a class or aria change on an ancestor, so the rescan alone is not enough: discovery reports every skipped hidden element that carries meaningful text, the controller keeps a bounded set of them (256), and each tracked element is re-checked against the mutated subtree on attribute mutations. A tracked element that became visible is re-scanned by itself under a relaxed region check: the revealed region was hidden during every earlier scan, so no live segment can cover its text, and only renderer-managed nodes or live containers inside the region block the rescan. Ancestor containers that merely enclose it — a translated navigation item around its dropdown — do not. When the revealed region does intersect applied content (a hidden inline revealed inside an already translated block), the controller first restores the invalidated segments of that region through the renderer and re-checks: a clean restoration returns the region to its original DOM and the fresh segmentation proceeds; a conflicted or discarded restoration keeps the region blocked. A batch that reaches the same container through both the visibility flip and the hidden-element watch runs only the revealed rescan, because the plain rescan invalidates the region's segments before they could be restored. A `lang` attribute change is observed alongside visibility attributes: the mutated element's block container — and, for an ancestor change, every descendant segment container — is invalidated and re-scanned, so pending work re-segments with the fresh language metadata (and is skipped when the new language is incompatible with the source), while regions with applied content stay blocked by the region check. Apply-time freshness additionally rejects a result whose segment language no longer matches the live document metadata. Tracking is one-shot per element and cleared when translation is stopped.

The same observer also watches only `lang` on ancestors of the content root, including `body` and `html` when they are outside that root. Their language changes invalidate pending descendant segments through the root, so fresh segmentation captures the new inherited metadata. No content outside the root is traversed. All observation targets are disconnected together on stop or disposal.

The observer starts after the initial content root has been identified and is disconnected when translation is stopped or the page context is disposed.

### 9.2. Added Nodes

When new DOM nodes are added:

1. Check whether the mutation belongs to Glyphlet.
2. Exclude subtrees that are not eligible for translation.
3. Segment new eligible blocks.
4. Resolve source languages.
5. Add new segments to the Scheduler.

Added nodes must not trigger a complete document traversal.

An addition inside a block with pending segments invalidates and cancels those segments before re-segmenting the nearest enclosing registered container. The updated snapshot includes the added text or inline element, and late results from the old segments are ignored. A container with renderer-managed content stays excluded from this rescan; already translated sibling blocks retain their output and restoration records. After a rescan, both pending work and skipped segments contribute to the page state, including when no new request is necessary.

Removing a source node also cancels and forgets its affected segments. Surviving containers of unapplied segments are collected across the removal batch and re-segmented after the removed segments are forgotten. Detached containers are not retried, and regions with renderer-managed content remain protected. Restoration uses the new snapshot, so website-deleted nodes are never reintroduced.

### 9.3. Character Data Changes

When a Text node changes:

- the affected segment is invalidated;
- its generation/version is incremented;
- pending requests for the old version are cancelled or marked stale;
- the updated text is segmented and queued again.

If the website changes text while translation is running, the old result must not be applied over the new content.

### 9.4. Extension-Owned Mutations

MutationObserver also receives notifications for changes made by Glyphlet.

To prevent processing loops:

- extension-owned elements have dedicated markers;
- their subtrees are excluded from re-segmentation;
- expected values are tracked for Text nodes modified by the extension;
- processing is skipped when a mutation matches an expected Renderer update.

MutationObserver must not simply be disconnected for the entire rendering period: website changes occurring at the same time could be lost.

### 9.5. Mutation Batching

DOM changes are grouped and processed after the current mutation cycle. Visibility-affecting attribute changes on the same element are coalesced within the batch, and computed styles are read at most once per element in that batch. Hidden-element tracking releases disconnected elements and elements moved outside the observed root, including before accepting replacements at the tracking limit. A tracked panel remains pending while any ancestor is hidden or has `display: none`; `aria-hidden` alone does not prevent a visually revealed panel from being rescanned.

Repeated changes to the same segment are coalesced: only the latest version is processed.

Debouncing or rate limiting is applied when a page is highly dynamic.

### 9.6. Removed and Detached Nodes

When a source block is removed or detached from the document:

- the segment is removed from the queue;
- an unfinished translation is cancelled if no longer needed;
- results for detached nodes are discarded;
- references to unused DOM nodes are released.

### 9.7. SPA Navigation

Single-page applications require handling transitions where the URL or main content changes without a full page reload.

When a new page context or significant root content replacement is detected:

- current requests for the previous context are invalidated;
- extension-owned output from the previous context is removed;
- a new document generation is created;
- the changed area is scanned again.

Glyphlet must not rely only on `popstate`: many SPAs modify the URL and DOM without a standard history navigation event.

## 10. Original DOM Restoration

### 10.1. Restoration Principles

RestorationManager restores the original page presentation when:

- translation is disabled;
- the language pair changes;
- translation configuration changes;
- the page is rescanned;
- SPA navigation occurs;
- translation is stopped or fails.

The main rule is that Glyphlet only reverts changes it made and that have not subsequently been changed by the website.

An outdated snapshot must never overwrite newer page data.


### 10.2. Structured DOM Restoration

For each parent whose child structure is modified, Renderer records:

- the parent node reference;
- the original child-node references and their order;
- the exact child-node sequence applied by Glyphlet;
- the segment generation and source snapshot;
- the original references of inline elements moved into the translated structure.

Restoration proceeds from the deepest modified parent toward the segment root. A parent is restored only if it is still connected to the expected document context and its current child structure still matches the structure applied by Glyphlet. The original child nodes are reattached by reference; a saved HTML string is never used.

If the website or user modifies a translated subtree, Glyphlet must not overwrite that change with an outdated snapshot. The conflicting parent is left as-is and reported as a partial restoration conflict. Ancestors and unrelated segments may still be restored when their own ownership checks pass.

Restoration never retrieves a saved source node that page code has reparented elsewhere, including into a `DocumentFragment`. That transaction is conflicted, preserving the node at its new location. Parent and text records retain their owning document; nodes adopted into another document are discarded without writing into it.

The implementation must define how conflicts propagate across nested modified parents and test cases where a framework replaces, moves, or edits an inline element during translation.

### 10.3. Plain-Text Restoration

Restoring a plain-text segment reverts the applied spans of that segment and reassembles the node value from the original value and the remaining spans. The restoration is conditional:

- verify that the Text node is still connected to its recorded document and still has the parent recorded at capture time; the renderer never moves these nodes, so no positional anchors are required on this path;
- verify that its current value still equals the assembled expected value of all applied spans;
- apply the restoration only when both checks pass;
- otherwise leave the page's newer value untouched.

A failed verification is a final decision. The node record is replaced by a tombstone that keeps no DOM references, the decision applies to every segment sharing that node, and later restoration attempts report the conflict without re-checking or rewriting the node. Conflict granularity is the whole node: the renderer cannot attribute an external edit to a single span.

When a segment is explicitly discarded, its spans remain part of the assembled value as unmanaged content: the page keeps showing the discarded translation, and restoration of the remaining segments reassembles the node around it. A tombstone holds the node only through a weak reference and is dropped once the segment's conflict is explicitly forgotten.

### 10.4. Partial Restoration

If part of the page has changed since translation, restoration applies only to parents that remain under Glyphlet's control.

The entire page DOM must never be rolled back using a saved HTML snapshot or by replacing `innerHTML`. Such operations can remove event handlers, invalidate DOM references, lose user changes, and break SPA behavior.

## 11. Selection and Editable Field Translation

### 11.1. Text Selection Translation

Users can request translation of selected page text independently of full-page translation.

Process:

1. Content Script reads the current Selection.
2. It verifies that the selection is not empty and does not belong to Glyphlet UI.
3. It extracts the selected text.
4. It resolves source and target languages.
5. It sends a separate translation request.
6. It displays the result in the extension UI.

Selection translation must not modify the original page text automatically.

For the MVP, the primary result presentation is the extension UI. Replacing the selection with translated text may be added as a separate explicit user action.

Selections spanning multiple independent editors or inaccessible Shadow DOM boundaries are not guaranteed to be supported.

### 11.2. Editable Fields

Automatic webpage translation does not touch:

- `input`;
- `textarea`;
- `contenteditable`;
- elements inside an editing host;
- documents with active `designMode`.

A separate user-initiated flow handles these elements.

Users may request translation of:

- the entire field contents;
- selected text inside the field;
- an explicitly selected fragment.

By default, the result is displayed separately and does not replace user content.

### 11.3. Explicit Replacement in Input and Textarea

Simple text fields may support explicit insertion of a translation in place of a selected range.

Before insertion, Glyphlet must:

- save the original field value;
- save selection boundaries;
- verify that the field has not changed since translation started;
- verify that the current range still matches the original selection.

`setRangeText()` is used for range replacement where supported by the relevant input type.

Standard input-related DOM events may be dispatched after modification, but synthetic events are not equivalent to user input. React and other controlled-input implementations may overwrite the value from their own state.

Therefore, the MVP must provide a safe preview/copy flow. Automatic insertion is enabled only where its behavior has been verified.

### 11.4. Contenteditable

`contenteditable` requires separate handling because its contents may contain complex nested markup and editor-specific logic.

In the MVP:

- it is excluded from automatic page translation;
- translation is only initiated by an explicit user action;
- results are displayed separately by default;
- editing the content is allowed only as a separate explicit action and after revalidating the source selection.

Glyphlet must not automatically apply a translation while the user is still editing the content.

## 12. Stale Results, Versioning, and Cancellation

### 12.1. Segment Generation

Each segment has a generation/version that is incremented whenever its source text or translation configuration changes.

A request carries the generation that existed when it was submitted.

A result may only be applied if:

- the source DOM container still exists;
- the captured source nodes and their relevant parent/child relationships still match the submitted snapshot;
- the source text and relevant link attributes have not changed;
- the generation has not changed;
- source and target languages have not changed;
- the model and route remain compatible;
- the requested input format and renderer policy are unchanged.

### 12.2. Stale Result Rejection

If any condition fails, the result is stale and must be discarded.

A stale result must not overwrite:

- text changed by the website;
- user input;
- a newer translation;
- content after SPA navigation;
- a segment with a newer request.

### 12.3. Cancellation

Cancellation is triggered by:

- disabling translation;
- restoring the original page;
- changing source or target language;
- changing or removing a segment;
- SPA navigation;
- changing the translation configuration;
- an explicit user action.

The Scheduler removes pending tasks. Active requests are cancelled through the messaging protocol defined in `protocol.md`.

Cancelling one request must not disrupt other requests using the same Worker.

### 12.4. Request and Segment Identity

`requestId` correlates requests and responses as defined in `protocol.md`.

`segmentId` identifies a logical page segment.

`generation` distinguishes the current segment state from earlier versions.

These identifiers are not interchangeable.

### 12.5. Output Cache

OutputCache may store translation results in Content Script memory.

The cache key includes:

- normalized source text;
- source and target languages;
- model revision;
- translation parameters that affect the result.

The cache must not be reused when the model revision or relevant parameters change.

For the MVP, the cache is size-limited and exists only for the current page session. The character budget includes the stored key and translated output. An individual entry larger than that budget is not admitted and does not evict existing entries, including a previous answer under the same key. Source text and translations are not written to persistent storage without a separate decision.

An echoed dictionary fingerprint is adopted only for a live segment whose result reaches the renderer freshness checks. Responses from cancelled, superseded or removed subscriptions do not change the current fingerprint or evict a newer run's cached output.

## 13. Page Translation State Machine

Page translation states:

| State | Description |
|---|---|
| `idle` | Translation is inactive |
| `detecting` | Initial traversal and language detection are running |
| `translating` | Translation requests are running and results are being rendered |
| `translated` | All eligible segments have been processed |
| `partially_translated` | Some segments were skipped or remain unprocessed |
| `restoring` | Original page content is being restored |
| `error` | An error prevents the operation from continuing |

The `translated` state means all eligible segments known at the time of evaluation have been processed. On a dynamic page, new segments may appear later and move the page back to `translating` or `partially_translated`.

Page state does not replace individual segment statuses or long-running model download operation states.

### 13.1. Operation Trigger and Control

The user-facing trigger is the popup current-page screen. The nonvisual content coordinator owns preparation, resource waiting and pending intent, while the existing page controller remains authoritative for translated DOM and restoration. Popup closure does not cancel accepted work; see `content.md` §6.1 and `protocol.md` §6.8.

Operation-level semantics:

- **Start** begins a fresh run. Repeating it with the same language pair while translated is a no-op, and from `partially_translated` it retries the remaining segments. A different pair restores the previous translation first and then restarts. From `error` with the same pair it retries the failed work; `error` stores the last request-level `ProtocolError` code and details in the snapshot so the trigger can react (for example, drive a model download).
- **Cancel** (`stop()`) stops the run and keeps already applied segments on the page: the state becomes `partially_translated` (or `translated` when everything had already landed) whenever content was applied, and `idle` only when nothing was applied. Restoring stays a separate explicit action, so the trigger never claims the page is original while translated content remains visible. While applied content remains on the page, the controller keeps its mutation and URL-change tracking alive: a later SPA transition restores the original content and re-translates the new page state the same way an active run does, dynamic content is translated, and dynamic reveals continue to work; the tracking stops only when nothing is applied, on an explicit restore, or on disposal. Late settlements from the cancelled requests are rejected by the acceptance epoch. A late request-level failure settles without live subscribers after a cancel wave (stop, restore, navigation, superseding start), and such a settlement never moves the controller to `error` and never cancels the work of a run started after the cancellation: halting on a request-level error requires at least one subscriber from the current acceptance state.
- **Restore** returns the page to `idle`; a partial restoration keeps the state `idle` and reports `restored: false` to the trigger, which surfaces a human-readable warning.

Cancellation marks both scheduler subscriptions and live segments waiting for queue capacity as deferred. A same-pair Start retries all deferred work and preserves already applied segments; queue overflow cannot silently remove segments from retry or progress accounting.

The source language `"auto"` is resolved once, in the background, from the page's declared language metadata (`document.documentElement.lang` primary subtag). A page without that metadata fails the start with `SOURCE_LANGUAGE_UNDETECTED` and the popup asks for an explicit source; content-based language detection remains a separate future task.

## 14. MVP Decisions Summary

| Area | Decision |
|---|---|
| DOM traversal | TreeWalker with element and text filtering |
| Translation unit | Logical text block |
| Inline elements | Supported inline markup is serialized with opaque element references |
| Block boundaries | Paragraphs, headings, list items, table cells, and nested blocks |
| Hard exclusions | Scripts, styles, code, forms, editable content, media, and hidden subtrees |
| Language resolution | User setting, inherited `lang`, document language, local detection |
| Language grouping | Separate source/target language groups |
| Segmentation | Sentence-aware splitting for oversized blocks |
| Batching | Same language pair and compatible route |
| Worker concurrency | Sequential translation queue per worker; up to two engine workers in the Chromium offscreen pool |
| Visibility | IntersectionObserver-based prioritization |
| User-facing page mode | One Translated mode |
| Plain-text rendering | Replace text through Text nodes with conditional restoration |
| Structured rendering | Bergamot HTML processing plus strict sanitization and element-reference validation |
| Links | Reuse original anchor only when its output reference is unique |
| Unsupported segment | Leave original segment unchanged; no adjacent translation fallback |
| HTML input | Constrained inline markup only; arbitrary page HTML is never sent |
| Dynamic content | MutationObserver for childList and characterData |
| User exclusions | Per-origin CSS-selector rules in `storage.local`, merged into the hard exclusion set; picker in a Shadow DOM host |
| Own DOM mutations | Tracked by private renderer records and excluded from reprocessing |
| Restoration | Restore saved node references only while Glyphlet still owns the applied structure |
| Selection translation | Explicit user action, result displayed separately |
| Editable fields | Excluded from automatic page translation |
| Editable field replacement | Explicit and conditional |
| Stale results | Reject using DOM identity, source snapshot, and generation |
| Cancellation | Queue removal and request cancellation |
| Output cache | Bounded in-memory cache |

## 17. Translation across iframe documents

A tab has one background-owned translation run (`frame-coordinator.ts`). Each participating document has its own Content Script controller, segment registry, renderer and cache; all documents use the existing TranslationService and EngineHost. No engine, model manager or model selection is created per frame. The popup controls send commands through the nonvisual coordinator in frame 0; it sends Start, Cancel, Restore and aggregate state requests through the background.

The source/target pair and dictionary fingerprint are shared. Existing segment language filtering applies within each document: valid tags with a different primary language are skipped, regional variants such as `en-US`/`en` match, and missing or malformed tags are unknown rather than exclusion signals. A child document does not inherit its parent's DOM language or trigger additional model downloads.

The coordinator reconciles `webNavigation.getAllFrames()` on start, navigation completion, frame-change notifications and state requests. Each active document observes iframe additions/removals and `src`, `srcdoc`, `sandbox` changes in its own DOM, coalescing notifications over 50 ms; iframe `load` is another signal. Notifications received during an active reconciliation set a pending flag and trigger another frame snapshot. A sync task runs at most two passes; remaining notifications are deferred by 50 ms, yielding the tab queue between passes. Cancellation, tab removal and coordinator destruction prevent stale follow-up work. It never reads a cross-origin child's DOM. New or replaced documents join an active run; Cancel and Restore disable joining. Removed documents leave aggregation and their outstanding requests are cancelled where possible.

Identity consists of tab/frame addressing, browser `documentId` when available, and the runtime's random document `sessionId`. Translation generations are separate monotonically increasing tab command versions. Start reserves its generation before model preflight; Cancel/Restore invalidate it before dispatch. Document commands reject older generations, and adopting a newer generation cancels local subscriptions, advancing the controller epoch before any later DOM write. Existing segment generation, identity and language revalidation still run immediately before rendering. Restore is synchronous within a document; tab commands are serialized and late replies cannot update another generation.

Navigation and tab removal invalidate participants and generations before asynchronous cleanup. Registry cleanup and session-state persistence begin alongside cancellation, so late cancellation settlement cannot erase a replacement document's registration or keep a removed tab authorized. Reconciliation rechecks the tab generation during cleanup and both document epochs and the generation after awaited registry persistence. Registration also checks the captured tab run before and after registry persistence, preventing an in-progress hello from recreating state after tab removal.

Cancel preserves already applied content while preventing new requests, including after SPA/mutation signals. Restore reconciles accessible runtimes again, including surviving BFCache children whose registration preceded the main document, waits for all current participants, reports partial restoration when an existing participant is unreachable/conflicted, and permits retry. Removed participants do not hold restoration open. A late restore addressed to a previous document session/generation cannot overwrite a new translation.

Progress sums existing document `progress.completed` and `progress.total`; completion includes applied, failed, skipped and deferred outcomes, not only successful translations. Percentages represent processed work, not translation quality. A document without a known progress total contributes no fabricated count. Snapshots replace previous snapshots rather than accumulating scan totals. While any participant is busy the tab is translating; failures with some applied content are partial, failures with no applied content are errors, and normal cancellation/restoration use the existing public states plus `hasAppliedContent`.

`translation:tabRuns:v1` in `storage.session` stores pair, generation, joining flag and participant identity metadata only; no text, DOM, URL or engine state. Recovery queries surviving runtimes instead of replaying their start commands. A lost runtime for a known document becomes an error/partial outcome requiring Retry; it is not blindly retranslated. Child navigation removes the previous participant from session storage before cancellation/registry cleanup, so recovery can join the new document even without browser document IDs. An unexplained runtime-session replacement remains retry-required without being marked as started; an explicit user Start permits retry. Session storage is not durable browser-restart recovery. BFCache suspends new translation on persisted `pagehide`, preserves already applied DOM and runtime identity, and re-registers on `pageshow`; the actual tree and current tab generation are checked again. Incomplete work and iframe observation remain stopped until an explicit Start; BFCache registration alone does not resume translation. Start reattaches the iframe observer.

Document translation admission is bounded to four active TranslationService calls across page documents, with at most two queued calls per owner. The existing local scheduler retains segment backpressure; the existing worker queues and Chromium pool remain unchanged. This is an admission bound, not a second engine or text translation service.
