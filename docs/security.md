# Security Architecture

## 1. Purpose and security principles

This document defines the security boundaries, threat model, and defensive controls for Glyphlet.

Glyphlet processes webpage content, communicates across extension contexts, loads WebAssembly and translation models, and accepts user-supplied dictionaries. These inputs must not be treated as trusted merely because they are processed locally.

The architecture follows these principles:

- Treat webpage content, translation output, extension messages, imported files, and remote resources as untrusted input.
- Keep privileged operations in extension-controlled contexts.
- Validate data at every boundary, including messages between extension contexts.
- Prefer text rendering and structured data over HTML parsing.
- Request only the browser permissions needed for the enabled functionality.
- Verify downloaded model files before installation or use.
- Fail closed for security-sensitive operations, while allowing ordinary translation to continue when an optional dictionary feature fails.

The extension is designed for local processing. Page text, translation results, and user dictionaries must not be sent to external services as part of the MVP.

## 2. Threat model

The main threats are:

| Threat source | Examples | Primary controls |
|---|---|---|
| Malicious webpage | Crafted DOM, deceptive elements, hostile attributes, DOM mutation | Safe DOM traversal, text-only rendering, isolated content script |
| Compromised or malformed message | Forged message type, oversized payload, spoofed identifiers | Runtime schema validation, sender checks, message allowlists |
| Malicious translation output | HTML or script-like content in structured translation output | Strict input serialization, DOMPurify allowlist, marker validation, DOM-API rendering |
| Malicious dictionary import (future feature) | Invalid JSON, oversized files, pathological terms, duplicate entries | Require strict schema validation, limits, and atomic import before exposing an import entry point |
| Compromised model source or mirror | Modified model file, incorrect metadata, malicious redirect | HTTPS, source allowlist, SHA-256 verification |
| Malicious or compromised dependency | Supply-chain compromise, vulnerable sanitizer or parser | Dependency review, lockfile, updates, minimal dependency set |
| Extension privilege misuse | Unnecessary access to page data or browser APIs | Least privilege, context separation, narrow message permissions |

The browser's extension isolation mechanisms reduce some risks but do not make the webpage DOM trustworthy. Content scripts must assume that page-controlled elements and data can be adversarial.

## 3. Security boundaries

### 3.1 Extension contexts

Sensitive operations must remain in extension-controlled contexts:

- Background coordinates extension operations and validates messages.
- EngineHost and the Bergamot Worker process translation and model data.
- Content Script reads and modifies the webpage DOM but must not expose privileged extension APIs to the page.
- The extension-origin popup and its menu sections manage user settings and dictionaries.

Content Scripts must not expose extension secrets, privileged objects, or callable extension APIs through page-visible variables, DOM attributes, injected scripts, or custom events.

The isolated world is not a security boundary around the DOM. The page can modify DOM nodes at any time, including between traversal, translation, and rendering steps.

The extension must not move sensitive logic into the page's main JavaScript world.

### 3.2 Message boundaries

All extension messages must be treated as untrusted until validated.

Every incoming message must be checked for:
- Valid protocol version and message type.
- Required payload fields and correct data types.
- Maximum payload size and field length.
- Valid identifier formats.
- Permitted operation for the sending context.
- Valid sender metadata.

The popup text-translation contract (`translation.text.start`, `protocol.md` §6.7) enforces its field limit at the runtime-validation boundary: `text` is rejected above 5000 UTF-16 code units, matching the textarea `maxLength`; payloads are never logged.

The sender's tab and frame identifiers must be obtained from browser-provided message metadata, not trusted from fields supplied by a Content Script.

Message handlers must use explicit allowlists. A Content Script must not be able to invoke arbitrary Background operations, access model storage directly, or request unrestricted network operations.

Responses and events sent to a Content Script must contain only data required for that page operation. Do not send extension settings, dictionary contents unrelated to the request, internal paths, or other sensitive state.

Runtime validation is required even where TypeScript interfaces exist. TypeScript types are erased at runtime and do not validate data received through browser messaging APIs.

### 3.3 Data ownership

The page owns its original DOM. Glyphlet may replace the child structure of an eligible text block, but only through the documented renderer transaction. Original inline elements are reused where their reference mapping is unambiguous; page-owned elements are never cloned or replaced wholesale.

