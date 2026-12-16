# Glyphlet Popup Specification

## 1. Status and purpose

This document defines the target popup design. It is not a description of a fully implemented interface.

The popup is implemented (issue #53): the header, the language bar with searchable selectors, and the two content cards live in `src/entrypoints/popup/` and `src/widgets/`, built on the design-token layer in `src/shared/styles/` and the logic-free component layer in `src/shared/ui/`. The language pair comes from executable catalog pairs; both languages persist across sessions.

Direct text translation is implemented in the popup: typing in the source card translates after a 400 ms pause, the previous result is cleared while a new request runs, and the translated card shows the result, a translating/downloading status, or a readable error with a **Try again** action. The source text is capped at 5000 UTF-16 code units. Auto-detect is not offered in this mode: typed text has no page metadata to resolve, so the source language is explicit. Multiple requests are single-flight: a new text or pair cancels the superseded request. The "Translate?" page banner is product-integrated: page access is declared in the manifest and granted at install, and the banner appears automatically when the declared page language differs from the browser language. It drives page translation, model download, cancel/retry and restore. The popup keeps direct text translation and exposes no page-banner control.

The popup should let a user translate with as few decisions as possible. It must not make the user understand models, engine states, or internal browser architecture.

## 2. Popup information architecture

The popup has one primary job: configure the language pair and translate the text the user asks for.

Product decision (2026-11-11, amended 2026-11-13): the popup uses the following fixed structure. The page-translation action described in §2.4 moves to the page banner mode and is not shown in the popup.

### 2.0. Implemented shell structure

The popup is composed of three regions:

1. **Header** — Glyphlet brand mark and wordmark on a dark surface, with a menu icon button on the right that opens the in-popup menu view (§5). The pin control was removed (2026-11-13): an action popup always closes on focus loss, so a pinned-popup mode cannot be implemented with this container.
2. **Language bar** — a dark substrate directly under the header holding the source and target selectors (§2.3) and the swap control between them.
3. **Content area** — a light region holding two side-by-side cards: an editable source card ("Type or paste text") and the translated card, each with a copy action in its lower corner; the source card also carries a clear action that empties the text (and with it the shown result and the stored session state). The cards sit flush against the dark region and split it in half.

While the session state is loading, the shell shows a full-shell dark loading state with the animated brand icon (`design-system.md` §7) over an indeterminate progress bar (accent color on a subtle dark track, no percentages); a dimming layer behind the shell keeps the canvas wedges dark so no light corners show through. When the session state is applied, the splash and the dimming layer fade out together (180 ms), cross-fading the corners into the canvas gradient.

The header and language bar use the dark palette tokens; the content area uses the light palette tokens (see `design-system.md` §3). This mixed composition is fixed; see §6 for the theme decision.

The popup window keeps a constant height: the selector menu renders as an overlay above the content and must never change the popup's dimensions.

### 2.1. Header

Contains:
- Glyphlet app icon and wordmark.
- Menu button (opens the menu view, §5).

Use the current dark brand icon. The header must remain compact; do not add a tab bar or product navigation to the popup.

### 2.2. Page-translation heading

Superseded by the §2.0 structure decision (2026-11-11): the popup has no page-translation heading; the language bar and content area carry the meaning. Revisit this only if the workflow step needs a heading again.

### 2.3. Language pair

Display two selectors:
- **From** — the saved source language; defaults to the first run pair (RU → EN).
- **To** — the saved target language.

Requirements:
- Both selectors open a searchable language list.
- Display readable language names; show language codes only when needed to distinguish entries.
- Persist both languages across sessions; never write defaults while the saved values are still loading.
- Only executable direct pairs are offered; if the saved pair is no longer executable it is clamped to an available one.
- Show the swap control only when the reverse pair (`target → source`) is executable; otherwise disable it.
- Do not download a model merely because a language preference changes.
- Auto-detect is not part of the popup text mode. The banner resolves the page's declared `documentElement.lang`; content-based detection remains deferred (technical-risks.md Q-09).
- Languages with an installed executable pair are marked with a small success-colored check icon in the list (`catalog.pairStatuses` data).
- The info pane (design-system.md §6.7) shows the highlighted language's name and native name over a label–value specification: Code, Script, and On device. The status value is a dot plus text from `catalog.pairStatuses` (protocol.md §6.5, refreshed on model status changes): **Loaded** (green dot) and **Installed** (yellow dot) with the download date and the on-device size as meta lines, **Available** (neutral dot; not installed or readiness unknown) with the expected download size, or **Downloading…** while a download runs. The pane stays inside design-system.md §6.7 and never exposes model identifiers or progress.

### 2.4. Primary action

Implemented in the page banner (2026-11-16). The action belongs to the page-translation mode: the banner appears automatically when the declared page language differs from the browser language and page access is granted. The banner keeps the documented states:
- Original page — **Translate page**.
- Translation in progress — no phase button: the status pill below the banner carries `Translating…` and its border fills from the bottom centre toward the edges and up with the page progress (design-system.md §6.8); **Cancel** available while starting/translating.
- Missing models — no phase button: the pill carries `Downloading the translation model…`; the requested translation starts once the downloads finish, without another user action.
- Translated page — **Restore original**; no status line for translated or partially translated results (restore conflicts and errors keep theirs).
- Recoverable failure — **Try again**.

The banner follows the theme preference from the popup Settings (design-system.md §8): the resolved theme is applied inside the banner's shadow root, `system` follows `prefers-color-scheme` live, and preference changes apply while the banner is visible.

While the work runs (starting, downloading, translating) the banner stays on screen and a status pill renders below it with the phase status and a spinner (design-system.md §6.8); during translation the pill's border also fills from the bottom centre toward the edges and up, following the page progress. The banner's own status line is suppressed while the pill is shown. After the banner hides, a matching confirmation pill reports completed actions (`Never translate <language>.`, `Hidden for this site.`) for a few seconds; these confirmations have no undo. A successful restore shows the same success pill with `Original page restored.` below the banner while the banner stays visible.

### 2.5. Local-processing reassurance

A quiet line in the page banner or the popup may state that translation happens on the device. Do not turn this into a large promotional panel or expose engine/model details.

### 2.6. Text-translation states

| Card state | Translated card |
|---|---|
| Empty source | "Translation will appear here"; copy disabled |
| Typing or request running | Previous result cleared; "Translating…" |
| Missing models | "Downloading the translation model…"; a status pill over the translation view names the pair and shows the download progress |
| Result | Translated text; copy enabled |
| Error | Human-readable message in the error tone and a compact **Try again** action |

While the popup waits for models, the pill from `design-system.md` §6.10 floats at the bottom of the translation view: `Downloading English → Russian…` with a percentage and a thin progress bar when the total size is known, an indeterminate bar otherwise. It names languages, never model identifiers, and disappears when the download settles or the request is abandoned. The card keeps its own short status line; the pill is the only place the popup shows download progress.

Typing uses a 400 ms debounce. Changing the text or the language pair cancels the superseded request; the visible result never belongs to older text. The source card shows a character counter (`length / 5000`); it switches to the error color in the last 10% of the limit. The source text and its last successful translation persist locally (`storage.local`) across popup sessions: a reopened popup shows the text and result exactly as left, and editing the text triggers a new translation. The model download survives the popup closing; a reopened popup detects it from the translation error/status and keeps waiting without restarting the download.

## 3. Popup states

The table describes the page-translation mode (see §2.4). It is implemented in the page banner; the popup itself only has the language selectors and the two text cards.

| State | Main action | Supporting UI |
|---|---|---|
| Ready | Translate page | Source and target selectors |
| Translating | Translating… | Animated Glyphlet mark; optional Cancel action |
| Translated | Restore original | Concise translated-state label |
| Error | Try again | Human-readable message and recovery action |

### 3.1. Ready

Show the source and target selectors and the primary Translate page button. Use the static brand icon.

### 3.2. Translating

Use the theme-specific animated icon:
- Light: `src/assets/brand/glyphlet-icon-light-vector-animated.svg`.
- Dark: `src/assets/brand/glyphlet-icon-dark-vector-animated.svg`.

The animation is a visual indicator, not a progress measurement. Do not invent percentages, elapsed time, segment counts, or technical stages. Keep the language pair visible and prevent duplicate requests.

### 3.3. Translated

Change the primary action to Restore original. Keep the selected target language visible. Reloading the page or reopening the popup on the same tab must reflect the actual page state.

### 3.4. Error

Display a concise message that explains what the user can do next. Do not expose stack traces, internal error codes, WASM status, model IDs, or raw engine errors.

Examples:
- This page cannot be translated.
- This language pair is not available.
- Translation failed. Try again.

## 4. Selected-text translation

Selected-text translation is a separate contextual interaction, not a second tab in the page-translation popup.

Its compact interface may appear near selected text and contain:
- Glyphlet icon and close control.
- Original selected text.
- Translated text.
- Language direction.
- Copy action.

The activation mechanism remains a separate product decision. Do not add an unapproved popup mode switch or imply that the selected-text entry point is already implemented.

## 5. Menu (settings)

Decision (2026-11-17): the header menu button opens a menu view rendered as a panel inside the popup, replacing the earlier "settings page" concept for the MVP.

The transition is a push: the menu panel slides in from the right edge beneath the persistent header, while the translation view shifts left (−22%) and dims toward the dark background behind it. The header stays in place; its button morphs between the menu and back icons at the same spot and toggles the view. Opening runs 440 ms, closing 320 ms (iOS-style deceleration curve); transitions are disabled under reduced motion. The panel must not change the popup's dimensions.

The menu panel is a light surface over the content area. Its content is a list of navigation rows (decision 2026-11-17): each row is a full-width button with a leading accent-colored icon, a title with a muted description, and a trailing chevron in the text color (black in the light theme, white in the dark theme) that turns accent-colored on hover; rows have hover and keyboard-focus states.
- Settings — theme preference (System/Light/Dark as three mini-preview cards: each card shows a thumbnail of the popup in that theme, System splits diagonally, the selected card carries an accent ring and a check) and the default target language.
- Dictionary — "Translation overrides" row leading to the saved-phrase section (see below).
- Models — management & storage (see below).
- Privacy — local-processing explanation plus Clear page-translation preferences and Clear typed text actions, each with a two-step inline confirmation.
- About product (section label) — About Glyphlet (version, tagline, project link) and Help & Support (short FAQ and issue-tracker link).

Decision (2026-11-18): every row navigates to its own section view. Sections push in from the right beneath the persistent header with the same 440/320 ms recipe while the menu shifts left (−22%), dims, and becomes inert; Escape closes exactly one layer at a time (language picker → section → menu), and the header button gains a third state — a back arrow that returns from the section to the menu.

The Models section lists installed pairs with their route's installed size and download date, names the pivot intermediate when the selected route uses one, and offers a two-step Delete action; downloading pairs offer Cancel. Model management is pair-level in the background (`model.deletePair`, `model.cancelPairDownload` — see `docs/protocol.md`): models shared with other pairs are kept and reported, then a separate forced confirmation names the affected pairs. The section itself does not show model names, WASM details, or download progress; the text-translation view's download pill (§2.6) is the one place the popup shows progress.

Decision (2026-11-26): the Dictionary section is implemented (`src/widgets/popup-sections/DictionarySection.tsx`) over the `dictionary.*` messages in `docs/protocol.md` §6.9. The same day it was revised to the model below: a built-in dictionary is one row with one switch, and a section of the user's own phrases; the earlier design listed a shipped phrase per row and offered a copy-to-override action, which is dropped.

It opens on the pair the translation screen uses, and browsing another pair here does not change the translation direction. The pair is chosen with the translation screen's own controls: two language chips in the row rhythm of the section, each opening the same full-surface language picker with search and the info pane (§6.7 of `design-system.md`). The lists name only the pairs the catalog can translate, and neither list disables the opposite side's language — the source may take the language the target currently holds, and the pair follows to a direction the catalog offers; the list is re-read when either side changes, and a read that is superseded never paints over the pair the user reached. Escape closes the picker first, then the section, then the menu.

The section is grouped by what the user owns a decision about. Under "Built-in dictionaries" each shipped dictionary is a single row: its name as the title, the direction and how many phrases it holds as the muted meta line (`EN → RU · 41 phrases`), and a switch on the right. No word inside such a dictionary is listed, edited or removed here — a phrase of a built-in dictionary has no row and no control, because the dictionary as a whole is the thing the user decides about. Under "My phrases" the saved rows carry the source phrase as the title and the saved wording below it, plus a state badge — "Replaces a built-in phrase", "Turned off" — in the same muted meta line as the Models section's size and date. A saved row offers three icon actions: `Power` to turn it off and on, `Pencil` to edit, and a trash action whose label is "Restore built-in phrase" when a switched-on dictionary ships the same phrase and "Remove phrase" otherwise; removal uses the same two-step inline confirmation as Privacy and Models. Making a phrase override a shipped one is an ordinary add: save the same wording, and it outranks the dictionary.

The switch is the shared `Switch` primitive (`design-system.md` §6.9), not a checkbox or a second button style. It is the only write a built-in dictionary has, and it shows the position the background answered with rather than one guessed locally, so a slow or failed write leaves the switch where it was and puts the reason in that row's own error line. Only one write is in flight in the section at a time: while a dictionary is switching, the phrase-row actions are disabled, and vice versa, because both move the same rule-set version.

Adding and editing share one inline form (Term / Use this translation) rendered in place of the "Add phrase" button; the form's pair scope is recorded so a half-written entry never appears against another pair. Empty fields are refused locally, and only a background failure that names the row (`INVALID_PAYLOAD`, `RESOURCE_UNAVAILABLE`) is shown in the form's or row's own words — anything else keeps a generic line. A failed refresh leaves the visible rows on screen with a retry, so an error never empties the list the user was working with. A dictionary that could not be read is reported as one line — "A built-in dictionary could not be read, so its phrases are not applied." — without repeating the internal reason.

The one limitation the section states is phrased from the capability the background reports (`state.canMapPartial`), not from a hardcoded branch: today it reads "A saved phrase replaces a sentence that matches it completely. Inside a longer sentence the wording stays as the translation gives it." No text in the section mentions models, WASM, alignment, offsets, or a dictionary's internal identifier.

A divider separates the footer: a static "Version <manifest version>" row with no icon, no chevron, and no action yet; the version is read from the runtime manifest.

## 6. Theme behavior

Support System, Light, and Dark. System is the default. The popup must preserve the same layout and visual hierarchy in both themes.

Decision (2026-11-18): theme switching is implemented in the Settings section. The preference (`settings:theme`, values `system`/`light`/`dark`) resolves through `prefers-color-scheme` while `system` is selected; the resolved value is applied as a `data-theme` attribute on the popup document and remaps the light content-region tokens onto the dark palette (`design-system.md` §8). The dark header region stays dark in every theme. The stored theme is applied before the first paint; the splash covers the remaining latency. A theme change through Settings is covered by the splash with a determinate progress bar while the swap and its transitions run underneath; the splash is skipped when the resolved theme does not change. Verified live in Chrome MV3 on 2026-11-18 (`docs/technical-risks.md` Q-12).

See `design-system.md` for exact color and component tokens.

## 7. Interaction and privacy constraints

- Page translation is the primary popup action.
- Page content and selected text must remain on-device; do not introduce cloud translation.
- Do not expose model names, WASM, engine internals, or technical download progress. The one deliberate exception is the popup model-download pill (§2.6), which shows the pair's progress without model identifiers.
- Do not trigger model downloads when the user changes a language.
- Avoid history, analytics, telemetry, and unnecessary navigation elements.
- Preserve the user's original page and expose Restore original after a successful translation.

## 8. Mockup interpretation

There is no reference mockup image in the repository; the previous mockup file was removed during the 2026-11 rebranding. This specification and `design-system.md` are the authoritative visual references. If implementation constraints require a visual adjustment, update the specification and the design system together.

### Page banner with iframe documents

The banner appears only in the top document. Its existing translation progress, Cancel and Restore apply to every current participant in the tab, with the same language pair. Restore remains busy until acknowledgements settle and reports partial restoration if an existing document cannot restore. No per-frame controls, engine details, model progress or new visual components are introduced.
