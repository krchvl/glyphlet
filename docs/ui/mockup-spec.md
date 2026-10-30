# Glyphlet UI Mockup Specification

## 1. Purpose

This document describes the Glyphlet interface concept based on the agreed UI mockup.

It defines the popup structure, primary controls, interface states, settings, and user interaction flows.

Visual properties, color palette, typography, and component styling guidelines are documented separately in `design-system.md`.

The primary goal is to provide users with a simple way to translate the current web page without requiring them to understand the extension's internal implementation.

## 2. Overall Structure

The Glyphlet interface consists of the following parts:

- **Popup** — the primary interaction point.
- **Settings** — a dedicated configuration page.
- **Selected Text Interface** — a compact interface for translating selected text.
- **Page-level Controls** — optional translation controls displayed directly on the web page, if required.

The popup is the primary interface for the MVP.

## 3. Popup

### 3.1. Header

The popup header contains:

- Glyphlet logo.
- Extension name.
- Settings button.

The logo must use the approved brand SVG.

The settings button opens the extension configuration page.

### 3.2. Language Selection

The main popup area contains two language selectors:

- Source Language.
- Target Language.

A language swap button is positioned between the selectors.

Requirements:
- Display the currently selected languages.
- Support searching through the language list.
- Provide automatic source language detection.
- Persist the selected target language across sessions.
- Maintain a compact layout.

Automatic source language detection should be available as a selectable option rather than presented as a technical status.

### 3.3. Primary Action

The primary button controls translation of the current page.

Its behavior depends on the current page state:

| Page state | Action |
|---|---|
| Original | Translate page |
| Translating | Translating... |
| Translated | Restore original |
| Translation error | Try again |

The primary action should remain the most visually prominent element in the popup.

A compact loading indicator inside the button is acceptable while translation is in progress.

A separate technical progress panel is not required.

### 3.4. Translation Mode

A translation mode selector is positioned below the primary action.

Two modes are supported:

**Translated**
- Replaces the visible original text with its translation.
- Primarily displays the target language.
- The original text must remain recoverable.

**Bilingual**
- Displays the original text and its translation simultaneously.
- Visually distinguishes translated content from the original.
- Allows users to compare both versions.

`Translated` is the default mode.

The selected mode should persist and be applied to subsequent translations.

## 4. Popup States

The popup must support the following states.

### 4.1. Ready

The initial state before page translation.

Displays:
- Source Language.
- Target Language.
- Translate page button.
- Translation Mode selector.

### 4.2. Translating

Displayed while translation is in progress.

Behavior:
- The primary button displays `Translating...`.
- A loading indicator may appear inside the button.
- Duplicate translation requests are prevented.
- The rest of the popup layout remains unchanged.

Avoid displaying technical processing stages, model downloads, or internal component states.

### 4.3. Translated

Displayed after successful translation.

Behavior:
- The primary button changes to `Restore original`.
- Selected languages remain visible.
- The current translation mode is preserved.
- Reopening the popup must correctly reflect the current page state.

### 4.4. Error

Displayed when translation cannot be completed.

Behavior:
- Shows a concise and understandable error message.
- Provides an available recovery action, if applicable.
- Uses `Try again` to retry the operation.

Do not expose stack traces, internal error codes, WASM status, or model download details.

Examples of user-facing messages:
- Translation is unavailable for this language pair.
- This page cannot be translated.
- Something went wrong. Try again.

## 5. Selected Text Interface

Selected-text translation is an additional interaction scenario.

A compact interface is expected to appear near the selected text.

Main elements:
- Glyphlet logo.
- Close button.
- Original selected text.
- Translated text.
- Language information.
- Copy translation button.

The interface should not obscure a significant portion of the page content.

The activation mechanism (floating button, context menu, or keyboard shortcut) requires separate agreement.

## 6. Settings Page

The settings page is opened from the popup header.

A two-column layout is proposed:
- Left column — navigation.
- Right column — selected section content.

### 6.1. General

General preferences:
- Theme: System / Light / Dark.
- Default target language.

### 6.2. Languages

Language preferences:
- Preferred target language.
- Automatic source language detection behavior.
- Available language preferences.

### 6.3. Translation

Translation behavior settings:
- Default translation mode.
- Automatic translation of new pages.
- Selected-text translation availability.

### 6.4. Shortcuts

A list of available keyboard shortcuts and customization options, where supported by the browser.

### 6.5. About

Extension information:
- Name and version.
- Project links.
- License and third-party component information.

## 7. Language Selector

The language selector is a compact searchable dropdown.

Each option may contain:
- Language name.
- Native language name.
- Language code, if necessary.

Requirements:
- Search must filter available languages.
- The selected language must be visually highlighted.
- The list must support scrolling.
- The selector must work correctly with a large number of languages.

## 8. Page-level Controls

Additional controls displayed directly on the web page are not mandatory for the initial MVP.

If implemented, their responsibilities are:
- Display available translation actions.
- Allow restoring the original page.
- Avoid obstructing the main page content.
- Follow the same visual system as the popup.

A persistent browser sidebar is not planned.

## 9. Primary User Flows

### 9.1. Page Translation

1. The user opens the popup.
2. Selects the source and target languages.
3. Changes the translation mode if necessary.
4. Clicks Translate page.
5. The extension translates the page.
6. The translated content becomes visible.

### 9.2. Restore Original

1. The user opens the popup on a translated page.
2. The primary button displays Restore original.
3. The user clicks the button.
4. The original page content is restored.

### 9.3. Retry Translation

1. Translation fails.
2. The user sees an understandable error message.
3. The user clicks Try again.
4. The extension retries the operation.

### 9.4. Selected Text Translation

1. The user selects text on a page.
2. Activates the translation feature using an available mechanism.
3. Receives a compact interface with the translation result.
4. Copies the translation if necessary.

## 10. UI Limitations

The regular user interface must not expose:

- Available translation models.
- Manual model download management.
- Technical resource download progress.
- WASM status.
- Internal extension component states.
- Detailed text processing information.
- Technical logs and diagnostics.

The interface should only communicate information necessary to perform an action or understand a problem.