Restoration must follow the ownership and equality checks defined in `page-translation.md`. Glyphlet must not replace page subtrees with saved `innerHTML` snapshots or overwrite page changes that occurred after translation.

Extension-owned DOM markers are implementation metadata, not proof that a node is trustworthy. The extension must not use page-visible attributes as the sole authorization mechanism for privileged operations.

## 4. DOM rendering and sanitizer decision


### 4.1 Translation Output Formats

Glyphlet uses two internal input formats, neither of which is user-selectable:

- Plain text for selected-text translation and simple page segments. The result is inserted as a Text node.
- Constrained inline HTML for structured page segments. The worker enables Bergamot HTML processing, and the returned markup is treated as untrusted until it has been sanitized and structurally validated.

Enabling Bergamot's HTML option does not make its output trusted. It only asks the engine to reconstruct the inline tags carried by the input. Page-provided attributes and arbitrary HTML are not part of that input.

The renderer must not:

- assign translation output to `innerHTML` or `outerHTML`;
- use `insertAdjacentHTML()` with translation or page content;
- insert a parsed fragment before sanitization and validation;
- allow scripts, event handlers, dangerous URLs, inline styles, custom elements, or unapproved tags;
- accept arbitrary reference markers from page-controlled DOM.

The structured path must sanitize the returned HTML into an inert `DocumentFragment`, validate its element-reference markers against the Content Script's private registry, and build the final structure through DOM APIs. Plain-text output remains ordinary text and must never be reinterpreted as markup.

### 4.2 Sanitizer for Structured Page Translation: DOMPurify

DOMPurify is the selected sanitizer for Bergamot's structured HTML output. It is not a sandbox for arbitrary JavaScript and does not replace the need for a constrained serializer or post-sanitization structural validation.

The tag allowlist is limited to inline elements that the page-translation serializer explicitly supports, and is derived from `INLINE_ALLOWLIST` in `src/content/page-translation/element-policy.ts` rather than maintained separately:

`abbr`, `a`, `b`, `cite`, `del`, `em`, `i`, `ins`, `mark`, `q`, `small`, `span`, `strong`, `sub`, `sup`, `time`, and `u`.

`cite` is allowed because it is a pure phrasing element with no attribute-driven behavior: it carries no URL, no embedding, and no semantics that the renderer has to reinterpret. Wikipedia reference lists wrap their citations in it, so excluding it made those runs untranslatable while adding it costs nothing beyond one inert tag name. A `test` in `element-policy.test.ts` pins the list to this section.

The only permitted attribute is the generated `data-glyphlet-ref` marker. Its value must resolve to an element reference created by the current Content Script segment. No `href`, `target`, `rel`, event handler, class, style, ARIA, or arbitrary data attributes are accepted from the translator. Links regain their real attributes only by reusing the original source anchor node after validation.

The sanitizer must keep general data and ARIA attributes disabled. A narrowly scoped `uponSanitizeAttribute` hook may retain `data-glyphlet-ref` only when the current tag is in the inline allowlist and the marker value exists in the current segment's private reference registry. It must not retain arbitrary values or attributes. The hook and returned `DocumentFragment` behavior are covered by tests against the pinned DOMPurify version.

The sanitizer policy is conceptually equivalent to:

```ts
const purifier = createDOMPurify(window);

purifier.addHook("uponSanitizeAttribute", (node, data) => {
  const tagName = node.nodeName.toLowerCase();

  if (
    data.attrName === "data-glyphlet-ref" &&
    ALLOWED_INLINE_TAGS.has(tagName) &&
    referenceRegistry.has(data.attrValue)
  ) {
    data.forceKeepAttr = true;
  }
});

const fragment = purifier.sanitize(untrustedHtml, {
  ALLOWED_TAGS: [...ALLOWED_INLINE_TAGS],
  ALLOWED_ATTR: [],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  RETURN_DOM_FRAGMENT: true
});
```

