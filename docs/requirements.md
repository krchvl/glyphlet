# Glyphlet — MVP Requirements

## 1. Overview

Glyphlet is a lightweight browser extension for translating webpages and selected text locally using the Bergamot translation engine.

The primary goal is to provide convenient, privacy-focused translation without sending webpage content to external translation services.

The MVP focuses on reliable local translation, terminology customization, and translation model management.

### Implementation Checkpoint

This document contains product requirements, including work that is not yet implemented. The current preview supports webpage translation/restoration and typed or pasted text in the popup. It does not implement selected-text activation, content-based language detection, dictionary import/export, or a standalone options page.

| Area | Current preview |
| ---------------- | ------------------------------------------------------------------------------------ |
| Text translation | Popup input with a 5,000 UTF-16 code-unit limit; source and result persist locally |
| Page language | Declared document language plus explicit source/target controls |
| Resources | Bundled catalog and engine; model binaries download when translation is requested |
| Model management | Installed/downloading pairs, cancellation, removal, and shared-file confirmation |
| Dictionaries | Built-in set switches and custom rules for supported whole-segment/sentence matches |
| Settings | Popup menu sections, themes, target language, automatic offers, and site preferences |
| Interface language | Follows the browser UI language; catalogs for `en`, `ru`, `de`, `es`, `fr`, `it`, `zh-CN` |
| Selected text | Planned; no selection action or contextual translation UI |

See [project state](../PROJECT_STATE.md) for validation limits and the [usage guide](usage.md) for supported workflows. The requirements below do not establish that every item is available in the preview.

## 2. MVP Goals

The MVP must allow users to:

- Translate an entire webpage.
- Translate selected text on demand.
- Run translations locally using Bergamot.
- Discover and manage translation models.
- Use built-in and user-created dictionaries.
- Restore the original webpage content after translation.
- Configure basic translation preferences.

## 3. Functional Requirements

### 3.1. Webpage Translation

- The user must be able to initiate translation of the current webpage.
- The extension must detect the source language when possible.
- The user must be able to select the target language.
- The extension must translate eligible textual content while preserving the page's general structure and functionality.
- The extension must handle dynamically added or modified textual content within the supported document context.
- The user must be able to restore the original webpage content.
- Restoring the original content must not overwrite unrelated changes made by the website or user after translation.
- The extension must avoid translating excluded elements such as scripts, styles, and code blocks.
- Translation must not require sending webpage content to an external translation service.

### 3.2. Selected Text Translation

- The user must be able to select text on a webpage and request its translation.
- The translation must be displayed without requiring a full-page translation.
- The extension must provide a way to dismiss the translation interface.
- The selected text must remain unchanged unless the user explicitly requests otherwise.
- Selected text translation must use the currently configured target language unless the user explicitly selects another one.

### 3.3. Translation Engine

- Bergamot must be used as the primary translation engine.
- Translation must execute locally in the browser.
- The engine must support asynchronous communication with other extension components.
- The extension must handle engine initialization failures and translation errors.
- The engine must release resources when they are no longer needed.
- Translation requests must not block the browser's main thread.

### 3.4. Model Management

- The extension must support models bundled with the extension.
- The extension must support models downloaded separately by the user.
- The user must be able to inspect available and installed models.
- The user must be able to identify which language pairs are supported by available models.
- The user must be able to download required models.
- The extension must provide download progress and error feedback.
- The user must be able to cancel an ongoing download.
- The user must be able to remove downloaded models.
- Model files must be validated before being used.
- The extension must account for available storage and memory constraints.
- Interrupted downloads must not leave partially installed or unusable models.
- The extension must distinguish between unsupported language pairs and supported language pairs with missing models.

### 3.5. Dictionaries

