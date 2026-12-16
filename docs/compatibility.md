# Browser Compatibility

## 1. Purpose

This document defines the browser compatibility requirements and platform constraints for Glyphlet.

Glyphlet is primarily designed for desktop browsers supporting the WebExtensions platform and Manifest V3. Its translation runtime depends on Web Workers, WebAssembly, WebAssembly SIMD, and browser storage APIs.

The extension targets two browsers:

- Google Chrome.
- Mozilla Firefox.

Browser-specific implementation details must be isolated from the core translation logic.

This document distinguishes between:

- **Platform requirements** — browser capabilities required by the architecture.
- **Implementation constraints** — differences that require browser-specific handling.
- **Release requirements** — compatibility conditions that must be verified before publishing.

## 2. Browser Support Strategy

### 2.1. Target Browsers

| Browser | Target manifest | Background execution | Engine execution |
|---|---|---|---|
| Chrome | Manifest V3 | Extension Service Worker | Offscreen Document + Web Worker |
| Firefox | Manifest V3 | Background scripts / Event Page | Background context + Web Worker |

The architecture must not assume that Manifest V3 provides an identical background execution model in every browser.

Chrome uses extension service workers. Firefox does not support `background.service_worker` and uses `background.scripts` to run its background context as an Event Page.

Both implementations must expose the same application-level interfaces to the rest of the extension.

### 2.2. WXT Build Configuration

WXT supports building for different browsers and manifest versions.

By default, WXT targets Manifest V2 when building for Firefox and Manifest V3 when building for Chrome and other Chromium-based browsers.

The current project scripts:

```json
{
  "build:firefox": "wxt build -b firefox",
  "zip:firefox": "wxt zip -b firefox"
}
```

therefore produce Firefox Manifest V2 builds by default.

The intended target is Manifest V3 for both browsers. Firefox builds must explicitly specify the manifest version:

```json
{
  "build": "wxt build",
  "build:firefox": "wxt build -b firefox --mv3",
  "zip": "wxt zip",
  "zip:firefox": "wxt zip -b firefox --mv3"
}
```

The generated manifests must be inspected after every build configuration change. The intended manifest version and background entrypoint must be verified in the actual output rather than inferred from the command.

WXT generates the manifest from its configuration, entrypoints and build settings. The generated file is available in the corresponding `.output` directory.

## 3. Minimum Browser Requirements

### 3.1. Chrome

**Minimum version: Chrome 127.**

Chrome 109 introduced the Offscreen API, which Glyphlet uses to host the translation engine outside the extension service worker.

The implementation must account for the availability of `runtime.getContexts()`:

- Chrome 116 and later: use `runtime.getContexts()` to detect an existing Offscreen Document.
- Chrome 109–115 (historical support): use `clients.matchAll()` as a fallback.

The fallback follows the approach documented in the official Chrome Offscreen API documentation.

The fallback is used only for detecting an existing Offscreen Document. It does not replace the Offscreen API itself or eliminate the need to synchronize document creation.

Concurrent attempts to create an Offscreen Document must be handled through a shared creation promise or an equivalent synchronization mechanism.

The release manifest must declare the selected minimum version using `minimum_chrome_version`:

```json
{
  "minimum_chrome_version": "127"
}
```

### 3.2. Firefox

**Minimum version: Firefox 149.**

The minimum versions also support automatic action-popup opening without a user gesture: Chrome 127 and Firefox Desktop 149. Background calls the action API only for the focused window; an API rejection is handled silently and manual controls remain available. Firefox Android automatic-popup behavior is outside this desktop compatibility target.

WebAssembly SIMD is supported in earlier Firefox versions, starting with Firefox 89. However, SIMD support alone does not determine the minimum browser version for Glyphlet.

The compatibility baseline must also account for:

- WebExtension APIs and manifest behavior.
- Background execution and lifecycle management.
- Web Workers.
- WebAssembly integration.
- Storage APIs.
- Content Script behavior and permissions.
- Production build output.