The configuration is covered by sanitizer tests against the pinned DOMPurify dependency (currently 3.5.1 in `package.json`): the marker survives the empty attribute allowlist only through the `forceKeepAttr` hook, source-controlled attributes and script content are stripped, and the returned `DocumentFragment` is parsed into an inert internal document that the renderer only reads from (it rebuilds page-owned nodes instead of inserting sanitized ones). After sanitization, Renderer must reject the segment if a required marker was removed, duplicated, or changed. A sanitized fragment is not sufficient by itself: tag names, marker ownership, one-to-one source-element mapping, and compatibility of the marked elements' relative nesting must also be checked.

The sanitized `DocumentFragment` is consumed directly through DOM APIs. It must not be serialized and reparsed through `innerHTML`, or modified afterward in a way that can reintroduce untrusted markup.

DOMPurify must be kept up to date. A sanitizer does not make arbitrary post-processing safe, and it must not be used as a substitute for avoiding dangerous DOM APIs.

## 5. Content Security Policy and executable code

Extension pages must follow the browser's Manifest V3 Content Security Policy requirements.

The extension must:
- Load executable JavaScript only from packaged extension resources.
- Avoid remotely hosted executable code and runtime code downloads.
- Avoid `eval()`, `new Function()`, string-based timers, and equivalent dynamic code execution.
- Avoid inline scripts and inline event handlers.
- Avoid weakening the extension CSP with `'unsafe-eval'` or `'unsafe-inline'`.
- Use only the WebAssembly CSP allowance required by the selected browser and build.

For Chrome MV3, WebAssembly compilation may require `'wasm-unsafe-eval'` in the extension pages policy. This allowance must not be confused with `'unsafe-eval'`: it enables WebAssembly compilation, not general JavaScript string evaluation.

The exact CSP and worker loading behavior must be verified in the generated Chrome and Firefox manifests. Browser-specific requirements must not be assumed to be identical.

## 6. Permissions and network access

Glyphlet must follow least privilege.

Permissions should be requested only when required by an enabled feature. Broad host permissions must not be used merely for convenience; the documented page-translation requirement below is the only exception.

Automatic page translation needs to observe navigations without a user gesture and therefore declares required `http://*/*` + `https://*/*` host permissions (product decision, 2026-11-16). Chrome grants them at install; Firefox treats MV3 host permissions as ad hoc and the user grants or revokes them through the browser's extension UI. The manifest does not declare `<all_urls>`. The nonvisual document coordinator is injected into HTTP/HTTPS top frames, and active translation additionally injects accessible iframe documents under existing host access, only while both patterns are granted. Controls remain in the extension-origin popup. Revocation initiates best-effort teardown/restoration and disables further injection; unresolved restoration conflicts can retain the current runtime so Restore can be retried. Page content and translation output remain on-device.

Network access in the MVP is limited to retrieving model files and trusted model metadata from explicitly approved HTTPS origins, plus displaying the current tab’s favicon in the popup. The favicon URL comes from `tabs.get().favIconUrl`, is limited to HTTP/HTTPS or inline image data, and is rendered only as an image with `referrerPolicy="no-referrer"`. Loading a remote favicon may request its URL from the site or its icon host; no page text or translation output is included, and no third-party favicon lookup service is used. Missing, inaccessible or invalid icons fall back to a packaged UI globe.

The download layer must:
- Accept URLs only from the trusted model catalog.
- Reject unsupported schemes and unexpected hosts.
- Validate redirect destinations rather than blindly following arbitrary redirects.
- Apply size limits from trusted metadata.
- Verify the downloaded file before committing it to permanent storage.
- Never execute downloaded files as JavaScript.

A URL supplied by a webpage, dictionary entry, or Content Script must not be accepted as an unrestricted download instruction.

## 7. Model integrity and installation

Model files are executable input to the WebAssembly runtime in the sense that they influence native model processing, even though they are not JavaScript. They must therefore be treated as untrusted until verified.

The bundled, versioned model catalog is the trust anchor for the MVP. It contains the expected model identity, revision, source URLs, file size, and SHA-256 digest.

Installation must follow this order:

1. Resolve the requested model against the trusted catalog.
2. Download from the primary approved source.
3. Use the configured mirror only when the primary source fails or is unavailable.
4. Check the actual file size against trusted metadata.
5. Compute SHA-256 and compare it with the expected digest.
6. Commit the verified file atomically to permanent model storage.
7. Mark the model as installed only after a successful commit.

A failed size or hash check must prevent installation. The file must be discarded or quarantined and must not be loaded into Bergamot.

