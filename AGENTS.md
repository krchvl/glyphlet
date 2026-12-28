# Glyphlet — Agent Instructions

## 1. Project Overview

Glyphlet is a browser extension for translating web pages and selected text locally using the Bergamot translation engine.

The primary goals are:
- Perform translation locally without sending page content to external translation services.
- Support Chromium-based browsers and Firefox.
- Preserve the original page content and provide reliable restoration.
- Keep the user interface simple and focused on translation.
- Minimize unnecessary permissions, dependencies, and background activity.

The application uses WXT, React, and TypeScript.

## 2. Communication Style

Communicate in a concise, professional, and task-oriented manner.

- Be brief, direct, and precise.
- Use a neutral, professional tone.
- Avoid unnecessary introductions, greetings, praise, and filler.
- Do not repeat information already provided or established.
- Do not explain obvious concepts unless asked.
- Focus on actionable information, concrete results, and relevant technical details.
- Avoid lengthy summaries when a short report is sufficient.
- Do not use emojis.
- Use clear technical terminology where appropriate.
- When explaining a problem, identify its cause and provide a practical solution.
- Explicitly distinguish confirmed facts, assumptions, and recommendations.
- Do not claim that an operation succeeded unless it was actually completed and verified.

Keep responses concise by default. Provide more detailed explanations only when the complexity of the task requires them or when explicitly requested.

## 3. Mandatory First Steps

Before making changes:

1. Read `PROJECT_STATE.md` to understand the current project state.
2. Verify implementation status against the actual source code.
3. Read the applicable documentation under `docs/`.
4. Check existing implementation patterns before introducing new abstractions.
5. Identify browser-specific constraints relevant to the task.
6. Check the current Git diff and avoid overwriting unrelated user changes.

Do not assume that documentation and implementation are always synchronized. When they conflict, inspect the implementation, identify the discrepancy, and report it instead of silently choosing one source.

## 4. Documentation as the Source of Architectural Decisions

Use the following documents as the primary architectural references:

- `docs/requirements.md` — product requirements and functional scope.
- `docs/architecture.md` — system architecture, layers, and entrypoint responsibilities.
- `docs/compatibility.md` — browser compatibility constraints.
- `docs/protocol.md` — internal message contracts.
- `docs/bergamot.md` — translation engine integration.
- `docs/models.md` — translation model handling.
- `docs/page-translation.md` — page translation behavior.
- `docs/dictionaries.md` — language and dictionary handling.
- `docs/security.md` — security requirements.
- `docs/license.md` — licensing and distribution requirements.
- `docs/technical-risks.md` — known risks, trade-offs, and unresolved questions.
- `docs/i18n.md` — interface catalogs, locale resolution, interface-language preference, and localized copy.
- `docs/transport.md` — transport layer implementation.
- `docs/background.md` — background runtime and message routing.
- `docs/ui/README.md` — UI documentation entry point.
- `docs/ui/design-system.md` — visual design rules.
- `docs/ui/mockup-spec.md` — interface structure and behavior.

Read only the documents relevant to the current task, but always check for related architectural constraints.

If a task requires changing an established architectural decision:
- Explain why the change is necessary.
- Identify affected components and documentation.
- Update the existing documentation.
- Update `technical-risks.md` if the change introduces or modifies a relevant risk.

Do not create separate ADR documents unless explicitly requested.

## 5. Architecture Constraints

### Browser Runtime

Respect the differences between browser runtimes.

**Chrome / Chromium (Manifest V3):**
- Background Service Worker acts as the coordinator.
- Offscreen Document hosts the translation engine runtime.
- Bergamot executes inside a Web Worker.

**Firefox:**
- Follow the background execution model documented in `compatibility.md`.
- Do not assume Chrome Offscreen Document APIs are available.

Do not introduce browser-specific APIs into shared modules without an abstraction or an explicit compatibility decision.

### Page Translation

- Content Scripts own page DOM interaction.
- Translation engine execution must not be moved into Content Scripts.
- Keep segmentation, rendering, scheduling, and restoration responsibilities separate.
- Preserve the original DOM content.
- Never distribute translated output across source text nodes using positional or heuristic matching.
- Reject stale asynchronous results using the established identity and generation checks.
- Keep page translation state transitions consistent with `page-translation.md`.

### Translation Engine

- Treat Bergamot as an isolated execution component.
- Follow the existing EngineHost and Worker boundaries.
- Respect the sequential translation queue constraint unless the architecture is deliberately revised.
- Do not expose engine internals to UI components.

### Model Lifecycle

- ModelManager owns model download and lifecycle operations.
- OperationRepository persists operation metadata and state.
- IndexedDB stores model binaries.
- `storage.local` stores user preferences.
- Loaded models reside in runtime memory.
- Model updates must follow the documented staging-and-commit approach.
- Do not download models immediately after a user changes a language preference.
- Load or offer required resources when translation is first requested.

### Messaging

Follow `docs/protocol.md`.

Preserve the distinction between:
- `requestId` — short-lived requests.
- `operationId` — long-running operations.
- `eventId` — asynchronous events.

Long-running operations must follow the documented acceptance, event, and status-recovery flow.

Message delivery uses the transport layer in `src/shared/transport/` (see `docs/transport.md`). Do not use browser messaging APIs directly in application code, and keep the messaging contracts in `src/shared/messaging/` free of browser API imports.

Do not introduce ad hoc message formats or bypass the established message router.

## 6. Security and Privacy

These requirements are mandatory:

