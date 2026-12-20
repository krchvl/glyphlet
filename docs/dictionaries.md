# Dictionary Architecture

## 1. Purpose and scope

Glyphlet dictionaries provide terminology control for page translation. They allow users to define preferred translations for domain-specific terms, product names, abbreviations, and phrases that should remain unchanged or be translated consistently.

The dictionary system is an independent layer between page segmentation and the translation engine. It does not own the translation process, model lifecycle, or DOM rendering.

The MVP supports:

- Built-in, read-only dictionaries bundled with the extension, switched on and off as a whole.
- User-created dictionaries stored locally that override built-in terminology for the same pair.
- Directional dictionaries for a specific source and target language pair.
- Named user dictionaries bound to one language pair, holding word → translation entries.
- Exact term and phrase matching with configurable case sensitivity and boundary rules.
- Priority-based conflict resolution.
- Replacement of a matched phrase before the engine runs (whole segment) or after it runs (whole sentence), and only where the mapping is unambiguous.
- JSON and CSV/TSV import and export (§9; not implemented yet).

A user dictionary word is an ordinary pair rule that carries the dictionary it belongs to. It applies to the same segments any other rule of that pair applies to; switching the dictionary off removes its words from the active set without deleting them. The MVP does not support contextual disambiguation, automatic inflection, arbitrary HTML replacement, or reliable replacement of a term inside a longer sentence (§8, `technical-risks.md` R-33).

## 2. Architecture and components

`DictionaryManager` owns dictionary metadata, persistence, validation, and activation state.

`DictionaryMatcher` finds dictionary terms in source segments and resolves overlapping or conflicting matches.

`DictionaryApplier` replaces the target ranges a span mapper has resolved for a matched term; it decides nothing about why a range is safe and receives only ranges that are.

A span mapper is the component that turns a source-side match into a target-side range. The set of mappers is what limits application (§8): a mapper states whether it can rewrite after translation and whether it can locate a term inside a sentence, and the dictionary layer asks it rather than assuming either.

`DictionaryRepository` provides access to user dictionaries in IndexedDB and bundled dictionaries in extension resources.

User dictionaries are named containers bound to one language pair. Their entries are ordinary pair rules carrying the container's identifier; the container itself holds only the name, the pair and its enabled state. A match is case-insensitive unless the rule says otherwise and keeps the user's source spelling in the listed row.

`TranslationService` coordinates dictionary matching and term application around the translation request. The Bergamot Worker remains responsible for machine translation and must not depend directly on dictionary storage or UI state.

The dictionary layer is local. Dictionary contents and page text are not sent to external services.

The background dictionary service opens its database on demand and retries failed opens while the service is running. Closing the service is final for that instance: it closes an established connection, closes one that finishes opening later, and prevents pending failure reporting or subsequent calls from opening another connection. A restarted background creates a new service instance.

## 3. Dictionary data model

Pair-specific replacement rules represent one directional language pair. A reverse translation requires separate rules with the languages and term mappings reversed. Glyphlet must not infer reverse mappings automatically. A user dictionary is a named container of such rules for exactly one pair.

```ts
type DictionaryOrigin = "builtin" | "user";

interface Dictionary {
  schemaVersion: 1;
  id: string;
  revision: number;
  name: string;
  description?: string;

  sourceLanguage: string;
  targetLanguage: string;

  origin: DictionaryOrigin;
  enabled: boolean;
  priority: number;

  createdAt: number;
  updatedAt: number;

  entries: DictionaryEntry[];
}

interface DictionaryEntry {
  id: string;
  source: string;
  target: string;

  caseSensitive: boolean;
  boundary: "whole_term" | "substring";
  targetCase: "fixed" | "match_source";

  priority: number;
}
```

Language identifiers use canonical BCP 47 language tags and must be compatible with the language identifiers exposed by the model catalog. The dictionary pair is directional: `en → de` and `de → en` are different dictionaries.

Language variants must not be treated as interchangeable implicitly. If the model catalog resolves a locale to a supported model language, dictionary selection uses that resolved language pair. The dictionary layer must not independently guess that `en-US`, `en-GB`, and `en` are equivalent.

