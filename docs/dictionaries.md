# Dictionary Architecture

## 1. Purpose and scope

Glyphlet dictionaries provide terminology control for page translation. They allow users to define preferred translations for domain-specific terms, product names, abbreviations, and phrases that should remain unchanged or be translated consistently.

The dictionary system is an independent layer between page segmentation and the translation engine. It does not own the translation process, model lifecycle, or DOM rendering.

The MVP supports:
- Built-in, read-only dictionaries bundled with the extension.
- User-created and imported dictionaries stored locally.
- Directional dictionaries for a specific source and target language pair.
- Exact term and phrase matching with configurable case sensitivity and boundary rules.
- Priority-based conflict resolution.
- Term application through source-to-target alignment.
- JSON and CSV/TSV import and export.

The MVP does not support contextual disambiguation, automatic inflection, multi-language concept entries, or arbitrary HTML replacement.

## 2. Architecture and components

`DictionaryManager` owns dictionary metadata, persistence, validation, and activation state.

`DictionaryMatcher` finds dictionary terms in source segments and resolves overlapping or conflicting matches.

`DictionaryApplier` applies approved target terms to translated text using source-to-target alignment information.

`DictionaryRepository` provides access to user dictionaries in IndexedDB and bundled dictionaries in extension resources.

`TranslationService` coordinates dictionary matching and term application around the translation request. The Bergamot Worker remains responsible for machine translation and must not depend directly on dictionary storage or UI state.

The dictionary layer is local. Dictionary contents and page text are not sent to external services.

## 3. Dictionary data model

A dictionary represents one directional language pair. A reverse translation requires a separate dictionary with the languages and term mappings reversed. Glyphlet must not infer reverse mappings automatically.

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

The `revision` field is incremented whenever a user dictionary changes. It allows translation results and caches to be associated with the dictionary version used to produce them.

### Example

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

Built-in dictionaries are distributed as versioned JSON resources inside the extension. They are immutable at runtime and cannot be deleted or edited by the user. Users may enable or disable them. A user who needs to customize a built-in dictionary can create a copy as a user dictionary.

User dictionaries are stored in IndexedDB. They can be created, edited, enabled, disabled, imported, exported, and deleted independently of built-in dictionaries.

Dictionary metadata and entries must be persisted atomically. A failed update or import must not leave a partially written dictionary.

The extension must not silently modify user dictionaries when bundled built-in dictionaries are updated.

## 5. Language pair selection

A dictionary is eligible only when its source and target languages match the effective translation pair.

Eligibility is evaluated against the actual translation step, not merely the page's declared language and the user's selected target language. This distinction matters when the translation route contains an intermediate language.

For a direct route, dictionaries matching the requested source-to-target pair are considered.

For a pivot route, dictionaries may be applied independently to each translation leg when a dictionary exists for that leg. A dictionary for the overall source-to-final-target pair must not be applied to an intermediate translation result. Reverse mappings must not be inferred.

If no applicable dictionary exists, translation proceeds normally.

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

After selecting a match, overlapping candidates are discarded. A shorter term must not also be applied inside an already selected longer phrase.

Conflicting entries with the same normalized source term and language pair should produce a warning in dictionary management. Priority resolution remains necessary because conflicts can exist across separate dictionaries.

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

The dictionary pipeline is executed around the existing translation request:

1. `TranslationService` determines the effective source and target languages and the translation route.
2. `DictionaryManager` supplies the enabled dictionaries applicable to the current translation leg.
3. `DictionaryMatcher` finds terms in the original source segment and resolves overlaps and conflicts.
4. The selected source ranges are passed to the Bergamot integration as alignment markers.
5. Bergamot translates the segment and returns the corresponding target ranges.
6. `DictionaryApplier` replaces only the target ranges that can be mapped safely with the configured dictionary terms.
7. The resulting translated text is returned to the existing rendering pipeline.

The preferred implementation uses Bergamot's source-to-target tag alignment support. It allows the integration to associate marked source ranges with ranges in the translated output without inserting artificial words or relying on model-generated placeholder tokens.

The exact WebAssembly/JavaScript binding must be verified against the Bergamot version bundled by Glyphlet. The dictionary layer must use a small adapter contract rather than depend on undocumented binding details.

A term replacement is applied only when the alignment result is valid, unambiguous, and does not overlap another selected replacement. If a range cannot be mapped safely, Glyphlet leaves that part of the machine translation unchanged. A failed dictionary application must not fail the entire translation request.

The implementation must not use blind post-translation search-and-replace. It must not assume that the translated term appears in the same order or at the same position as the source term.

If the selected Bergamot build cannot provide usable source-to-target alignment for marked ranges, term replacement must be disabled for that build. Translation must continue without dictionary enforcement rather than falling back to unreliable string substitution.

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

Storage failures, including IndexedDB errors and quota failures, must be reported without silently discarding changes. The previous valid dictionary revision must remain available when an update fails.

If a dictionary cannot be loaded or validated, it must be excluded from the active set. Other valid dictionaries and ordinary translation must continue to work.

Dictionary-specific failures must not transition the entire page translation state to `error`.

## 11. Caching and invalidation

Dictionary matches are specific to the source text, language pair, and dictionary revisions used during matching.

Any cache containing dictionary-applied translations must include the relevant dictionary revision or a deterministic hash of the active dictionary set in its cache key.

Editing, enabling, disabling, importing, or deleting a dictionary invalidates affected cached results. It must not invalidate translations for unrelated language pairs.

A translation already in progress may finish using the dictionary snapshot captured when the request started. A new request must use the latest dictionary revisions. Stale-result checks remain the responsibility of the translation pipeline.

## 12. MVP boundaries

| Capability | MVP |
|---|---|
| Built-in dictionaries | Yes, read-only |
| User dictionaries | Yes |
| Directional language pairs | Yes |
| Multiple dictionaries per pair | Yes |
| Dictionary and entry priorities | Yes |
| Case-sensitive matching | Yes |
| Whole-term and substring boundaries | Yes |
| Target capitalization adaptation | Limited |
| Source-to-target alignment | Required for term replacement |
| Automatic inflection | No |
| Context-dependent term selection | No |
| Multi-language concept entries | No |
| TBX and XLSX | No |
| Blind post-translation replacement | No |

## 13. Open technical verification

Before implementation, verify that the selected Bergamot WebAssembly build exposes source-to-target tag alignment to JavaScript with sufficient offset precision for dictionary matches.

Tests must cover:
- Single-word and multi-word terms.
- Overlapping terms and conflicting dictionaries.
- Case-sensitive and case-insensitive matches.
- Unicode text, combining marks, and non-Latin scripts.
- Punctuation and technical identifiers.
- Source and target strings with different word order.
- Missing, invalid, and overlapping alignment ranges.
- Dictionary edits while translation is in progress.
- Direct and pivot translation routes.

The implementation should not claim reliable terminology enforcement until these integration tests pass.
