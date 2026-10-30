# Glyphlet Design System

## 1. Purpose

This document defines the Glyphlet visual system, including its color palette, typography, component geometry, spacing, interaction states, and appearance guidelines.

The Design System ensures visual consistency across all extension interfaces: the popup, settings page, page-level controls, and selected-text translation interface.

Core principles:
- Minimalism without sacrificing functionality.
- Compact layouts and reduced visual noise.
- Primary focus on page translation.
- Consistent components and interaction states.
- Light and dark theme support.
- Consistent use of the Glyphlet brand accent.

## 2. Visual Direction

Glyphlet uses a minimalist interface built around dark navy and neutral surfaces, high-contrast typography, and a mint accent color.

Visual characteristics:
- Minimalist aesthetic inspired by Vercel interfaces.
- Dark surfaces without excessive gradients.
- Subtle borders instead of prominent shadows.
- Moderate corner radii.
- Clear visual hierarchy.
- Minimal decorative elements.

The interface should feel like a compact utility rather than a complex standalone application.

## 3. Color Palette

### 3.1. Core Colors

| Purpose | Dark | Light |
|---|---|---|
| Background | `#0A0F1A` | `#F5FAF9` |
| Surface | `#111827` | `#FFFFFF` |
| Input / Secondary Surface | `#121E30` | `#EDF5F3` |
| Border | `#1F2937` | `#D4E4DF` |
| Primary Text | `#EDF5F4` | `#10251F` |
| Secondary Text | `#91A2B4` | `#647B75` |
| Accent | `#00E5A8` | `#176B58` |

### 3.2. Color Usage

**Background**

The primary background of the popup and settings page.

**Surface**

Used for cards, dropdowns, and grouped interface elements.

**Input / Secondary Surface**

Used for input fields, selectors, and secondary controls.

**Border**

Separates components and defines their boundaries. Borders should remain subtle.

**Primary Text**

Used for primary content, headings, and important interface elements.

**Secondary Text**

Used for labels, supporting information, and descriptions.

**Accent**

Used for:
- Primary action buttons.
- Active elements.
- Selected-state indicators.
- Focus states.
- Subtle brand highlights.

The accent color should be used selectively. Its purpose is to highlight important elements rather than dominate the entire interface.

### 3.3. Semantic Colors

Additional semantic colors may be used for error and status feedback:

- Success — green.
- Warning — amber.
- Error — red.
- Info — neutral blue.

Semantic colors should only be used when communicating a specific state. They do not replace the primary brand accent.

## 4. Typography

The primary typeface is **Inter**.

System sans-serif fonts should be used as fallbacks.

Recommended hierarchy:

| Element | Size | Weight |
|---|---:|---|
| Page Title | 20–24 px | Semibold |
| Section Title | 14–16 px | Semibold |
| Body | 13–14 px | Regular |
| Label | 12–13 px | Medium |
| Caption | 11–12 px | Regular |
| Button | 13–14 px | Medium / Semibold |

Guidelines:
- Avoid oversized headings in the popup.
- Use bold weights sparingly.
- Maintain sufficient text contrast.
- Avoid lengthy descriptions inside compact components.

## 5. Geometry and Spacing

### 5.1. Border Radius

| Component | Border Radius |
|---|---:|
| Small controls | 6 px |
| Inputs / Selects | 8 px |
| Buttons | 8 px |
| Cards | 10–12 px |
| Modal / Large panels | 12–16 px |

Corner radii should remain moderate and consistent.

### 5.2. Spacing Scale

Use a base spacing scale with 4 px increments:

| Token | Value |
|---|---:|
| `space-1` | 4 px |
| `space-2` | 8 px |
| `space-3` | 12 px |
| `space-4` | 16 px |
| `space-5` | 20 px |
| `space-6` | 24 px |
| `space-8` | 32 px |

Compact spacing between 8 and 16 px is preferred for the popup.

## 6. Components

### 6.1. Buttons

Primary button:
- Accent-colored background.
- Contrasting text.
- 8 px border radius.
- Clear visual prominence.
- Hover and focus states.

Secondary button:
- Neutral or transparent background.
- Subtle border.
- Lower visual emphasis.

Icon buttons:
- Compact dimensions.
- Minimal styling.
- Clear hover and focus states.
- Tooltips for actions without an obvious meaning.

### 6.2. Inputs and Selects

Input fields and selectors should:
- Use the Secondary Surface background.
- Have subtle borders.
- Support visible focus states.
- Maintain consistent heights.
- Avoid unnecessary decorative elements.

Language selectors should support searching by language name.

### 6.3. Cards and Panels

Cards are used to group related interface elements.

Guidelines:
- Neutral surface.
- Subtle border.
- Minimal shadows.
- Moderate internal spacing.

Avoid creating a separate card for every small interface element.

### 6.4. Icons

Use simple line icons with a consistent visual style.

Requirements:
- Consistent stroke width.
- Minimal decorative details.
- Clear semantics.
- Consistent sizing.

Icons should not replace text labels when an action might otherwise be unclear.

## 7. Component States

All interactive components should support consistent states:

- Default.
- Hover.
- Focus.
- Active.
- Disabled.
- Loading.
- Error.

States should be visually distinguishable without introducing excessive visual noise.

For long-running operations, a compact loading indicator inside the primary button is acceptable.

## 8. Themes

Glyphlet supports three user-selectable theme preferences:

- System — follows the operating system appearance.
- Light — forces the light theme.
- Dark — forces the dark theme.

The default preference is System.

Both themes must maintain the same layout and visual hierarchy. Changing the theme must not affect component positioning or interaction logic.

## 9. Branding

The Glyphlet logo is the primary visual identifier of the extension.

Guidelines:
- Use the approved SVG logo.
- Do not replace the brand mark with generic translation icons.
- Do not alter the logo's proportions or geometry.
- Avoid arbitrary effects, shadows, and gradients inside the mark.
- Maintain sufficient clear space around the logo.

The brand mint color should remain consistent with the logo and serve as the primary interface accent.

## 10. Accessibility

- Maintain sufficient text and background contrast.
- Do not communicate states through color alone.
- Provide visible focus states.
- Support keyboard navigation.
- Use clear labels for interactive elements.
- Provide accessible names for icon-only buttons.

## 11. Future Development Guidelines

New components should reuse the existing color, typography, and geometry tokens.

When a new visual pattern is required, it should first be evaluated against the existing design system rather than introduced as an isolated style.

Changes to the color palette and brand elements must remain consistent with the current Glyphlet SVG logo.