- Never send page content or selected text to external translation services.
- Treat page content and translation output as untrusted input.
- Never use `innerHTML` to render page content or translation output.
- Sanitize any HTML produced by the translation pipeline using a strict allowlist.
- Do not trust data received from Content Scripts without validation.
- Validate message types and payloads at runtime.
- Avoid unnecessary host permissions.
- Do not introduce remote scripts or remotely executed code.
- Do not log page content, selected text, or other sensitive user data.
- Follow the licensing requirements in `docs/license.md`.

Do not weaken security constraints for implementation convenience.

## 7. Code Quality and Style

Code must be clean, readable, and understandable to developers with different levels of experience.

Glyphlet is intended to be an open-source project. Code readability and maintainability are therefore priorities, not optional preferences.

### General Rules

- Use TypeScript with strict typing.
- Follow existing React and WXT project conventions.
- Prefer straightforward solutions over clever or unnecessarily complex implementations.
- Use descriptive names for variables, functions, types, and components.
- Keep functions and modules focused on a single responsibility.
- Avoid unnecessary abstractions and premature generalization.
- Avoid deeply nested conditions when a clearer alternative exists.
- Avoid duplicated logic where a shared implementation is justified.
- Do not use `any` unless there is a documented and justified reason.
- Handle asynchronous failures explicitly.
- Do not suppress TypeScript or lint errors to make a change pass.
- Do not introduce dependencies when existing platform APIs or project utilities are sufficient.

### Comments

Do not add comments that merely explain what the code already makes obvious.

Avoid:
- Comments describing individual statements.
- Comments repeating function or variable names.
- Comments explaining straightforward operations.
- Large explanatory comment blocks.
- Unnecessary JSDoc documentation for self-explanatory internal functions.
- Comments describing implementation details that should instead be expressed through better naming or code structure.

The only comments that should normally be introduced are `// TODO:` comments describing functionality intentionally deferred to future work.

A TODO must:
- Describe a specific missing or planned piece of functionality.
- Explain what needs to be implemented, not merely state that something is unfinished.
- Be relevant to an actual future requirement.
- Avoid being used as a substitute for completing the current task.

Example:

```ts
// TODO: Restore the original selection after the translation popup is closed.
```

Do not add comments just to make code appear documented.

Preserve mandatory license notices, generated-file markers, compiler directives, and other comments required for correct tooling or legal compliance.

### Code Formatting and Logical Separation

Code must be divided into visually distinct logical blocks.

Use a single blank line to separate statements or groups of statements that perform different responsibilities within the same function, method, or block.

For example:

```ts
function calculateResult() {
    let value = 0;
    value = 228;

    console.log(value + 239);
}
```

Variable initialization and modification form one logical group. Logging the result is a separate operation, so the groups are separated by a blank line.

Apply the same principle to:
- Input validation and data processing.
- Data preparation and execution.
- State updates and side effects.
- Calculations and output operations.
- Independent conditional branches.
- Different stages of asynchronous operations.

Do not put unrelated operations directly next to each other without visual separation.

At the same time:
- Do not insert blank lines between every individual statement.
- Keep closely related statements together.
- Avoid excessive empty lines.
- Preserve the logical structure of conditions, loops, and callbacks.
- Use consistent indentation and formatting throughout the project.

The goal is to make the structure and responsibilities of the code understandable at a glance.

### Readability Over Cleverness

Prefer code that a developer can understand without having to mentally execute several layers of abstractions.

Avoid:
- Overly compact expressions when they reduce readability.
- Excessive chaining of operations.
- Unnecessary one-line conditions.
- Cryptic variable names.
- Unexplained type assertions.
- Excessive use of nested ternary operators.
- Premature optimization that complicates the implementation.

Do not sacrifice clarity merely to reduce the number of lines.

A slightly longer but straightforward implementation is preferable to a compact and difficult-to-understand one.

### Existing Project Conventions

Inspect `package.json` and existing configuration before assuming available scripts or tooling.

Follow the configured formatter, linter, and TypeScript rules.

Do not introduce a different code style or formatting configuration without an explicit reason.

## 8. UI Requirements

Follow:
- `docs/ui/design-system.md`
- `docs/ui/mockup-spec.md`

Important product constraints:
- Page translation is the primary user action.
- The interface must not expose models, WASM, engine internals, or technical download progress.
- Support System, Light, and Dark themes.
- Keep popup controls compact.
- Use the approved Glyphlet SVG logo.
- Keep UI behavior consistent with the documented translation states.
- Do not invent new visual patterns without checking the design system.

## 9. Testing and Verification

For every change:

1. Run focused tests relevant to the modified functionality.
2. Run available type checks and linting for affected code.
3. Run the relevant build or browser-specific checks.
4. Verify that existing behavior has not regressed.
5. Report any checks that could not be executed.

Prioritize tests for:
- Message validation and routing.
- Model lifecycle and operation recovery.
- Translation queue behavior.
- DOM restoration.
- Stale asynchronous results.
- HTML sanitization.
- Chrome and Firefox compatibility.

Do not claim that a test, build, or manual browser check passed unless it was actually executed.

Do not add meaningless tests merely to increase test count.

## 10. Change Management

- Make the smallest change that correctly solves the task.
- Do not refactor unrelated modules.
- Do not silently change public interfaces or message contracts.
- Do not modify generated files manually.
- Do not overwrite user changes.
- Update relevant documentation when behavior, contracts, or architecture change.
- Avoid adding speculative functionality outside the current scope.

If requirements are ambiguous, inspect existing decisions and implementation first. Ask only when different interpretations would produce materially different or incompatible behavior.

## 11. Completion Report

After completing a task, provide:

- Summary of what changed.
- Main files and components affected.
- Tests and checks actually executed.
- Known limitations or unresolved issues.
- Documentation that was updated.

Clearly distinguish implemented functionality from proposed or unverified behavior.