Firefox does not provide the Chrome Offscreen API. The Firefox implementation must therefore use a browser-specific engine hosting strategy.

The Firefox minimum version is an initial compatibility target, not a claim that the complete Glyphlet production build has already been verified on Firefox 149.

The selected version should be declared using `browser_specific_settings.gecko.strict_min_version`:

```json
{
  "browser_specific_settings": {
    "gecko": {
      "strict_min_version": "149.0"
    }
  }
}
```

### 3.3. Minimum Version Policy

Minimum browser versions must be based on the least supported required API, not on the newest feature used by the project in isolation.

Before release:

1. Verify the generated manifest.
2. Verify every required browser API.
3. Test WebAssembly initialization.
4. Test model download and persistent storage.
5. Test extension restart and runtime recovery.
6. Run an end-to-end translation test.

The minimum supported version must be documented in the release notes and extension listing.

## 4. Background Execution Models

### 4.1. Chrome Manifest V3

Chrome uses an Extension Service Worker as the background execution context.

Important constraints:

- Service workers do not have DOM access.
- They can be suspended and restarted by the browser.
- Global variables must not be treated as persistent state.
- Event listeners must be registered synchronously during initialization.
- Long-running operations must account for context termination.

The Bergamot runtime is hosted separately in an Offscreen Document.

The Offscreen API requires the `offscreen` permission and is available from Chrome 109.

Offscreen Documents have access to the `chrome.runtime` API, but not to the full set of extension APIs. Communication with other extension contexts must use runtime messaging.

The Offscreen Document must not be treated as permanently available. The Service Worker should verify that it exists before sending requests and recreate it when necessary.

The `runtime.getContexts()` API is available from Chrome 116. If used for Offscreen Document detection without a fallback, this determines the minimum Chrome version. Glyphlet retains its tested `clients.matchAll()` fallback for discovery, but the current minimum is Chrome 127 because automatic popup proposals use `action.openPopup()`.

### 4.2. Firefox Manifest V3

Firefox does not currently implement extension background service workers.

Its Manifest V3 implementation uses `background.scripts`, which run in an Event Page.

The EngineHost and Web Worker can run in this background context, but the implementation must account for the fact that the context may be unloaded and recreated.

The following assumptions must not be made:

- The background context remains active indefinitely.
- In-memory engine state survives context termination.
- A running translation request will always complete.
- A loaded worker will always be available when the next request arrives.

The Firefox implementation must restore required runtime state after the background context is recreated.

### 4.3. Browser Adapter

Browser-specific lifecycle and API behavior must be encapsulated behind a browser adapter.

The adapter should provide an abstraction for:

- Creating or locating the EngineHost context.
- Establishing communication with EngineHost.
- Sending requests and receiving responses.
- Detecting context availability.
- Handling context termination.
- Reinitializing the runtime.

The core translation services must not contain scattered Chrome- or Firefox-specific conditions.

## 5. Web Workers and WebAssembly

### 5.1. Web Worker

Bergamot must run inside a dedicated Web Worker.

The Worker isolates translation execution from the main extension context and prevents synchronous WASM operations from blocking UI rendering or background coordination unnecessarily.

The Worker must:

- Be packaged with the extension.
- Be created from an extension-owned resource.
- Communicate through `postMessage()`.
- Transfer large binary buffers where appropriate.
- Report initialization and execution errors.
- Support termination and reinitialization.

The implementation must not depend on remotely hosted executable JavaScript.

### 5.2. WebAssembly

The extension uses WebAssembly to execute Bergamot.

WebAssembly binaries must be packaged with the extension where they represent executable runtime code.

Manifest V3 restricts remotely hosted executable code. Translation models downloaded from remote sources are data files and must not be treated as executable JavaScript.

The extension must configure its Content Security Policy to permit WebAssembly compilation.

The following is an example of the `content_security_policy` section of a Manifest V3 manifest. It is not a complete manifest:

```json
{
  "content_security_policy": {
    "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"
  }
}
```

