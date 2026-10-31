# Webpage Translation Architecture

## 1. Purpose and Scope

This document describes Glyphlet's webpage translation architecture and algorithms: DOM traversal, text segmentation, language detection, request scheduling, rendering, dynamic content handling, and original content restoration.

The goal is to translate webpage content without breaking document structure, interactive behavior, or website functionality.

This document complements `architecture.md`, `protocol.md`, `bergamot.md`, and `models.md`.

Core principles:

- The original DOM is treated as website-owned content.
- The extension modifies the page only through explicitly defined operations.
- Translation is performed on logical text blocks, not arbitrary individual Text nodes.
- Translation output is always treated as plain text, never as HTML.
- Website mutations must not be lost during restoration.
- Stale translation results must not be applied to updated content.
- All translation is performed locally through Bergamot.
- Translated is the default user-facing rendering mode.
- Bilingual is the non-destructive alternative and the fallback for segments that cannot be safely replaced.
- Translated rendering is restricted to segments that can be safely replaced without reconstructing HTML.

### 1.1. Component Responsibilities

| Component | Responsibility |
|---|---|
| DOM Traversal | DOM traversal and discovery of candidate text content |
| Segmenter | Logical text segment construction |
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

Open Shadow DOM and same-origin iframes may be considered separately. Their support must not be enabled without compatibility and security review.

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

In bilingual mode, the text is treated as one logical segment:

```text
Read this important paragraph.
```

The original formatting remains in the source DOM.

Text collection preserves the order and original values of Text nodes. Whitespace must not be added or removed arbitrarily.

Some elements remain segment boundaries regardless of CSS display, including `<br>`, nested block containers, and elements whose contents are excluded from translation.

### 2.4. Text Node References

Each segment retains references to the source Text nodes from which it was assembled.

These references are required for:

- checking whether the source content is still current;
- detecting page mutations;
- safe restoration;
- determining whether Translated rendering is allowed.

A stored text snapshot alone is insufficient because the DOM may change before translation completes.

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
- `iframe`;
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
- elements with `aria-hidden="true"` when they are not intended as user-facing content.

The following are also excluded:

- hidden DOM subtrees;
- Glyphlet's own UI elements;
- elements explicitly marked for exclusion;
- system and page-internal UI regions.

Visibility must not be determined only by the presence of the `hidden` attribute. Actual styles and ancestor state must also be considered. Computed styles should be cached during a traversal pass rather than recalculated for every Text node.

### 3.2. Interactive Elements

Interactive elements require special handling.

`input`, `textarea`, `select`, buttons, and editable regions are not translated by the regular webpage translation pipeline.

Anchor text (`a`) may be included in a logical segment in bilingual mode: the original link remains in place and retains its behavior, while the translation is displayed separately.

In Translated mode, a segment containing links, formatting, nested elements, or interactive components is not considered safe to replace. Glyphlet uses Bilingual fallback for that segment.

Interactive elements must not be removed, cloned, or rebuilt to render translated text.

### 3.3. Visibility and Hidden Content

Elements that are not actually displayed to the user are excluded, including:

- `display: none`;
- `visibility: hidden`;
- `hidden`;
- hidden subtrees;
- elements inside a hidden ancestor.

Actual visibility checks account for styles and ancestors. Elements outside the viewport are not considered hidden: they may be translated later through visibility-based scheduling.

### 3.4. User-Defined Exclusions

Future settings may allow users to exclude CSS selectors.

For the MVP, the following are sufficient:

- built-in exclusion rules;
- a `data-glyphlet-ignore` attribute;
- exclusion of Glyphlet's own UI.

A user-defined exclusion applies to the entire subtree of the matching element.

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
- references to source Text nodes;
- original text;
- normalized text;
- detected source language;
- target language;
- generation/version;
- current status;
- priority;
- selected translation mode.

`segmentId` must be unique within the current document and translation session.

### 5.2. Segment Size

Oversized blocks must not be sent as unrestricted requests.

When a segment exceeds the configured limit, it is split into smaller units at the following boundaries where possible:

1. paragraph boundaries;
2. sentence boundaries;
3. other natural text boundaries.

Splitting must not arbitrarily divide words.

The maximum segment size depends on Bergamot limitations and performance measurements for the selected models. A single global limit may not be suitable for all models.

### 5.3. Translation Context

Sentences within one logical block should retain as much context as the request size permits.

Individual Text nodes must not be translated separately: HTML can split a single sentence across multiple inline elements, and translating those fragments independently reduces translation quality.

### 5.4. Payload Contract

A translation request contains:

- request identifier;
- segment identifier;
- source and target languages;
- normalized text;
- selected model or route identifier;
- generation/version for freshness validation.

Transport message contracts are defined in `protocol.md`.

