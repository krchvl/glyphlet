# Glyphlet Popup Specification

## 1. Status and purpose

This document defines the target popup design. It is not a description of a fully implemented interface.

The popup is implemented (issue #53): the header, the language bar with searchable selectors, and the two content cards live in `src/entrypoints/popup/` and `src/widgets/`, built on the design-token layer in `src/shared/styles/` and the logic-free component layer in `src/shared/ui/`. The language pair comes from executable catalog pairs; both languages persist across sessions.

The popup supports typed-text translation and a separate current-page screen. Automatic proposals open this screen above the text translator; Hide returns to text mode. Page controls and all progress live inside the popup; no UI is injected into websites.

The popup should let a user translate with as few decisions as possible. It must not make the user understand models, engine states, or internal browser architecture.

The interface language follows the browser's UI language by default (`../i18n.md`); Settings lets the user override it with System or one of the shipped locales. The labels quoted in this specification are the English catalog values; every shipped locale renders the same states from its own catalog, and a message that arrives over the protocol carries a descriptor that the popup renders in that locale.

Decision (2026-12-29): a freshly installed extension opens a first-run flow in the popup before the translator (§2.7). It is not dismissible and replaces the popup surface until its last step, so the first thing a new user sees is a setup they can answer in four short steps rather than an empty translator.

## 2. Popup information architecture

The popup has one primary job: configure the language pair and translate the text the user asks for.

Product decision (2026-11-11, amended 2026-11-13): the popup uses the following fixed structure. The page-translation action now lives on the separate screen described in §2.4.

### 2.0. Implemented shell structure

The popup is composed of three regions:

1. **Header** — Glyphlet brand mark and wordmark on a dark surface, with a menu icon button on the right that opens the in-popup menu view (§5). The pin control was removed (2026-11-13): an action popup always closes on focus loss, so a pinned-popup mode cannot be implemented with this container.
2. **Language bar** — a dark substrate directly under the header holding the source and target selectors (§2.3) and the swap control between them.
3. **Content area** — a light region holding two side-by-side cards: an editable source card ("Type or paste text") and the translated card, each with a copy action in its lower corner; the source card also carries a clear action that empties the text (and with it the shown result and the stored session state). The cards sit flush against the dark region and split it in half.

While the session state is loading, the shell shows a full-shell dark loading state with the animated brand icon (`design-system.md` §7) over an indeterminate progress bar (accent color on a subtle dark track, no percentages); a dimming layer behind the shell keeps the canvas wedges dark so no light corners show through. When the session state is applied, the splash and the dimming layer fade out together (180 ms), cross-fading the corners into the canvas gradient.

The header and language bar use the dark palette tokens; the content area uses the light palette tokens (see `design-system.md` §3). This mixed composition is fixed; see §6 for the theme decision.

The popup window keeps a constant height: the selector menu renders as an overlay above the content and must never change the popup's dimensions.

The first-run flow (§2.7) covers the shell instead of replacing it: it is a full-surface overlay, so it is also bound by the fixed popup size and scrolls its own body.

### 2.1. Header

Contains:
- Glyphlet app icon and wordmark.
- Menu button in text mode (opens the menu view, §5); a white close icon replaces it while the current-page screen is visible (§2.4).

Use the current dark brand icon. The header must remain compact; do not add a tab bar or product navigation to the popup.

### 2.2. Page-translation heading

Superseded by the §2.0 structure decision (2026-11-11): the popup has no page-translation heading; the language bar and content area carry the meaning. Revisit this only if the workflow step needs a heading again.

### 2.3. Language pair

Display two selectors:
- **From** — the saved source language; defaults to the first run pair (RU → EN).
- **To** — the saved target language.

Requirements:
- Both selectors open a searchable language list. Any translation-language picker, including page and Settings selectors, hides the popup header and occupies the full popup surface until closed. The interface-language select in Settings is a compact custom dropdown instead.
- Display readable language names; show language codes only when needed to distinguish entries.
- Persist both languages across sessions; never write defaults while the saved values are still loading.
- Only executable direct pairs are offered; if the saved pair is no longer executable it is clamped to an available one.
- Show the swap control only when the reverse pair (`target → source`) is executable; otherwise disable it.
- Swapping exchanges the card texts together with the pair: the translation becomes the new source text and the previous source text shows as its translation, so the visible answer is not discarded. Without a translation only the pair swaps and the typed text stays.
- Do not download a model merely because a language preference changes.
- Auto-detect is not part of the popup text mode. The page coordinator resolves the page's declared `documentElement.lang`; content-based detection remains deferred (technical-risks.md Q-09).
- Languages with an installed executable pair are marked with a small success-colored check icon in the list (`catalog.pairStatuses` data).
- The info pane (design-system.md §6.7) shows the highlighted language's name and native name over a label–value specification: Code, Script, and On device. The status value is a dot plus text from `catalog.pairStatuses` (protocol.md §6.5, refreshed on model status changes): **Loaded** (green dot) and **Installed** (yellow dot) with the download date and the on-device size as meta lines, **Available** (neutral dot; not installed or readiness unknown) with the expected download size, or **Downloading…** while a download runs. The pane stays inside design-system.md §6.7 and never exposes model identifiers or progress.

### 2.4. Current-page screen

Page translation opens as a separate screen covering the main popup interface beneath the persistent header. Automatic opening shows this screen unless the user has dismissed it before, and it happens once per origin per browser session; the background marks only the document whose popup it opened, and the popup consumes that marker, so the expansion belongs to that single popup session. Every later opening of that document — including after in-page SPA navigation — and every other manual opening starts on the compact launcher, which opens the screen on demand. Hiding the screen with Hide is remembered across pages and browser sessions and suppresses later automatic offers; the compact launcher remains available for manual access. The screen is not an accordion and never pushes the text translator down the page.

Command results, errors and busy state belong to the current tab/document and command revision. Switching documents clears the previous command's busy/error state; late completion of that command cannot affect a new document or a newer command, including after returning to the original tab.

Opening and hiding use the same push as the menu (§5): the page screen slides in from the right edge over the text translator, which shifts left (−22 %) and dims; hiding reverses it. Both directions animate because the screen stays mounted, the island follows the translator's push, and the header button morphs in place between the menu and close icons. Opening runs 440 ms, closing 320 ms; reduced motion removes the transitions.

The header replaces its menu button with a white close icon while this screen is visible; it has no text, uses the same dark IconButton hover/focus styles as the menu and hides page controls. The screen begins directly with a status heading and icon, site host with its 16 px tab favicon (a neutral globe when missing or unavailable), an independent source/target pair, Translate page and an exclusions menu; there is no separate “Page translation” caption. Hide returns to the ordinary text translator. A compact status island with the site favicon (globe fallback) and a right chevron remains above the text translator and reopens page controls at any time, including when automatic offers or site/language suggestions are disabled. The exclusions control uses a custom theme-aware menu opening above its trigger, with keyboard navigation, outside-click dismissal and Escape closing the menu before the page screen. Its opening and closing match the language picker’s opacity and 0.97→1 scale transitions (`--gl-duration-base`, `--gl-ease`); trigger colors, option hover/focus colors and chevron rotation use `--gl-duration-fast`; the trigger and options use the language selector’s `--gl-text-sm` size, with a medium-weight trigger, with reduced motion respected. The dropdown offers 1, 7 or 30 days, forever for this origin, or never for the selected source language. These choices suppress offers and never prohibit manual translation. The trigger reflects the saved site expiry or permanent site/language exclusion, including after reopening. “Allow suggestions” removes the current origin’s snooze and the selected source language’s exclusion (the language exclusion applies across sites), preserving other exclusions and the global auto-offer setting. Selecting an exclusion closes only the dropdown and keeps page controls open. Failures to save stay visible.

Below the automatic-translation switch the screen carries an “Excluded elements” block. It is part of the page screen, not a menu section: the rules it manages are per-origin and only meaningful for the page in front of the user. The block states what it does in one line (“Elements you pick stay in the original language on this site.”), offers a secondary Select element button and lists the stored rules of the current origin. The same rules are also reachable from the Excluded elements menu section, which lists every site that still holds rules as a card row with its host and count; selecting a site opens a detail screen with that site's rules, an enabled switch and a danger Delete icon per row,. The menu section does not depend on the tab the popup is open for. Each row shows the generated label, the selector in secondary text and two controls: an enabled switch and a danger Delete icon. Deleting takes effect on the first click without a confirmation step, matching the dictionary deletion behaviour. Disabled or deleted rules disappear from the effective set immediately; deleted rules leave the list. The empty state reads “No excluded elements yet. Use Select element to point at one on the page.” The whole block is disabled while a page command runs or the document is revoked, and save failures stay visible in the screen's error slot.

Select element starts a temporary page picker and then closes the popup window, because the picker lives on the page: the user points at an element there and confirms or cancels. A confirmed element stores the rule and reopens the popup of that tab on the page screen, so the stored rule is listed where the pick started; a cancelled picker leaves the popup closed and the user reopens it from the toolbar. While the picker is open the page shows a solid accent outline around the picked element, dashed outlines around every other match, and a compact panel at the bottom center with the candidate selector, the picked element's label and the match count, a scope pair (Only this element / Similar elements) and Cancel. A right click pins the element under the pointer so the selection survives further hovering, and any right click unpins it. Holding Alt (Option on macOS) resolves the pointer against the hit-test stack, so a banner or backdrop can be stepped through to the content it hides, including content marked `pointer-events: none`; holding Shift moves the selection the other way, up to the containing element. Releasing either key returns to the plain pointer target and the page itself is never modified. Clicking an element excludes it, and the panel's Save confirms the candidate it shows, so a scope can be applied without aiming at the page again; Save is disabled while the candidate matches nothing. Escape and Cancel leave the page unchanged. A selector that matches nothing shows the message instead of excluding anything. The picker follows the popup theme and never takes part in translation.

Below the actions the screen carries a “Translate pages on this site automatically” switch. Its subtitle states the current behavior: “New pages in this language start translation on their own.” when on, “Only when you press Translate page.” when off. The entire card, including its title, subtitle and padding, activates the switch. The switch is disabled while a command runs or the document is revoked. The first manual translation turns it on with the accepted pair; turning it off stores an explicit opt-out for the origin that a later manual translation does not reverse. The switch is part of the screen, not the exclusions dropdown: exclusions suppress offers, the switch controls automatic translation itself.

Preparing/downloading show progress in the shared top-center island and Cancel. Translation shows its heading, spinner and Cancel without a progress bar or percentage. Translated or partially translated content offers Restore original without a redundant Translate page action; the UI uses only translated/untranslated outcomes: an internal partial result with applied content shows “Page translated” with the same success icon and styling as a full result, while a partial result without applied content shows “Translate this page?”; there is no separate partial heading or warning; restoration conflicts keep an explicit message. Successful restoration returns to the ready screen without a separate confirmation message or status panel. Errors offer Try again. Closing the popup or hiding the screen does not stop accepted work; reopening reads the coordinator's current state. The underlying text translator stays mounted but inert and hidden from assistive technology, preserving its input, results and operations. Entry focuses Hide, dismissal restores focus to the island, and Escape hides page controls after any language picker has been closed. Hiding the screen restores the header menu button.

The global Settings switch “Offer page translation automatically” defaults to on. Automatic offers compare the declared page language with the browser UI language and occur once per exact origin per browser session, only in the active tab and focused window. Background tabs wait for activation. Unknown languages and unavailable pages remain silent. Existing open popups are never interrupted and rejected opening attempts are not retried during the session. Full page access is required. Origins with automatic translation on are not offered: their pages translate on their own instead.

The page source is its declared language; when the page declares nothing or an unsupported language, the default source preference is used when it is supported. The target priority is unchanged: last selected translation target, then default target preference, then the supported browser-UI target/fallback. The text translator starts from the last selected pair, then the Defaults, then the first-run pair; an unchanged preference is never written back as a selection. A swap button between From and To reuses the text translator’s IconButton and arrows-spread animation. It exchanges only the selected page languages and starts no translation or download; it is disabled while page work or a command is running, when the document is revoked, or when the reverse pair is unavailable. Page language controls do not overwrite the text translator's pair. Their selectors reuse its LanguageChip geometry, dropdown chevrons, hover/focus behavior and searchable picker with pair status; page controls use content-surface theme colors. Page and text resource downloads start only after an explicit translation request.

### 2.5. Local-processing reassurance

A quiet line in the popup may state that translation happens on the device. Do not turn this into a large promotional panel or expose engine/model details.

### 2.6. Text-translation states

| Card state | Translated card |
|---|---|
| Empty source | "Translation will appear here"; copy disabled |
| Typing or request running | Previous result cleared; "Translating…" |
| Missing models | "Downloading the translation model…"; the top progress island names the pair and shows determinate progress when available |
| Result | Translated text; copy enabled |
| Error | Human-readable message in the error tone and a compact **Try again** action |

While waiting for resources, download progress and the language pair appear in the dark top-center progress island. Page preparation and resource downloads use the same island; concurrent tasks appear together and the island resizes to fit. The island also reports two things about text translation: a request still running after 300 ms appears as "Translating text" with the language pair (the input debounce does not count as running), and a failed translation appears as "Translation failed" with the same message shown under the cards. A model download started from the Add models dialog that fails is reported as "Model download failed" with its pair and a dismiss button, since nothing else in the popup shows it; the report stays until dismissed or another download starts. Every error has a dismiss button and leaves with a short fade; a dismissed translation error returns only after the translation leaves its error state. Errors use the error color, are announced as alerts, and are never auto-hidden. The island's only completion report is a finished interface-language change: it names the new language, uses the success color on the icon tile, is announced as a status, carries a dismiss button and hides itself after about two seconds. The page-translation launcher remains a separate button above the text translator. Startup, theme-change and interface-language-change splashes retain their own progress bars.

Typing uses a 400 ms debounce. Changing the text or the language pair cancels the superseded request; the visible result never belongs to older text. The source card shows a character counter (`length / 5000`); it switches to the error color in the last 10% of the limit. The source text and its last successful translation persist locally (`storage.local`) across popup sessions: a reopened popup shows the text and result exactly as left, and editing the text triggers a new translation. The model download survives the popup closing; a reopened popup detects it from the translation error/status and keeps waiting without restarting the download.

Restored translations retain the dictionary fingerprint that produced them. A dictionary-version check may refresh a restored or swapped result only while that result still matches the current text and pair and text translation is enabled. Late page-state read failures are discarded after a newer page command or tab change, just like late successful responses.

### 2.7. First-run flow

Decision (2026-12-29): the flow appears only on a fresh installation. `runtime.onInstalled` with reason `install` writes `settings:onboardingPending` to `storage.local` and then tries to open the popup; `update` and `browser_update` leave the flag alone, so an existing installation is never sent through it. The flag — not the open call — is what makes the flow appear: a browser rejects `action.openPopup` when no window is focused, and an installation can also happen while the browser is shutting down, so a user who misses the popup finds the flow the next time they open it. The popup holds its splash until it has read both the session and the flag, so the flow never flashes in front of a returning user. Finishing the last step clears the flag.

The flow is a full-surface overlay above the splash layer (`--gl-z-onboarding`); the translator stays mounted behind it with `inert` set, so its session, catalog and pair statuses survive and are ready the moment the flow closes. It has no close control: every step has a default answer, so **Continue** always advances, and the final button finishes the flow. The welcome step carries a **Skip** icon button in the dark top band where the back arrow sits on the other steps; it finishes immediately with every default — the system interface language, the system theme, and no language pack, so nothing is downloaded. Steps are Welcome → Interface language → Theme → Languages → Done, and the three middle steps carry a three-dot progress indicator centered on the popup and a back arrow in the dark top band. The current dot is the indigo accent, completed dots the darker indigo, and upcoming dots a faint white. A dark band at the top repeats the popup header — same 64 px height, padding, brand mark and 18 px wordmark — so the flow reads as the same product while the steps sit on the content surface. Each step is sized to fit the fixed 420×440 popup without scrolling; the step body scrolls only if a locale or many added languages make it taller than the available space. The description under a step heading keeps the height of two lines in every locale, so switching the interface language on the language step does not shift the choices below it. Each step opens with a 36 px illustration band (`src/widgets/onboarding/OnboardingArt.tsx`) in place of a static heading glyph; the band is the same height on every step, so the copy below it does not move when the flow advances. The illustrations are decorative (`aria-hidden`) and loop only while their step is mounted; `prefers-reduced-motion` settles each on a still frame. On the three middle steps the noun a step sets — the language, the theme, the languages — carries the accent inside the heading (`Choose your <accent>language</accent>`, `Выберите <accent>тему</accent>`, `添加翻译<accent>语言</accent>`), while the rest of the sentence stays in the step text color. The accented word is a separate catalog key per step and locale rather than markup in the title, so each translation names the exact form its sentence uses.

- **Welcome** — the welcome sentence in the shipped languages (Welcome to Glyphlet, Добро пожаловать в Glyphlet, Willkommen bei Glyphlet, Te damos la bienvenida a Glyphlet, Bienvenue dans Glyphlet, Ti diamo il benvenuto in Glyphlet, 欢迎使用 Glyphlet) cycles one at a time in the heading band, sized like the heading, with the product name in the accent and the rest in the step text color; the heading element stays in the accessibility tree for assistive technology. Below it are one sentence on local processing and two checked points: translation runs on the device, popular languages download in one go.
- **Interface language** — the seven shipped locales plus System, each named in its own language, as equal two-column radio cards. Every card carries two lines, like the picker's language list: the name in its own script on top, and the same language named in the interface language below it in secondary text. System shows the language it currently resolves to rather than a name of its own, so no card has an empty second line; when both names are identical the second line is dropped, which keeps every card the same height and width. The illustration band takes the heading's place and cycles the same question in the shipped languages (Choose your language, Выберите язык, Sprache wählen, Elige tu idioma, Choisissez votre langue, Scegli la tua lingua, 选择您的语言), sized like the heading with the accented word in the accent, while the heading element stays in the accessibility tree for assistive technology. The choice applies immediately through the same preference the Settings section writes; the flow is what repaints, so no splash covers it.
- **Theme** — System, Light and Dark as three cards reusing the Settings mini-preview (`design-system.md` §6.11). The illustration band repeats that miniature and wipes its dark layer over the light one and back.
- **Languages** — the starter pack as selectable tiles in a four-column grid, one per language that is both a shipped interface locale and has catalog models in both directions against English (`de`, `es`, `fr`, `it`, `ru`, `zh-hans`, `zh-hant`), each priced with the download size of its two directions. The illustration band shows one bar per language in the grid; the bars of the selected languages light up and fade back down as the tiles are toggled, so the band follows the selection and grows when an extra language joins the grid. The interface language is preselected when the step is first reached. A full-width **Add another language** control below the grid opens the shared language picker for any other catalog language; a picked language joins the same grid as a selected tile, and turning that tile off removes it again. The selection check shares the meta line beside the size so it never covers the name. Nothing is preselected when the interface language is System.
- **Done** — closing sentence and the final button. The illustration band is a check that draws itself once and sends out a ring.

The pack installs both directions against English, which is also what makes every other pair reachable through the pivot route without further downloads. Finishing re-checks each model with `model.check` and starts the missing ones with `model.download` under the popup consumer id, asking for them together so a multi-language pack starts in one round; the background queues whatever exceeds its concurrency limit. The whole set is reported in the shared progress island as one row naming the number of languages; the downloads continue after the flow closes, and a failed start does not keep the user in the flow. Model availability is re-checked rather than trusted, so a model installed while the flow sat open is not downloaded twice, and a model shared by two selected languages is downloaded once.

## 3. Popup states

The table describes the page-translation mode (see §2.4). It is implemented in the full-surface current-page screen; only its compact launcher sits above the text translator.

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
- Settings — theme preference (System/Light/Dark as three mini-preview cards: each card shows a thumbnail of the popup in that theme, System splits diagonally, the selected card carries an accent ring and a check), an interface-language select (System or one of the seven locales, each named in its own language; System follows the browser's UI language; the list opens under the trigger inside the popup rather than in a portal), and two separate groups, Default source language and Default target language, each a labeled row showing the current value and opening the language picker (disabled languages stay unpickable).
- Dictionary — built-in dictionaries with word overrides and named user dictionaries bound to a pair chosen at creation (see below).
- Models — management & storage (see below).
- Privacy — local-processing explanation plus Clear page-translation preferences (including dismissed page offers) and Clear typed text actions, each with a two-step inline confirmation.
- About product (section label) — About Glyphlet (version, tagline, project link) and Help & Support (short FAQ and issue-tracker link).

Decision (2026-11-18): every row navigates to its own section view. Sections push in from the right beneath the persistent header with the same 440/320 ms recipe while the menu shifts left (−22%), dims, and becomes inert; Escape closes exactly one layer at a time (language picker → section → menu), and the header button gains a third state — a back arrow that returns from the section to the menu.

The Models section opens with a short description of what it manages and presents installed pairs as cards with their route's installed size and download date, names the pivot intermediate when the selected route uses one, and deletes a pair on the first Delete action; downloading pairs offer Cancel. An Add models button above the list opens a dialog with the shared pair pickers (both sides preselected from the Defaults when available; the source stays empty when it equals the target) and downloads the missing models of the chosen executable pair, closing the dialog and reporting models that are already installed as a dismissible error in the progress island; the download appears in the shared progress island with its pair and determinate progress. Model management is pair-level in the background (`model.deletePair`, `model.cancelPairDownload` — see `docs/protocol.md`). Delete removes shared model installations without a confirmation or affected-pair list; other routes may need to download the model again when next translated. Selecting a pair card slides a detail panel in over the list with the dictionary detail's 440/320 ms push recipe; it lists each model of the chosen route with its catalog metadata (name, model ID, revision, architecture, upstream version, model format and GEMM precision, license) and its storage state (status, download date, installed and decompressed/download sizes), the per-file list with role, size and checksum prefix, and the download sources with provider, compressed size and encoding. The Mozilla provider opens the official Firefox models page in a new tab; other providers are plain labels. The list rows themselves do not show model names, file details or download progress; progress belongs inside the relevant translation card (§2.6).

The Dictionary section lists user dictionaries of every language pair and the shipped dictionaries of the selected translation pair in one combined list, under a single "Dictionaries" heading. Selecting any dictionary slides its detail screen in over the list with the same 440/320 ms push recipe while the list shifts left (−22%) and dims; the header Back action slides the detail out and returns to the dictionary list before closing the section. Users create a named user dictionary from that list: a Create dictionary button opens a dialog with the name and its source and target languages, each picked through the language picker, with both sides preselected from the Defaults when available; the chosen pair is independent of the translation pair currently selected in the popup, and each row shows the pair it belongs to. The detail view shows the dictionary's words as source → translation rows, allows adding, editing, and removing each word through a modal dialog with Word and Translation fields, and keeps the dictionary's enabled switch visible. User dictionary entries apply only to their own pair.

Each shipped dictionary is a row with its name, a "Built-in" note in the description followed by its direction and word count, and a switch on the right; selecting the row opens its detail screen. That screen keeps the switch visible, lists the shipped words with their effective wording, and allows overriding a shipped word, editing or removing that override, removing a shipped word so its phrase stops applying and the word leaves the list, adding a custom pair-specific word, and editing or removing custom words. An Add word button opens the same dialog with empty fields, and selecting a word row opens it prefilled; there are no separate edit buttons. Removing an override restores the shipped wording. The switch is the shared `Switch` primitive (`design-system.md` §6.9), and reflects the state returned by the background. A failed load or switch remains visible as a concise error.

A divider separates the footer: a static "Version <manifest version>" row with no icon, no chevron, and no action yet; the version is read from the runtime manifest.

## 6. Theme behavior

Support System, Light, and Dark. System is the default. The popup must preserve the same layout and visual hierarchy in both themes.

Decision (2026-11-18): theme switching is implemented in the Settings section. The preference (`settings:theme`, values `system`/`light`/`dark`) resolves through `prefers-color-scheme` while `system` is selected; the resolved value is applied as a `data-theme` attribute on the popup document and remaps the light content-region tokens onto the dark palette (`design-system.md` §8). The dark header region stays dark in every theme. The stored theme is applied before the first paint; the splash covers the remaining latency. A theme change through Settings is covered by the splash with a determinate progress bar while the swap and its transitions run underneath; the splash is skipped when the resolved theme does not change. Verified live in Chrome MV3 on 2026-11-18 (`docs/technical-risks.md` Q-12).

Decision (2026-12-28): an interface-language change is covered by the same splash with an indeterminate bar and confirmed in the progress island. The swap re-renders every localized string in one commit that blocks the main thread for a few hundred milliseconds, so the splash is committed first and the locale is stored only after that commit has painted (`App.tsx`), which leaves the blocking commit behind an overlay that is already on screen; the hold is anchored to the first paint of the swapped interface instead of starting with the swap, and the splash fades once that paint has landed. The splash is skipped when the chosen preference resolves to the locale already shown. Because the Settings panel is what stays open while this happens, the island's notice layer sits above the section panel for as long as the confirmation is visible; the section itself is not closed. Measured in Chrome MV3: no frame ships the new interface without the splash, and no frame shows the English copy after the splash is gone.

See `design-system.md` for exact color and component tokens.

## 7. Interaction and privacy constraints

- Page translation is the primary popup action.
- Page content and selected text must remain on-device; do not introduce cloud translation.
- Do not expose model names, WASM, engine internals, or technical download progress. Deliberate exceptions are the Models detail panel, which shows the selected pair's catalog metadata on request, and inline download progress (§2.6), which shows the pair's progress without model identifiers.
- Do not trigger model downloads when the user changes a language.
- Avoid history, analytics, telemetry, and unnecessary navigation elements.
- Preserve the user's original page and expose Restore original after a successful translation.

## 8. Mockup interpretation

The previous mockup file was removed during the 2026-11 rebranding. Current Chromium screenshots and usage GIFs are available in [the media inventory](../media/README.md), including text translation, the compact page offer, and expanded page controls in both themes. They illustrate recorded implementation states; this specification and `design-system.md` define the interaction and visual rules. If implementation constraints require a visual adjustment, update the specification and the design system together.

### Page controls with iframe documents

The popup presents aggregate state for accessible participating documents in the current tab. Translation, Cancel, and Restore use the same language pair across participants. Restore remains busy until acknowledgements settle and reports partial restoration if an existing document cannot restore. No page banner or per-frame controls are injected; the nonvisual content controllers retain ownership of each document's DOM.