The generated manifest must be checked for the actual policy. WXT configuration or build transformations may affect the final result.

The policy must not enable unrestricted `unsafe-eval` or remote script execution.

### 5.3. WebAssembly SIMD

The Bergamot runtime may require WebAssembly SIMD.

Browser support for standard fixed-width SIMD begins at:

- Chrome 91.
- Firefox 89.

If the packaged Bergamot binary requires SIMD, the extension must verify that capability before initializing the runtime.

Feature detection should validate the actual SIMD module or use an equivalent reliable capability check. User-agent detection alone is insufficient.

If a non-SIMD runtime is introduced in the future, the extension may provide a fallback build. Until then, lack of required SIMD support must result in a clear unsupported-runtime error.

### 5.4. Memory Constraints

Translation models and the WASM runtime can consume substantial memory.

The implementation must not assume that desktop browsers provide unlimited memory to extensions.

It should:

- Limit simultaneously loaded models.
- Release unused model resources.
- Avoid unnecessary copies of large buffers.
- Track memory usage where possible.
- Handle allocation failures.
- Test memory consumption on target browsers and operating systems.

Exact memory limits must be determined through profiling rather than assumed from another browser or device.

## 6. Content Scripts and Permissions

### 6.1. Content Script Execution

Content Scripts must run in the isolated execution world by default.

This prevents direct access to the webpage's JavaScript scope and reduces interference with page scripts.

The `MAIN` execution world should only be used when a clearly documented feature requires it.