Each entry maps exactly one source term or phrase to one target term or phrase. Multiple target alternatives for the same source entry are not supported in the MVP because they require contextual selection.

A user dictionary is stored as a container row plus ordinary pair rules that name it:

```ts
interface UserDictionary {
  id: string;
  name: string;
  sourceLanguage: string;
  targetLanguage: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}
```

Its words are not a separate shape: each is a `DictionaryEntry` of the pair whose stored rule carries `dictionaryId`. The rule key stays `[sourceLanguage, targetLanguage, normalizedSource]`, so one pair holds one rule per term whether it lives in a user dictionary or stands on its own.

The `revision` field is incremented whenever a user dictionary changes. It allows translation results and caches to be associated with the dictionary version used to produce them.

### Shape of the shipped layer

The pair-specific replacement layer keeps built-in sets as versioned containers with one directional pair and immutable entries. User replacement rules remain one flat rule per pair, keyed by source language, target language and normalized source, and override active built-in wording. A user dictionary is a named container for a subset of those rules (§4).

`revision` and `priority` keep the documented meaning — `revision` increments on every user write, including a dictionary switch, and feeds the fingerprint (§11), `priority` participates in conflict resolution (§6) — while dictionary-level priority and per-entry enable switches remain future work. Several user dictionaries may exist for one pair; the flat rule key still allows only one rule per normalized source in that pair.

### Example

The shape below is the documented model in full. A built-in set is this shape without the fields a shipped dictionary cannot have — no `revision`, `origin`, `priority` or timestamps, since nothing about it is edited at runtime — and carries `provenance` and `license` for attribution instead. Its `id` and `name` reach the interface; its `entries` are never listed one by one (§4). `src/overlay/builtin/en-ru.ui-phrases.json` ships as such a set, and a saved user rule is one `DictionaryEntry` of it with the pair attached.

```json
{
  "schemaVersion": 1,
  "id": "engineering-en-de",
  "revision": 1,
  "name": "Engineering terminology",
  "sourceLanguage": "en",
  "targetLanguage": "de",
  "origin": "user",
  "enabled": true,
  "priority": 100,
  "createdAt": 1793308800000,
  "updatedAt": 1793308800000,
  "entries": [
    {
      "id": "entry-001",
      "source": "machine learning",
      "target": "maschinelles Lernen",
      "caseSensitive": false,
      "boundary": "whole_term",
      "targetCase": "fixed",
      "priority": 0
    },
    {
      "id": "entry-002",
      "source": "Glyphlet",
      "target": "Glyphlet",
      "caseSensitive": true,
      "boundary": "whole_term",
      "targetCase": "fixed",
      "priority": 0
    }
  ]
}
```

## 4. Built-in and user dictionaries

Built-in dictionaries are distributed as versioned JSON resources inside the extension. Their shipped wording is immutable at runtime and cannot be deleted or edited directly. Users may enable or disable them as a whole, open a dictionary to review its shipped words, override a shipped word with a user rule that outranks it, and add, edit, or remove their own pair-specific words.

User dictionaries are user-created, named containers bound to one language pair. The user chooses that pair explicitly when creating the dictionary; the choice is independent of the translation pair currently selected in the popup, and the section lists dictionaries of every pair. The user then adds, edits, or removes word → translation entries and enables or disables the whole dictionary. A word added to a user dictionary is stored as an ordinary pair rule carrying the dictionary's id; the flat rule key means the same source cannot live in two user dictionaries of one pair, and saving a term that already exists there is reported as a duplicate.

User dictionaries use the `userDictionaries` object store in dictionary database version 4, and each pair rule carries an optional `dictionaryId`. Opening a version 1–3 database creates the new store and the `dictionaryId` index, then deletes the former `keepDictionaries` and `keepWords` stores: their entries had no target text, so they cannot be converted into pair rules. This upgrade intentionally discards global keep-word data; existing flat custom words and overrides are preserved with `dictionaryId: null`.

User dictionaries are stored in IndexedDB. They can be created, edited, enabled, disabled, imported, exported, and deleted independently of built-in dictionaries.

Dictionary metadata and entries must be persisted atomically. A failed update or import must not leave a partially written dictionary.

The extension must not silently modify user dictionaries when bundled built-in dictionaries are updated.