- The extension must provide a built-in dictionary mechanism.
- The user must be able to create and manage custom terminology entries.
- Dictionary entries must define source and target terms.
- Dictionary entries must be associated with a specific source and target language pair.
- Dictionary matching must respect the selected translation language pair.
- The user must be able to create user dictionaries bound to a specific language pair, containing word → translation entries.
- A user dictionary is bound to a language pair chosen explicitly at creation; this choice is independent of the translation pair currently selected in the popup.
- The Dictionary section lists user dictionaries of every language pair, and each row identifies the pair it belongs to.
- The user must be able to enable or disable a user dictionary as a whole and delete it, which removes its entries.
- The user must be able to open a built-in dictionary to review its words and override, add, edit, remove, or restore their own pair-specific words, and remove a shipped phrase so it stops being applied.
- The extension must define deterministic matching and conflict resolution rules.
- User-created dictionary entries must persist between browser sessions.
- Dictionary functionality must be integrated into the translation pipeline.

Dictionaries are intended for terminology control and consistent translation of specific terms. User dictionaries let users collect their own translations for a pair. They do not replace translation models or provide general-purpose machine translation.

The matching algorithm and integration points are defined in [dictionaries.md](dictionaries.md).

Implemented in `docs/dictionaries.md`; one documented MVP limitation: a saved term is applied when the matched wording covers a whole sentence, and a term that only covers part of a sentence is listed in the interface without being substituted (`docs/technical-risks.md` R-33, R-34).

### 3.6. Settings

The MVP must provide basic settings for:

- Interface language.
- Preferred source language.
- Preferred target language.
- Translation behavior.
- Dictionary management.
- Model management.

Settings must persist between browser sessions.

The implemented settings and their UI representation are defined in [the popup specification](ui/mockup-spec.md).

### 3.7. Error Handling and Feedback

- The user must receive understandable feedback when translation cannot be performed.
- The extension must distinguish between missing models, unsupported language pairs, engine failures, and other operational errors where possible.
- Long-running operations must expose their progress.
- The user must be able to cancel supported long-running operations.
- Interrupted operations must not leave the extension in an inconsistent state.

### 3.8. Language Pair Availability

- The extension must expose the language pairs supported by available translation models.
- The user must be able to identify which models are required for a selected language pair.
- The extension must prevent translation requests for unsupported language pairs.
- The extension must distinguish between unsupported language pairs and supported pairs with missing models.

### 3.9. Dictionary Persistence

- User-created dictionary entries must persist between browser sessions.
- Dictionary entries must be associated with a specific source and target language pair.
- The extension must provide basic dictionary entry management, including creation, editing, and deletion.
- Dictionary matching and conflict resolution rules must be deterministic.

## 4. User Scenarios

### Scenario 1: Translate a webpage

1. The user opens a webpage.
2. The user activates Glyphlet.
3. The extension detects the source language when possible.
4. The user selects or confirms the target language.
5. Glyphlet checks whether the required language pair is supported.
6. If the language pair is supported but resources are missing, the translation request starts their download.
7. Glyphlet verifies and installs the resources, showing progress and cancellation controls.
8. The extension translates eligible webpage content locally.
9. The user reads the translated page.
10. The user can restore the original content.

### Scenario 2: Translate selected text

Planned scenario; no selection-translation action is implemented in the current preview. Typing or pasting text in the popup is the available alternative.

1. The user selects a text fragment.
2. The user invokes Glyphlet's selection translation action.
3. Glyphlet determines the source language when possible.
4. Glyphlet uses the configured target language.
5. The selected text is translated locally.
6. The result is displayed in a lightweight interface.
7. The user dismisses the interface and continues browsing.

### Scenario 3: Manage translation models

1. The user opens model management.
2. The extension displays installed, loaded, and downloading language pairs.
3. The user inspects installed sizes, dates, and any pivot intermediate language.
4. The user can cancel an active download or remove installed resources, confirming shared-file deletion separately when needed.
5. Supported directions and expected download sizes are available in the language pickers.
6. The user may add a language pair explicitly and download its models before translating; requesting a translation still downloads and validates any missing resources on demand.

### Scenario 4: Use a custom dictionary