A mirror is not trusted merely because it is operated by a different host. The expected digest must come from the trusted catalog, not from the downloaded file or an unverified mirror response.

If the model catalog becomes remotely updateable, its authenticity and integrity require a separate design, such as signed catalog metadata with a pinned public key. HTTPS alone is not a substitute for authenticating an independently updated catalog.

## 8. Dictionary and import security

Dictionary files are data, never executable code.

Import processing must:
- Parse JSON using `JSON.parse()`, never `eval()`.
- Validate the complete object against the supported schema version.
- Reject unknown or invalid structural fields where they could alter behavior.
- Enforce file-size, entry-count, and term-length limits.
- Reject invalid language identifiers and unsupported matching options.
- Detect duplicate entries and report conflicts.
- Commit the import atomically.

Imported terms must never be interpreted as HTML, JavaScript, CSS, regular expressions, or URLs.

CSV and TSV exports require special care when opened in spreadsheet software. Values beginning with spreadsheet formula characters must be neutralized in spreadsheet-oriented exports. JSON remains the canonical lossless round-trip format.

Dictionary import and export must not trigger network requests or model downloads.

## 9. Storage and privacy

User dictionaries, settings, and downloaded models are stored locally using the storage architecture defined in `models.md`.

The MVP must not synchronize dictionary contents or page text with external services. The extension must not collect translated page content for analytics or diagnostics.

Logs must not contain full page text, full translation output, or dictionary contents by default. Error reporting should use operation identifiers, error codes, and non-sensitive metadata.

The extension must not claim protection against malware already running in the browser, a compromised operating system, or a compromised browser profile. Local processing prevents routine transmission to a translation service; it does not guarantee protection from every local threat.

## 10. Dependency and supply-chain security

Dependencies must be limited to those required by the extension.

The project must:
- Commit the package-manager lockfile.
- Review dependencies before adding them.
- Prefer maintained packages with a clear security history.
- Update security-sensitive dependencies promptly.
- Avoid runtime dependency downloads.
- Review license and transitive dependency changes.

DOMPurify is a pinned production dependency and must be updated as part of dependency maintenance. Sanitizer security depends on keeping the library and its browser environment current.

## 10.1. Page-injected element picker and stored selectors

The element picker (`page-translation.md` §3.4) is the only Glyphlet UI mounted inside a page. Its security rules:

- The picker is extension-owned, temporary UI in an open Shadow DOM host. It carries `data-glyphlet-ignore` and is registered in `src/content/owned-ui.ts`, so discovery excludes it even when page script strips the attribute. Closed Shadow DOM is not treated as a security boundary; the picker reads only what the content script can already read.
- While the picker is open it captures pointer and click events and calls `preventDefault()` and `stopPropagation()`, so the site's own handlers do not run. It never dispatches synthetic input into the page.
- Stored selectors are strings, never DOM references. Only attribute values already visible to the content script (identity attributes, `aria-label`, `role`) can appear in a generated selector, and the generator escapes them. At most 100 rules per origin and 400 characters per selector.
- `elementRule.*` writes are extension-internal only: a content script cannot create, edit or delete the rules that decide which of its own elements are translated. A picker capture is stored under the sender's own origin, checked against the registered document session, so a page cannot write rules for another site.
- A selector the current document cannot parse matches nothing; it is never executed as code. Stored rules are re-validated with `querySelector` before use.

## 11. Error handling and failure policy

Security-sensitive operations must fail closed.

Examples:
- Invalid messages are rejected before any operation is executed.
- Untrusted model files are not installed.
- Invalid dictionaries are excluded from the active set.
- Untrusted HTML is never inserted when sanitization fails.
- Unsupported URL schemes and unapproved hosts are rejected.

Optional dictionary failures must not prevent ordinary translation. A model-integrity failure must prevent use of that model. A rendering failure must not cause Glyphlet to overwrite the original page content.

Errors exposed to the webpage or Content Script must not reveal internal file paths, secrets, or unnecessary extension state.

## 12. Security test requirements

The security test suite must cover:

- HTML-like translation strings rendered as plain text.
- XSS payloads in page text, dictionary terms, and translation results.
- Malformed and forged extension messages.
- Messages from unexpected contexts and frames.
- Invalid sender metadata and spoofed tab/frame IDs.
- Oversized message and import payloads.
- Malformed JSON and CSV/TSV input.
- Spreadsheet formula injection in exported dictionaries.
- Unapproved model URLs, schemes, hosts, and redirects.
- Model size and SHA-256 mismatches.
- Failed or interrupted model installation.
- Attempts to modify or delete built-in dictionaries.
- DOM mutation during translation and restoration.
- Sanitizer allowlist and reference-marker behavior before structured page rendering is enabled.

Security checks must be run against both Chrome and Firefox builds. A passing unit test suite does not replace validation of the generated manifests and runtime behavior in each target browser.

## 13. MVP security decisions

| Area | Decision |
|---|---|
| Translation rendering | Plain text and validated structured inline rendering (single Translated mode) |
| `innerHTML` for untrusted data | Prohibited |
| HTML sanitizer | Pinned DOMPurify dependency, strict allowlist, post-sanitization structural validation |
| Content Script trust | Less trusted than Background |
| Message validation | Required at every boundary |
| Network model sources | Explicit HTTPS allowlist |
| Model verification | Size and SHA-256 before installation |
| Catalog trust | Bundled, versioned catalog |
| Dictionary import | Not implemented; future imports require strict schema validation and atomic commit |
| MAIN-world history hook | One documented hook (`spa-hook.ts`): wraps `pushState`/`replaceState`, dispatches a contentless DOM event; no data or control crosses MAIN→ISOLATED, page spoofing degrades UX only |
| Page-control trust boundary | Translation controls and site preferences live in the extension-origin popup, not in page DOM or a shadow root. The page cannot dispatch DOM events into this surface. The content runtime remains less trusted and all messages still require schema, sender, tab, and document-session checks. |
| Page-control privileged effects | Popup `translation.page.control` and `controlState` accept internal extension senders only. Content-side `translation.page.*` operations remain restricted to the sender's own tab and registered document session; moving the UI does not make content-script messages trusted. |
| `translation.*` sender policy | Segment `start`/`cancel` content scripts only; `restore` internal contexts only. Page-level `translation.page.*` accepts internal pages and content scripts; content senders act on their own top-frame tab and must present the registered document session. |
| Document sessions | Content runtime registers a per-document `sessionId`; the background rejects stale sessions and the content runtime re-validates every forwarded page request. The registry lives in `storage.session`, is keyed by tab/frame, and preserves trusted `sender.documentId` when available; random runtime sessions and command generations additionally guard document replacement and stale results. |
| Dynamic code execution | Prohibited |
| External transmission of page text | Not part of MVP |

## 14. References

- Chrome Extensions — Message passing: https://developer.chrome.com/docs/extensions/develop/concepts/messaging
- Chrome Extensions — Content Security Policy: https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy
- DOMPurify — Project documentation: https://github.com/cure53/DOMPurify
- DOMPurify — Security goals and threat model: https://github.com/cure53/DOMPurify/wiki/Security-Goals-%26-Threat-Model
- MDN — `Element.innerHTML`: https://developer.mozilla.org/en-US/docs/Web/API/Element/innerHTML
- OWASP — Cross Site Scripting Prevention Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html

### Iframe command authorization

All frame identities originate in browser sender metadata or `webNavigation`, never a caller-provided tab/frame/document id. `translation.page.hello` verifies the extension id and confirms the session against the currently addressed runtime. Child frames may register themselves and send `translation.page.frames.sync` only for a matching registered session. They cannot start/cancel/restore a tab or read its aggregate state; those page operations require frame 0 or an internal extension page.

Segment admission checks the sender's extension/tab/frame/document, runtime session and active tab generation. Cancellation ownership includes the browser document id where present and the runtime session, so reuse of a frame id does not grant cancellation of its old document's request. A queued entry revalidates authorization before entering TranslationService. Main/child navigation removes old participants; already running engine work is cancelled where possible, and the local epoch rejects late DOM writes.

Permission revocation disables joining and initiates best-effort stop/restore/teardown across known documents. No page text or translation output is stored in coordinator recovery metadata, logged, sent through page `postMessage`, or transmitted to a translation service. Existing sanitization and original-DOM preservation apply independently in every frame.