The Dictionary section presents user dictionaries and the built-in dictionaries of the current pair in one list. A built-in row shows the set's `name`, a "Built-in" note followed by its direction, how many words it holds, and its switch; selecting the row opens its detail screen. That screen lists the shipped words with their effective wording and lets the user override a shipped word, edit or remove that override, remove a shipped word so its phrase stops being applied and the word leaves the list, add a custom pair-specific word, and edit or remove custom words; an Add word button opens the dialog with empty fields, and selecting a word row opens it prefilled. Editing a shipped word saves a user rule for the same source, which outranks the shipped one (§6), and deleting that rule is the undo. Removing a shipped word saves the same key with a suppression flag: the rule is kept in storage but left out of the snapshot, and the word is no longer listed in the detail. The shipped set itself is never modified, so the bundled resource stays intact and both edits are stored as user rows next to it. Switching the set off drops the whole set's phrases and leaves saved rules standing on their own, which is why the "replaces a built-in phrase" indication disappears with it. Custom words that match no shipped word are listed under "Custom words" in the same detail screen.

The switch and the user-rule writes are the only writes a built-in dictionary screen performs; the shipped set itself is never modified. The switch is stored as a per-set state row rather than as a copy of the set, so absence of a row means the shipped default — enabled — and an update that renames or removes a set leaves at most an unreferenced row behind. Switching a set that already has the requested position bumps no revision, so a redundant click cannot invalidate a page cache; any actual change bumps the shared user revision and therefore the fingerprint (§11), which is what reaches an open page with the next segment.

The same list holds the user's own dictionaries for every language pair, shown above the built-in rows. A Create dictionary button opens a dialog with the dictionary name and its source and target languages, each chosen through the language picker; the chosen pair does not depend on the current translation pair, but the target starts preselected to the default target language from Settings when it is an available language. A user row shows the name, the pair, the word count, a switch, and an immediate delete. Selecting a row opens its detail screen, where Add word opens a dialog with Word and Translation fields, and selecting a word row opens the same dialog prefilled. The built-in detail's "Custom words" list shows only rules with `dictionaryId: null`, so words owned by a user dictionary do not appear twice.

## 5. Language pair selection

A dictionary is eligible only when its source and target languages match the effective translation pair.

This applies to terminology replacement rules, including the words of a user dictionary: a user dictionary is bound to one pair and is never consulted for another.

Eligibility is evaluated against the actual translation step, not merely the page's declared language and the user's selected target language. This distinction matters when the translation route contains an intermediate language.

For a direct route, dictionaries matching the requested source-to-target pair are considered.

For a pivot route, dictionaries may be applied independently to each translation leg when a dictionary exists for that leg. A dictionary for the overall source-to-final-target pair must not be applied to an intermediate translation result. Reverse mappings must not be inferred.

If no applicable dictionary exists, translation proceeds normally.