1. The user opens dictionary management.
2. The user creates a named user dictionary, choosing its source and target languages.
3. The user adds word → translation entries to it.
4. Glyphlet stores the entries.
5. During translation, the dictionary mechanism applies the configured terminology.
6. The user can edit or remove an entry, switch the dictionary off, or delete it.
7. The dictionary and its entries remain available after restarting the browser.

### Scenario 5: Handle an unsupported language pair

1. The user selects a source and target language.
2. Glyphlet checks whether the language pair is supported.
3. If no compatible model is available, the extension informs the user.
4. The user can select another supported language pair.
5. Translation does not start until a compatible model is available.

## 5. Non-Functional Requirements

### 5.1. Privacy

- Webpage content must be processed locally.
- No external translation API may be required.
- No webpage content may be transmitted to third-party translation services.
- Model discovery and download mechanisms must not transmit webpage content.

### 5.2. Performance

- Translation must not unnecessarily block the browser's main thread.
- Large webpages must be processed in manageable batches.
- Model loading and translation must account for browser memory limitations.
- The extension must avoid redundant translation work where possible.
- Translation scheduling must avoid unnecessary interference with normal webpage interaction.

### 5.3. Reliability

- Translation failures must not permanently damage the original webpage.
- The extension must support restoring original content.
- Restoration must preserve unrelated changes made to the webpage after translation.
- Model downloads must include integrity verification.
- Background operations must handle cancellation and failures.
- Failed translation operations must not leave the page in a partially corrupted state.

### 5.4. Compatibility

- Chrome and Firefox are the initial target browsers.
- Browser-specific API differences must be handled explicitly.
- The extension must use Manifest V3 where supported by the target browser.
- Browser compatibility requirements must account for WebAssembly, Web Workers, and required WASM features.

### 5.5. Maintainability

- Application responsibilities must be separated into logical components.
- Communication between execution contexts must use explicit typed contracts.
- Translation engine integration must remain isolated from webpage rendering and UI logic.
- Browser-specific functionality must be isolated from shared application logic where practical.

## 6. Constraints

- Translation quality and available language pairs depend on the models supported by Bergamot.
- Local translation performance depends on the user's hardware and browser environment.
- Model downloads may require significant storage and bandwidth.
- WASM SIMD support and browser execution restrictions may affect engine availability.
- Browser extension APIs differ between Chrome and Firefox.
- The extension must comply with the licenses and distribution requirements of its dependencies and translation models.
- Some webpages may restrict script execution or contain structures that cannot be reliably translated.
- Full translation of all embedded or isolated browsing contexts cannot be guaranteed.

## 7. Non-Goals

The following features are outside the initial MVP scope:

- Cloud-based translation services or remote AI translation.
- Automatic translation of every visited webpage without user configuration.
- Guaranteed translation of all content inside cross-origin iframes or isolated browsing contexts.
- Translation of images, audio, and video.
- OCR-based translation.
- Document translation for PDF, DOCX, and other file formats.
- Collaborative dictionaries or cloud synchronization.
- User accounts and authentication.
- Cross-device settings synchronization.
- Advanced translation customization or model fine-tuning.
- A mobile browser extension.
- A built-in translation model training pipeline.

These features may be reconsidered after the MVP is validated.


### Page-translation interaction (2026-12-16)

Page translation is controlled by a separate current-page screen covering the text translator in the popup, with an explicit Hide button and a compact island to reopen controls. Websites contain no injected translation controls or floating notifications. Offers open the popup once per origin per browser session when the declared language differs from the browser UI language. Automatic offers are globally switchable and suppressible by language or by origin for 1/7/30 days or forever. Manual controls remain available. Closing the popup does not cancel accepted page work. Progress, errors and restoration controls are inline.

A manual translation is remembered for its origin: later pages of that site whose declared language matches the remembered source start translation on their own, without opening the popup. The page screen shows the state as a per-site switch. Turning it off stores an explicit opt-out that a later manual translation does not reverse. Pages in another language on the same site remain original. Automatic translation still requires prior user configuration, so the non-goal above remains valid.