The Content Script must not send arbitrary DOM objects through runtime messaging. Only text and necessary metadata are transmitted. DOM node references remain inside the Content Script.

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

The MVP uses a sequential translation queue on the Bergamot Worker side, as specified in `bergamot.md` and `models.md`.

The Scheduler may prepare the next batch in advance but must not create an unbounded number of concurrently executing tasks.

Concurrency can be increased after profiling and confirmation of thread safety in the selected WASM build.

### 6.4. Backpressure

When text discovery is faster than translation:

- the queue is bounded;
- duplicate segments are merged or replaced by their latest version;
- stale entries are removed;
- newly visible segments receive higher priority.

Glyphlet must not accumulate an unlimited amount of text in the queue during infinite scrolling or on highly dynamic pages.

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

Segments currently visible to the user are translated first.

`rootMargin` is selected based on measurements. It should allow translation to start before a block enters the viewport without causing the entire page to be translated in advance.

### 7.3. Priority Recalculation

Pending segment priorities are recalculated during scrolling.

An active translation is not cancelled merely because its segment leaves the viewport. Cancellation is reserved for stale data, mode changes, or an explicit stop action.

### 7.4. Fallback

If IntersectionObserver is unavailable or cannot be used for a particular element, the Scheduler uses document order with bounded processing.

## 8. Rendering and Inline HTML Preservation

### 8.1. Rendering Strategy and MVP Priority

Glyphlet supports two rendering modes:

- **Bilingual mode:** preserves the original content and displays the translation separately.
- **Translated mode:** replaces eligible source text with its translation.

Translated is the default mode presented to users and the default preference for page translation. It displays translated text in place of eligible original text while retaining enough source state to restore the page safely.

Bilingual is the alternative mode. It preserves the original DOM and displays translations in separate extension-owned elements. It is also the default fallback for segments that cannot safely use Translated mode.

Translated mode is deliberately restricted; it is not a general-purpose HTML replacement mechanism. The implementation must prioritize preserving website functionality over applying the selected mode to every segment. A segment that cannot be safely translated in the selected mode must use the documented fallback or remain unchanged.

### 8.2. General Rendering Rules

Renderer is responsible only for displaying translated text. It must not rebuild arbitrary source page markup.

Rules:

- original nodes are preserved whenever possible;
- bilingual translations are inserted into separate extension-owned elements;
- Bergamot output is inserted as plain text through `textContent` or Text nodes;
- translation output is never interpreted as HTML;
- original links, images, event handlers, and interactive elements are not cloned;
- Renderer avoids changing original element attributes unless required.

Translation output uses Glyphlet-prefixed CSS classes to reduce the likelihood of conflicts with website styles.

### 8.3. Bilingual Rendering

Bilingual mode is the non-destructive alternative and safest rendering mode for arbitrary webpage segments. It is not the default user preference.

Process:

1. The original DOM remains unchanged.
2. The complete logical text segment is translated.
3. Renderer creates a separate translation container.
4. The container is placed next to the original block.
5. Original inline markup remains intact.

Example:

```html
<p>
  Read <strong>this important</strong> paragraph.
</p>

<div class="glyphlet-translation">
  Прочитайте этот важный абзац.
</div>
```

This approach preserves the original structure, formatting, and behavior of the source elements.

Bilingual mode may change the vertical geometry of the page because it adds extra text. This is expected behavior.

The translation container must be associated with its source segment so that it can be updated, removed, or restored independently.

### 8.4. Translated Rendering

Translated mode substitutes the displayed source text with its translation. In implementation terms, this is restricted replacement rendering.

However, an arbitrary translated string cannot be reliably distributed back across the original Text nodes while preserving inline formatting. Translation may change word order, phrase length, and sentence structure.

Therefore, the MVP only applies Translated rendering to simple segments containing exactly one standalone Text node with no descendant elements or interactive content.

For eligible segments:

1. The original Text node value is saved.
2. The translation result is checked for freshness.
3. The Text node content is replaced with the translated string.
4. The exact value applied by Glyphlet is saved for later restoration.

If a segment contains links, formatting, nested elements, or interactive components, Translated mode is not applied.

The segment uses Bilingual fallback. The original segment must never be silently removed or hidden.

### 8.5. Inline HTML Preservation

Bilingual mode preserves original inline HTML because it does not modify source Text nodes or elements.

Translated mode supports only simple text-only segments. Inline HTML is not reconstructed from a translated string.

Full replacement of arbitrary formatted HTML is explicitly outside the MVP scope.

Supporting it in the future would require a source-to-target alignment mechanism capable of mapping translated fragments to their original DOM positions. Ordinary translation output from Bergamot does not guarantee such alignment.

Even word-level alignment may be insufficient for perfect formatting preservation when translation changes word order, merges or splits phrases, or restructures sentences.