Pivot routes are implemented (issue #60). Leg 1 matches rules against the original source text and writes into the first leg's engine output; leg 2 matches against the first leg's result after its overlay and writes into the second leg's engine output. The intermediate text is never published or rendered. A rule for the overall source-to-final-target pair is applied to the final text only when the two legs' sentence spans compose into a proven one-to-one source/target range; an overlay on either leg changes a text the spans address, so the overall rule is skipped rather than applied through a stale range. HTML segments remain excluded. The pair a rule is eligible for is the pair the model catalog resolved for the request — the same exact-tag-then-primary-subtag normalization the route uses — which is what keeps the layer from deciding on its own that `en-US`, `en-GB` and `en` are interchangeable (§3).

## 6. Priority and conflict resolution

Several enabled dictionaries may apply to the same language pair.

Each dictionary has a numeric `priority`. User dictionaries should have a higher default priority than built-in dictionaries so that user terminology can override built-in terminology. Users may change the order in dictionary settings.

Each entry also has a numeric `priority`, used to resolve conflicts within a dictionary or between entries with equal dictionary priority.

Matching follows a deterministic left-to-right, longest-match-first policy:

1. Find all eligible matches in the source segment.
2. At the same starting position, prefer the longest matching source term.
3. If multiple entries match the same span, prefer the entry from the dictionary with the higher priority.
4. If dictionary priorities are equal, prefer the entry with the higher entry priority.
5. Resolve any remaining tie deterministically by entry ID and report the conflict for correction.

The implemented order is position ascending, then matched length descending, then user over built-in, then entry priority descending, then entry ID ascending. Candidates that lose a position stay in the match set marked as conflicting — `same_span` when the winning match covers exactly the same range, `overlapping` otherwise — so the resolution is observable instead of a silently dropped rule.

After selecting a match, overlapping candidates are discarded. A shorter term must not also be applied inside an already selected longer phrase.

Conflicting entries with the same normalized source term and language pair should produce a warning in dictionary management. Priority resolution remains necessary because conflicts can exist across separate dictionaries.

Because a pair stores one rule per normalized source (§3), the conflict a user can create inside one pair is a built-in and a user rule for the same term, which the user rule wins by the origin step above. A rule of a dictionary that is switched off never reaches that comparison: switching the dictionary off takes its words out of the snapshot the matcher sees, exactly as a dictionary that is not shipped would.

## 7. Term matching rules

Matching is performed against the original source segment before machine translation. It is not performed against the translated output.

Dictionary terms are trimmed and normalized to Unicode NFC during validation. Source text is compared using the same normalization policy while retaining an offset map to the original text. This is required because normalization can change the underlying string representation and matching offsets must still refer to the original source positions.

Case sensitivity is configurable per entry:

- `caseSensitive: true` requires an exact case match.
- `caseSensitive: false` performs Unicode-aware case-insensitive matching.

Case-insensitive matching must not depend on the user's system locale. It uses locale-independent Unicode case conversion. It does not attempt language-specific equivalences such as treating every spelling variant as interchangeable.

Boundary behavior is configurable:

- `whole_term` is the default. The match must not be part of a larger alphanumeric or underscore-delimited word. Phrase entries must match the complete phrase.
- `substring` allows matching inside a larger token. It is intended for specific identifiers or technical strings and should be used cautiously.

The matcher must use Unicode-aware character and word handling. It must not assume that words are separated by ASCII spaces. Matching must account for combining marks and non-Latin scripts.

Whitespace between words in a phrase may be normalized for matching, but punctuation is significant and must not be silently removed. Matching must preserve the source offsets needed by the alignment stage.

### Target capitalization

`targetCase: "fixed"` inserts the target term exactly as stored.

`targetCase: "match_source"` applies only simple capitalization adaptation:
- An all-uppercase source match may produce an uppercase target term.
- A title-case source match may capitalize the first applicable character of the target term.
- Mixed-case source matches use the configured target term unchanged.

Glyphlet must not attempt grammatical inflection, gender agreement, declension, conjugation, or number adaptation. These operations require linguistic analysis beyond literal dictionary matching.

## 8. Integration with the translation pipeline

One snapshot of the active rule set is taken per translation request, before the engine is touched, and is used for both branches below and for the fingerprint the result echoes. Rules edited while the engine is busy therefore do not change the text that request is answered with (§11).

The pipeline runs in this order:

1. `TranslationService` takes one snapshot of the pair rules before route selection.
2. A rule that covers the whole text segment answers the request without route/model selection, usage leases, or the Worker, and reports an empty `route.modelIds`.
3. Otherwise route selection and the existing rule path run unchanged: the engine translates the segment as it does without the layer.
4. `DictionaryMatcher` finds pair-specific terminology in the original source segment and resolves overlaps and conflicts (§6).
5. The active span mapper turns each match into a target range, and `DictionaryApplier` replaces only the ranges the mapper reports as exact, splicing from the highest offset downwards. A direct route passes the source and engine output; a pivot leg passes that leg's input and output.
6. The resulting translated text is returned to the existing rendering pipeline.
7. On a pivot route, pair-specific rules continue to run on each leg.

### Recorded deviation from tag alignment

The earlier version of this section described passing the selected source ranges to the Bergamot integration as alignment markers and reading the corresponding target ranges back. The pinned Bergamot v0.6.0 build cannot do that: its bindings expose `getOriginalText`, `getTranslatedText` and the per-sentence source and target ranges only, with no word-level alignment getter (`src/engine/worker/bergamot-module.ts`, `bergamot.md` §16). The step was therefore replaced by the two application points above, and §8's clause about disabling term replacement for a build that cannot align applies: a rule that only partly fills a sentence is found, prioritized and shown, but is not injected into the output. Substituting inside a sentence by searching the finished translation is not a fallback — it remains prohibited, and `technical-risks.md` R-34 tracks the mechanism that would make it safe.

### What the active mapper can map

`sentence-spans` is the only active mapper. It reports that it can rewrite after translation and that it cannot map a partial match. It accepts a match when the engine's per-sentence ranges place that match inside one sentence that the match covers completely and that maps one-to-one onto a target sentence, converting the engine's byte offsets to string indices first. Anything else — a partial term, an ambiguous or gapped range list, a boundary that lands inside a character — comes back unmappable, and the machine translation stays as it is.

`format: "html"` segments are not rewritten by this mapper. The engine ranges address the marker serialization rather than the visible text, so a splice driven by them could drop a reference marker and make the renderer reject the whole segment; losing the dictionary is preferable to losing the translation. The restriction is a capability of the mapper, not a branch in the applier, so a mapper that can locate a term inside the marked serialization lifts it without changing the layer above.

A term replacement is applied only when the mapping is valid, unambiguous, and does not overlap another selected replacement. If a range cannot be mapped safely, Glyphlet leaves that part of the machine translation unchanged. A failed dictionary application must not fail the entire translation request: an unreadable rule set yields an empty snapshot, an exception or an unusable range inside the layer yields the engine output marked as degraded, and neither changes the reported translation state.

The implementation must not use blind post-translation search-and-replace. It must not assume that the translated term appears in the same order or at the same position as the source term.

## 9. Import and export

JSON is the canonical lossless format. It preserves dictionary metadata, language pair, priorities, matching rules, and entry IDs.

CSV and TSV are supported for basic terminology exchange. They contain two columns: `source` and `target`. The language pair and dictionary name are supplied during import because a two-column file alone does not define language direction.

Import creates a new user dictionary by default. Replacing or merging into an existing dictionary must be an explicit user action, not an implicit import behavior.

Import validation is atomic:
- Invalid files are rejected with actionable row-level errors.
- Duplicate normalized source terms within the same import are reported as conflicts.
- Empty source or target values are rejected.
- Unsupported schema versions are rejected.
- Existing dictionaries remain unchanged when an import fails.

Export must include only user-selected dictionaries. Built-in dictionaries may be exported only as copies, never as mutable built-in resources.

Import and export are not part of the current release. The dictionary section edits pair-specific words inside the selected built-in dictionary's detail screen and manages user dictionaries word by word; nothing in the storage layer offers a bulk path. The format and validation rules above remain the contract for that work: it must validate a whole file before writing, report row-level errors, and leave existing rules untouched on failure.

TBX, XLSX, and multi-language concept-based formats are outside the MVP.

## 10. Validation and error handling

Validation is performed when a dictionary is created, edited, or imported, and again when it is loaded from storage.

The following conditions are errors:
- Missing or invalid dictionary ID or schema version.
- Unsupported or incompatible language identifiers.
- Empty source or target terms.
- Terms containing only whitespace.
- Duplicate normalized source terms within the same dictionary.
- Invalid matching options or priorities.
- Unsupported control characters or invalid Unicode input.
- Attempts to modify or delete built-in dictionaries.

Conflicts across dictionaries are warnings because they can be intentional and are resolved by priority.

Two of the conditions above are enforced by the store rather than re-checked in the caller. Rules are keyed by source language, target language and normalized source, so a duplicate normalized source inside a pair fails as a constraint error naming the term that collided, and editing a term moves the row instead of leaving the previous key behind. A built-in cannot be modified or deleted because built-in rules never reach the user store: saving the same wording stores a user override, and deleting that override is what restores the built-in term.

Storage failures, including IndexedDB errors and quota failures, must be reported without silently discarding changes. The previous valid dictionary revision must remain available when an update fails: the revision bump and the rule write share one readwrite transaction over both stores. A snapshot that cannot be read is reported as an empty rule set for that request, with the reason recorded in dictionary metadata rather than in a log line, and the failed read is not cached — a storage problem that outlives one request must not disable the layer for the session.

The only write a built-in dictionary has is its switch, and that write is bounded the same way: it names a set identifier rather than any of its words, it is refused for an identifier the build does not ship — with wording the interface can show, since a set id is nowhere a user can read it — and it fails as a storage failure rather than leaving the switch at a position the store does not hold. A dictionary whose state cannot be read is treated as enabled, which is the shipped default, so a storage problem cannot silently apply terminology the user turned off.

The store that holds those rows arrived after the dictionary database had already shipped at its first schema version, and a browser never re-runs the upgrade block of the version it already holds. The store therefore comes in through a version of its own, created only when the connection lacks it: an install from before the switch gains the store on its next open rather than failing every switch against a database with no place to write, and an install that already has the store is left as it is.

If a dictionary cannot be loaded or validated, it must be excluded from the active set. Other valid dictionaries and ordinary translation must continue to work.

Dictionary-specific failures must not transition the entire page translation state to `error`.

## 11. Caching and invalidation

Dictionary matches are specific to the source text, language pair, and dictionary revisions used during matching.

Any cache containing dictionary-applied translations must include the relevant dictionary revision or a deterministic hash of the active dictionary set in its cache key.

Editing, enabling, disabling, importing, or deleting a dictionary invalidates affected cached results. It must not invalidate translations for unrelated language pairs.

A translation already in progress may finish using the dictionary snapshot captured when the request started. A new request must use the latest dictionary revisions. Stale-result checks remain the responsibility of the translation pipeline.

### Implemented mechanism

The manager caches a snapshot until a successful rule write or dictionary switch invalidates it. Each asynchronous read captures that cache generation: a read begun before an invalidation may finish for its original caller, but cannot replace the current cached snapshot or the remembered built-in switch state. Later requests therefore retain the rules and switch state read after the write.

The fingerprint covers the applied pair rules and the shared revision. Rule projections are sorted before hashing, so read order does not affect the value. Every successful write changes the revision, including user dictionary switches and word edits, and therefore invalidates stored translation results. A repeated dictionary switch changes nothing and bumps no revision.

The fingerprint travels with the translation: every result echoes the version it was produced under, and starting a page translation carries it so the run keys its outputs by the version it was started with. Two page caches include it in their key — the output cache and the scheduler's in-flight deduplication key. The popup keeps its stored answer together with the version it arrived under and confirms that version against the dictionary state before showing the stored answer again, so an edit in one screen makes a displayed result in the other stale without a shared cache to clear. A dictionary state that cannot be read leaves the stored answer alone: an unavailable dictionary layer must neither take a real result away nor spend a request guessing.

There is no dedicated invalidation channel. The page controller adopts the version at start and again from each result echo; when the two differ it clears its output cache once and continues with the new version. Editing a built-in word's override or a user dictionary word in the popup therefore reaches an open page on that page's next translated segment. Because the fingerprint covers the whole active rule set, an edit to any pair or user dictionary clears the cached output of a translated page, not only the cached output of what changed; a page holds one pair at a time, so the cost is a re-translation of the page rather than a wrong phrase.

## 12. MVP boundaries

| Capability | MVP |
|---|---|
| Built-in dictionaries | Yes, read-only wording, switched as a whole; the detail screen lists words and manages overrides, removals, and custom words (§4) |
| Named user dictionaries | Yes, bound to one language pair; each opens a detail view for adding, editing, and removing word → translation entries |
| Directional language pairs | Yes |
| Several user dictionaries per pair | Yes; the flat rule key still allows one rule per normalized source |
| Multiple replacement dictionaries per pair | No for user rules — one flat rule set per pair (§3); built-in sets carry their own switches |
| Dictionary and entry priorities | Entry priority only, as a tie-break (§6) |
| Case-sensitive matching | Yes |
| Whole-term and substring boundaries | Yes |
| Target capitalization adaptation | Limited |
| Source-to-target alignment | Whole-phrase replacement only: the bundled bindings expose no word alignment (§8, R-33) |
| Automatic inflection | No |
| Context-dependent term selection | No |
| Multi-language concept entries | No |
| TBX and XLSX | No |
| JSON, CSV and TSV import and export | No (§9) |
| Blind post-translation replacement | No |

## 13. Technical verification

The question this section used to leave open — whether the bundled Bergamot build exposes source-to-target tag alignment to JavaScript — is answered: it does not. The pinned v0.6.0 bindings expose the original text, the translated text, and the per-sentence source and target byte ranges only (`src/engine/worker/bergamot-module.ts`, `bergamot.md` §16), the shipped WebAssembly exports no alignment getter, and the layer is built on that constraint instead of waiting for it to change (§8).

Verified against the real build (`src/overlay/bergamot.integration.test.ts`, run with the `en-ru-base` fixture from `pnpm artifacts:fetch`):

- A sentence range list from a real response tiles the segment without overlapping, and the separators between sentences belong to no range — the coverage predicate has to tolerate gaps rather than assume a partition.
- A rule that covers one reported sentence completely is replaced in the real output, and the neighbouring sentence keeps the engine's wording.
- A term that only partly fills a sentence is matched and counted as skipped, and does not appear in the output.
- A response with no applicable rule is returned byte for byte as the engine produced it.
- A marked `html` segment is never rewritten by the active mapper.
- Pivot legs (`src/background/translation/pivot.integration.test.ts`, real `uk-en` + `en-es`): a leg-1 rule runs on the original `uk` text and rewrites the `en` intermediate, a leg-2 rule sees that rewritten intermediate, a rule for the overall `uk → es` pair is applied only through composed one-to-one sentence ranges, and an `html` segment keeps its reference marker exactly once through both legs. The service integration also covers cancellation between legs and during preload with the real worker.

Covered by unit tests: single-word and multi-word terms, overlapping and same-span conflicts, user over built-in, case-sensitive and case-insensitive matching, Unicode normalization, combining marks, Cyrillic and CJK text, locale-independent folding, punctuation and technical identifiers, byte-to-string offset conversion including astral characters, splice ordering, fingerprint order-independence and revision sensitivity, manifest validation including a pair the core has never heard of, atomic storage writes with revision bump and rollback, per-set switch persistence including a switch that bumps nothing and a store that cannot be read, the schema migrations that give an install predating the switch its per-set store and an install predating user dictionaries the new store while deleting the keep stores and preserving pair rules with a null `dictionaryId`, cache keying on the fingerprint, built-in word listing with saved overrides, user dictionary rules — words active for their own pair, a switched-off dictionary's rules excluded from the snapshot, cascade deletion of the dictionary's rules, refusal of a rule whose dictionary belongs to another pair — a suppressed rule left out of the snapshot while its shipped phrase leaves the detail list, atomic user-dictionary writes with revision changes, and the dictionary section — clicking a built-in dictionary to list its shipped words and custom words, overriding a shipped word, editing and removing that override, removing a shipped word from the list, adding, editing, and removing custom words, switching a built-in set, creating a named dictionary for a pair chosen in the form, listing dictionaries of every pair, opening one to add, edit, and remove word → translation pairs, switching a user dictionary, and deleting a user dictionary on the first click.

Still open: reliable terminology inside a sentence depends on a mapping mechanism that does not exist yet (`technical-risks.md` R-34), pivot overall-pair rules require a fully one-to-one span composition and are otherwise skipped, import and export remain unimplemented (§9), and the built-in content is a pilot set whose wording is an editorial decision rather than a verified corpus. This document does not claim reliable terminology enforcement beyond whole phrases; the interface states the limit it applies (§8).

Not yet exercised in a browser: the loaded-extension round trip — a page whose labels the pilot set covers, a built-in switch, a word override, or a user dictionary edit in the popup re-translating that page through the invalidated cache, a removed override or a switched-off user dictionary returning to normal translation, and a text request whose segment is answered by a whole-segment rule while the pair's model is not installed. The automated suite covers each of these against fakes and against the real engine; the live check is a release step (`PROJECT_STATE.md`).

The first live pass over the switch reported a failure the automated suite could not produce, because every test builds its database from the current schema. The one path in the code that matches it is an install whose dictionary database was created before the per-set store existed: its list still opens — a set whose state cannot be read is shown enabled — while every switch fails as a write against a store the connection does not have. That case is fixed by the migration above and tested against a database built in the older shape; confirming the failure the live pass saw is that case needs the database version and store list of the loaded extension, which the suite cannot read.