The page translation SPA detection uses one deliberately documented `world: "MAIN"` script (`src/entrypoints/spa-hook.ts`, an unlisted script injected on demand since issue #53): page JavaScript calls the History API in the main world, so an isolated-world wrapper never sees `pushState`/`replaceState` calls. The hook only wraps `history.pushState`/`history.replaceState` and dispatches a contentless DOM event after a successful call; it sends no data across worlds and exposes no extension surface, and the isolated controller reads `location.href` itself before acting. A page can spoof the event, which costs it only spurious re-scans of its own page. The hook carries a double-install guard, and runtimes below the `world: "MAIN"` support floor (Chrome 111+, Firefox 128+) do not receive the hook at all — SPA detection then degrades to `popstate`, `hashchange` and the URL comparison performed on every mutation batch (content.md §9).

Content Scripts are responsible for DOM interaction and must communicate with background services through extension messaging.

### 6.2. Programmatic Injection

Page translation uses on-demand programmatic injection through the `scripting` permission. The manifest declares required `http://*/*` + `https://*/*` host permissions because automatic translation proposals must observe navigations without a user gesture; Chrome grants them at install, while Firefox treats MV3 host permissions as ad hoc and the user grants or revokes them through the browser's extension UI.

Issue #53 adopted the on-demand model for page translation: no static `content_scripts` entries. The page-control integration injects `content-runtime.js` (isolated) and, where supported, `spa-hook.js` (`world: "MAIN"`) on completed http/https navigations through the shared injector while both patterns are granted; the background start synchronizes already-open completed tabs, and grant/revoke events synchronize already-open tabs or tear their runtimes down. Every injection is gated on `permissions.contains`.

### 6.3. Cross-Origin Frames

Access to frames depends on host permissions.

The `activeTab` permission generally provides access to:

- The top-level page.
- Same-origin frames within that page.

Cross-origin frames require host access to their own origin; the existing required http/https patterns cover ordinary web frames when granted.

Using `allFrames: true` does not bypass browser permission restrictions.

Iframe support uses only already granted host access. It does not automatically request additional host permissions and introduces no optional-host-permission flow.

Firefox introduced `optional_host_permissions` in version 128. The implementation must account for this when selecting the minimum Firefox version.

### 6.4. Restricted Pages

Browser restrictions prevent extensions from injecting scripts into certain pages.

Examples include:

- Browser internal pages such as `chrome://` and `about:`.
- Extension management pages.
- Browser Web Store pages.
- Built-in PDF viewers.
- Other privileged browser interfaces.

The extension must detect injection failures and report that the current page cannot be processed.

It must not interpret every injection failure as a runtime or translation-engine failure.

## 7. Browser Permissions

Glyphlet should follow the principle of least privilege.

The extension must request only permissions required by shipped functionality.

| Permission | Purpose | Scope |
|---|---|---|
| `scripting` | Programmatic injection of Content Scripts and styles | Chrome and Firefox |
| `storage` | Access to extension storage APIs | Chrome and Firefox |
| `webNavigation` | Enumerate iframe documents and observe their navigations | Chrome and Firefox |
| `offscreen` | Create and manage the Offscreen Document | Chrome only |
| `contextMenus` | Provide context menu translation actions | Only if the feature is enabled |
| Host permissions | Page translation and model catalog/download | `http://*/*` and `https://*/*` for page translation; the model CDN origin |
| `unlimitedStorage` | Increase storage limits and protect extension data from eviction | Only if justified by storage requirements |

The table describes available permission mechanisms, not a requirement to request every listed permission in the initial release.

The extension declares broad `http://*/*` and `https://*/*` access because automatic page translation is a core feature and must start without a user gesture. Product decision (2026-11-16): request this access at install instead of through an optional permission flow. Chrome grants required host permissions at install; Firefox treats MV3 host permissions as ad hoc and the user grants or revokes them through the browser's extension UI. The extension does not declare `<all_urls>` and keeps the model CDN permission separate.

Model catalog and download domains must be explicitly identified before the final permission list is defined. The implemented download layer requests one host permission: `https://firefox-settings-attachments.cdn.mozilla.net/*`, the attachment host of the bundled Remote Settings catalog (`models.md` §5.4). A Glyphlet mirror would add its own host permission only when a verified mirror is actually configured; no mirror domain is included today.

Permissions for cross-origin iframe translation should not be requested by default unless that functionality is part of the initial product scope.

## 8. Storage Compatibility

### 8.1. Browser Extension Storage

The `storage` API is intended for:

- User settings.
- Language preferences.
- Small metadata records.
- Dictionary configuration.
- Lightweight extension state.

It is not suitable for storing large translation model binaries.

In Chrome, `storage.local` has a default quota of 10 MB in modern versions, with an older 5 MB limit before Chrome 113. Firefox applies different storage quota rules.

The implementation must not depend on identical quotas across browsers.

The popup preserves its automatic-suggestion preferences (`banner:neverTranslateLanguages`, `banner:siteSnoozes`) in `storage.local`. The document-session registry uses `storage.session` so it survives MV3 background restarts but clears at browser restart (Chrome 102+, Firefox 115+); when that area is unavailable the registry stays in memory and the final protection is the content-side session check.

### 8.2. IndexedDB and Cache Storage

Large model files should be stored using a binary storage mechanism such as IndexedDB or Cache Storage.

The storage layer must support:

- Large binary resources.
- Integrity verification.
- Model version tracking.
- Safe deletion.
- Recovery after interrupted downloads.

Chrome exposes IndexedDB and Cache Storage in extension Service Workers.

Content Scripts must not use the page's `localStorage` or IndexedDB as a substitute for extension-owned storage. Their origin and storage context belong to the host webpage.

### 8.3. Storage Persistence

Browser storage is subject to quota and eviction behavior.

The implementation must:

- Check available storage using the Storage API.
- Handle quota errors.
- Detect incomplete model data.
- Verify model integrity after retrieval.
- Avoid marking partially stored models as installed.

The `unlimitedStorage` permission should only be requested if measured model-storage requirements justify it.

### 8.4. Storage Isolation

All model and extension configuration data must belong to the extension's storage origin.

Webpage content and website storage must not be used to store extension state.

The ModelStore implementation should provide a consistent interface across browsers, even when the underlying storage APIs behave differently.

## 9. Network and Resource Loading

### 9.1. Model Downloads

Model downloads must be performed from an extension context, not directly from the webpage Content Script.

The extension must have appropriate host permissions for the configured download sources.

The download layer should support:

- HTTPS connections.
- Download progress.
- Cancellation.
- Integrity verification.
- Duplicate request prevention.
- Insufficient storage handling.
- Recovery from failed or interrupted downloads where supported.

The final list of allowed domains must be maintained explicitly.

### 9.2. Cross-Origin Requests

Manifest V3 Content Scripts are subject to the webpage's CORS restrictions for their own network requests.

Privileged extension contexts can perform cross-origin requests when the required host permissions are granted.

Therefore, catalog and model retrieval should be handled by Background or EngineHost services rather than the Content Layer.

### 9.3. Remote Code Restrictions

The extension must not load or execute JavaScript code from remote servers.

Executable resources, including the Bergamot WASM runtime, must be distributed with the extension.

Remote servers may provide model binaries and metadata, subject to integrity and source validation.

### 9.4. Popup Site Identity

The popup reads the current tab’s `favIconUrl` through `tabs.get`, using the existing HTTP/HTTPS host access, without a new `tabs` or Chrome-only `favicon` permission. The site identity row uses an inline image or loads the supplied HTTP/HTTPS image URL; an unavailable icon or revoked tab access falls back to a globe. Actual favicon rendering in Chrome and Firefox still needs live verification.

## 10. Browser-Specific Implementation Matrix

| Capability | Chrome MV3 | Firefox MV3 | Implementation requirement |
|---|---|---|---|
| Extension Service Worker | Supported | Not supported | Browser-specific background adapter |
| Background scripts / Event Page | MV2 only | Supported through `background.scripts` | Use in Firefox MV3 build |
| Offscreen Document API | Supported | Not supported | Chrome-only EngineHost host |
| Web Worker | Supported | Supported | Shared worker communication contract |
| WebAssembly | Supported | Supported | Local runtime package |
| WebAssembly SIMD | Supported | Supported | Runtime capability check |
| Offscreen Document detection | `runtime.getContexts()` from 116; `clients.matchAll()` fallback before 116 | Not applicable | Keep context discovery browser-specific |
| `scripting` | Supported | Supported | Verify injection targets and permissions |
| IndexedDB | Supported | Supported | Common storage abstraction |
| Cache Storage | Supported | Supported | Verify persistence and quota behavior |
| Required host permissions | Granted at install | Granted ad hoc through the browser's extension UI | Check `permissions.contains` before every injection |

The implementation should use shared application logic and browser-specific adapters only where API behavior differs.

## 11. Testing Requirements

Compatibility must be verified using actual packaged extension builds.

A successful TypeScript compilation or WXT build does not prove browser compatibility.

### 11.1. Chrome Test Cases

At minimum, test:

- Installation and extension startup.
- Service Worker suspension and restart.
- Offscreen Document creation and reconnection.
- Web Worker creation and termination.
- WASM initialization with SIMD.
- Model download and integrity verification.
- Translation with one model pair.
- Model unloading and reloading.
- Page translation and restoration.
- Selection translation.
- Restricted-page handling.
- Runtime recovery after an interrupted operation.
- Chrome 127 or later.
- The `runtime.getContexts()` path on Chrome 116+.
- The retained `clients.matchAll()` discovery fallback through automated tests.
- Offscreen Document creation and lifecycle behavior.

### 11.2. Firefox Test Cases

At minimum, test:

- Manifest V3 installation.
- Background script initialization and recreation.
- Web Worker creation and termination.
- WASM initialization with SIMD.
- Model download and persistent storage.
- Translation with one model pair.
- Model unloading and reloading.
- Page translation and restoration.
- Selection translation.
- Cross-origin permission behavior.
- Runtime recovery after background context termination.
- Firefox 149 or later.
- The Firefox-specific background execution model.
- Engine host initialization without the Chrome Offscreen API.
- Web Worker and WebAssembly execution.

### 11.3. Cross-Browser Test Cases

The following behavior must remain consistent:

- Translation results for the same input and model version.
- Language route selection.
- Dictionary application.
- Page translation state.
- Partial failure handling.
- Restoration behavior.
- Error reporting.
- Model integrity checks.

Browser-specific implementation details must not cause different translation semantics.

## 12. Release Compatibility Criteria

A browser is considered supported only when all required capabilities have been verified in its production build.

Before publishing a release:

1. Confirm the generated manifest version.
2. Confirm the background execution model.
3. Verify the required permissions.
4. Verify WebAssembly and SIMD initialization.
5. Verify Web Worker startup.
6. Verify model download and storage.
7. Verify page and selection translation.
8. Verify restoration after webpage mutations.
9. Verify recovery after context termination.
10. Test the packaged ZIP rather than only the development build.

Unsupported browsers or environments must fail gracefully with an informative error.

## 13. Out of Scope

The initial compatibility target is desktop Chrome and Firefox.

The following are not guaranteed:

- Safari.
- Mobile browsers.
- Browser versions below the declared minimum.
- Browser internal pages.
- Restricted pages and built-in PDF viewers.
- Cross-origin frames without explicit host permissions.
- Environments without the required WebAssembly capabilities.

Additional browsers may be supported after a dedicated compatibility review.

## 14. References

- [WXT — Targeting Different Browsers](https://wxt.dev/guide/essentials/target-different-browsers)
- [WXT — Entrypoints](https://wxt.dev/guide/essentials/entrypoints)
- [WXT — Manifest Configuration](https://wxt.dev/guide/essentials/config/manifest)
- [Chrome Extensions — Offscreen API](https://developer.chrome.com/docs/extensions/reference/api/offscreen)
- [Chrome Extensions — Runtime API](https://developer.chrome.com/docs/extensions/reference/api/runtime)
- [Chrome Extensions — Scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- [Chrome Extensions — Storage and Cookies](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies)
- [Chrome Extensions — Content Scripts](https://developer.chrome.com/docs/extensions/reference/manifest/content-scripts)
- [MDN — Background scripts](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Background_scripts)
- [MDN — Background manifest key](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background)
- [MDN — Content scripts](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts)
- [MDN — activeTab permission](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/activeTab_permission)
- [MDN — browser_specific_settings](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/browser_specific_settings)
- [MDN — Content Security Policy](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_Security_Policy)
- [Emscripten — Using SIMD with WebAssembly](https://emscripten.org/docs/porting/simd)
- [Glossa repository](https://github.com/SysAdminDoc/Glossa)

## 13. Iframe addressing and injection

The background uses `webNavigation` to discover documents; this permission grants no host access. Script injection targets each accessible document separately, so a denied iframe cannot fail the main document's injection as an `allFrames` batch can in Chromium. `getAllFrames()` is a discovery result, not proof of injectability.

Chromium uses `scripting.executeScript({target: {tabId, documentIds}})` and `tabs.sendMessage(..., {frameId, documentId})`. These APIs support document addressing from Chrome 106, below the project's current minimum. Firefox 153+ uses the same document targeting; Firefox 142–152 uses frame targeting, runtime session checks and navigation epochs. `supportsDocumentAddressing()` probes Firefox's version without raising its minimum. No shared messaging contract imports browser APIs.

`about:blank` and `about:srcdoc` are attempted through targeted dynamic injection under the browser's inherited-origin/access rules. No static script registration or `matchOriginAsFallback` is used. Browser-internal documents and denied/sandboxed contexts are skipped rather than bypassed. An injectable sandboxed document may participate; sandbox alone is not treated as proof of denial.

Validation on 2026-12-15: installed unpacked Chromium and temporary Firefox 159 extensions translated and restored ordinary same-origin, cross-origin, `srcdoc`, `about:blank` and dynamically inserted cross-origin frames through the real en→es Bergamot engine. Child frames had no banner in Firefox. Firefox 142 was not manually tested; the fallback targeting/session path is unit/integration tested. BFCache lifecycle is covered by automated tests, not a complete manual browser matrix.
