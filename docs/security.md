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
| Malicious translation output | HTML or script-like content returned by a future translation backend | Text-only rendering; DOMPurify if HTML support is introduced |
| Malicious dictionary import | Invalid JSON, oversized files, pathological terms, duplicate entries | Strict schema validation, limits, atomic import |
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
- Popup and options pages manage user settings and dictionaries.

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

The sender's tab and frame identifiers must be obtained from browser-provided message metadata, not trusted from fields supplied by a Content Script.

Message handlers must use explicit allowlists. A Content Script must not be able to invoke arbitrary Background operations, access model storage directly, or request unrestricted network operations.

Responses and events sent to a Content Script must contain only data required for that page operation. Do not send extension settings, dictionary contents unrelated to the request, internal paths, or other sensitive state.

Runtime validation is required even where TypeScript interfaces exist. TypeScript types are erased at runtime and do not validate data received through browser messaging APIs.

### 3.3 Data ownership

The page owns its original DOM. Glyphlet may add extension-owned translation nodes and, in the restricted replacement mode, update an eligible standalone Text node.

Restoration must follow the ownership and equality checks defined in `page-translation.md`. Glyphlet must not replace page subtrees with saved `innerHTML` snapshots or overwrite page changes that occurred after translation.

Extension-owned DOM markers are implementation metadata, not proof that a node is trustworthy. The extension must not use page-visible attributes as the sole authorization mechanism for privileged operations.

## 4. DOM rendering and sanitizer decision

### 4.1 MVP: no HTML rendering

Bergamot translation output is plain text. Glyphlet must insert it using `document.createTextNode()`, `textContent`, or framework text interpolation.

The MVP must not:
- Assign translation output to `innerHTML` or `outerHTML`.
- Use `insertAdjacentHTML()` with translation or page content.
- Parse translation output as HTML.
- Generate executable scripts, event handlers, or styles from page text.
- Treat translated markup-like strings as formatting instructions.

A string containing `<script>`, an event handler, or an HTML element name remains ordinary text.

Because the MVP does not render untrusted HTML, it does not need an HTML sanitizer in the translation path. Escaping or sanitizing plain text as if it were HTML adds complexity without replacing the correct text-rendering API.

### 4.2 Selected sanitizer for a future HTML mode: DOMPurify

If a future feature requires rendering translated rich text, DOMPurify is the selected HTML sanitizer.

The choice is based on its focused purpose, browser support, configurable allowlists, DOM-based sanitization, and support for returning a `DocumentFragment`. It is an HTML sanitizer, not a sandbox for arbitrary JavaScript.

The future HTML renderer must use an explicit restrictive allowlist. The initial allowed tags are:

`p`, `br`, `strong`, `b`, `em`, `i`, `ul`, `ol`, `li`, `code`, `span`

No attributes are allowed by default. Links, images, forms, media, embedded content, custom elements, inline styles, SVG, and MathML are excluded.

The intended configuration is equivalent to:

```ts
const fragment = DOMPurify.sanitize(untrustedHtml, {
  ALLOWED_TAGS: [
    "p", "br", "strong", "b", "em", "i",
    "ul", "ol", "li", "code", "span"
  ],
  ALLOWED_ATTR: [],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  SANITIZE_NAMED_PROPS: true,
  RETURN_DOM_FRAGMENT: true
});
```

The sanitized `DocumentFragment` must be appended directly to the extension-owned translation container. It must not be serialized and reparsed through `innerHTML`, or modified afterward in a way that can reintroduce untrusted markup.

The allowlist must be reviewed whenever a new rendering feature requires additional elements or attributes. Adding an attribute or URL-bearing element requires a separate security review.

DOMPurify must be kept up to date. A sanitizer does not make arbitrary post-processing safe, and it must not be used as a substitute for avoiding dangerous DOM APIs.

DOMPurify is not required as an MVP dependency. It should be added only in the same change that introduces a genuine HTML-rendering requirement.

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

Permissions should be requested only when required by an enabled feature. Broad host permissions must not be used merely for convenience if optional host permissions or a user-initiated permission flow can provide the required access.

Network access in the MVP is limited to retrieving model files and trusted model metadata from explicitly approved HTTPS origins.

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

DOMPurify, if introduced, must be pinned through the project's lockfile and updated as part of dependency maintenance. Sanitizer security depends on keeping the library and its browser environment current.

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
- Sanitizer allowlist behavior before any future HTML mode is enabled.

Security checks must be run against both Chrome and Firefox builds. A passing unit test suite does not replace validation of the generated manifests and runtime behavior in each target browser.

## 13. MVP security decisions

| Area | Decision |
|---|---|
| Translation rendering | Plain text only |
| `innerHTML` for untrusted data | Prohibited |
| HTML sanitizer in MVP | Not required |
| Future HTML sanitizer | DOMPurify, strict allowlist |
| Content Script trust | Less trusted than Background |
| Message validation | Required at every boundary |
| Network model sources | Explicit HTTPS allowlist |
| Model verification | Size and SHA-256 before installation |
| Catalog trust | Bundled, versioned catalog |
| Dictionary import | Strict schema validation and atomic commit |
| Dynamic code execution | Prohibited |
| External transmission of page text | Not part of MVP |

## 14. References

- Chrome Extensions — Message passing: https://developer.chrome.com/docs/extensions/develop/concepts/messaging
- Chrome Extensions — Content Security Policy: https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy
- DOMPurify — Project documentation: https://github.com/cure53/DOMPurify
- DOMPurify — Security goals and threat model: https://github.com/cure53/DOMPurify/wiki/Security-Goals-%26-Threat-Model
- MDN — `Element.innerHTML`: https://developer.mozilla.org/en-US/docs/Web/API/Element/innerHTML
- OWASP — Cross Site Scripting Prevention Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html