Any future implementation must be evaluated separately and must not weaken the safety guarantees of bilingual rendering.

### 8.6. Renderer Ownership

All extension-generated elements must have an unambiguous ownership marker, for example:

```html
<div data-glyphlet-owned="translation">
```

Renderer must be able to locate and remove only its own elements.

It must not use broad CSS selectors or modify existing page elements to locate its output.

## 9. MutationObserver and Dynamic Content

### 9.1. Observer Scope

MutationObserver watches changes within the page content root.

The MVP observes:

- `childList`;
- `characterData`;
- `subtree`.

Broad observation of all attributes is disabled by default because it may generate substantial event traffic on dynamic websites.

The observer starts after the initial content root has been identified and is disconnected when translation is stopped or the page context is disposed.

### 9.2. Added Nodes

When new DOM nodes are added:

1. Check whether the mutation belongs to Glyphlet.
2. Exclude subtrees that are not eligible for translation.
3. Segment new eligible blocks.
4. Resolve source languages.
5. Add new segments to the Scheduler.

Added nodes must not trigger a complete document traversal.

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

DOM changes are grouped and processed after the current mutation cycle.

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
- the translation mode changes;
- the page is rescanned;
- SPA navigation occurs;
- translation is stopped or fails.

The main rule is that Glyphlet only reverts changes it made and that have not subsequently been changed by the website.

An outdated snapshot must never overwrite newer page data.

### 10.2. Bilingual Restoration

In bilingual mode, the source DOM remains unchanged.

Restoration only requires removing extension-owned translation elements and clearing their internal records.

Removal is restricted to elements with a verified Glyphlet ownership marker.

### 10.3. Translated Mode Restoration

For each modified Text node, Translated mode stores:

- the Text node reference;
- the original value;
- the last value applied by Glyphlet;
- generation/version.

During restoration:

1. Verify that the Text node is still connected to the expected DOM context.
2. Verify that its current value matches the last value applied by Glyphlet.
3. Restore the original value only when the values match.
4. If the website changed the Text node after translation, do not apply the old snapshot.
5. Clear the internal records.

This prevents an old source snapshot from overwriting newer website content.

### 10.4. Partial Restoration

If part of the page has changed since translation, restoration applies only to elements that remain under Glyphlet's control.

The entire page DOM must never be rolled back using a saved HTML snapshot or by replacing `innerHTML`.

Such operations can remove event handlers, invalidate DOM references, lose user changes, and break SPA behavior.

### 10.5. Mode Switching

When switching between Bilingual and Translated modes:

1. Stop applying new results.
2. Invalidate active segment generations.
3. Safely restore the current mode.
4. Rebuild segments if necessary.
5. Start rendering in the new mode.

A segment must not have both translation modes applied simultaneously.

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
- the source Text nodes remain connected to the expected document;
- the text still matches the submitted snapshot;
- the generation has not changed;
- source and target languages have not changed;
- the model and route remain compatible;
- the rendering mode has not changed.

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
- switching translation mode;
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

For the MVP, the cache is size-limited and exists only for the current page session. Source text and translations are not written to persistent storage without a separate decision.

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

## 14. MVP Decisions Summary

| Area | Decision |
|---|---|
| DOM traversal | TreeWalker with element and text filtering |
| Translation unit | Logical text block |
| Inline elements | Combined into a single segment where appropriate |
| Block boundaries | Paragraphs, headings, list items, table cells, and nested blocks |
| Hard exclusions | Scripts, styles, code, forms, editable content, media, and hidden subtrees |
| Language resolution | User setting, inherited `lang`, document language, local detection |
| Language grouping | Separate source/target language groups |
| Segmentation | Sentence-aware splitting for oversized blocks |
| Batching | Same language pair and compatible route |
| Worker concurrency | Sequential translation queue |
| Visibility | IntersectionObserver-based prioritization |
| Default user-facing mode | Translated |
| Alternative rendering mode | Bilingual |
| Bilingual rendering | Adjacent extension-owned text container; source DOM remains unchanged |
| Translated rendering | Restricted to a single standalone Text node |
| Complex-segment fallback in Translated mode | Bilingual |
| Full formatted HTML replacement | Out of MVP scope |
| HTML handling | Plain text insertion; never interpret translation as HTML |
| Dynamic content | MutationObserver for childList and characterData |
| Own DOM mutations | Marked and excluded from reprocessing |
| Restoration | Remove owned output; restore source only if unchanged |
| Selection translation | Explicit user action, result displayed separately |
| Editable fields | Excluded from automatic page translation |
| Editable field replacement | Explicit and conditional |
| Stale results | Reject using DOM identity, text snapshot, and generation |
| Cancellation | Queue removal and request cancellation |
| Output cache | Bounded in-memory cache |
