# Using Glyphlet

Glyphlet translates supported webpages and text entered in its popup locally. Start with the [installation instructions](../README.md#install). The preview requires desktop Chrome/Chromium or Firefox; see [compatibility](compatibility.md) for configured targets and verification limits.

Glyphlet's own interface follows your browser's language by default (English, Russian, German, Spanish, French, Italian, or Simplified Chinese) and falls back to English for any other language. You can override it in Settings → Interface language; System keeps following the browser. Translation languages are chosen separately in the popup.

## Translate Text

1. Open Glyphlet and choose the source and target languages.
2. Type or paste text into the source field. Translation starts after a short pause in typing.
3. Read the result alongside the source or use its copy control.
4. Use the swap control to exchange the direction. When a result exists, it becomes the new source and the previous source is retained as the displayed reverse result; subsequent edits request a new translation.

The input limit is 5,000 UTF-16 code units, so some characters, including many emoji, consume two units. Changing languages alone does not download resources. If translation needs resources, they download automatically when requested; progress appears in the translation view.

The last typed text and successful result persist locally across popup sessions. Use **Menu → Privacy → Clear typed text** and confirm to remove the saved text and result.

Selecting text on a webpage does not currently open a translation interface. Copy and paste it into the popup instead.

## Translate a Page

1. Open a normal HTTP/HTTPS webpage and open Glyphlet. Firefox requires page access to be granted through the browser's extension UI.
2. On an eligible page, the translation offer opens inside the popup until you dismiss it with Hide. After that, open the compact **Translate this page?** offer above the text translator when you want page controls.
3. Confirm the page's source and target languages and select **Translate page**.
4. Required resources download and are verified before translation begins. Accepted page work continues if the popup closes.
5. Reopen the page controls and select **Restore original** to restore content owned by the translation session.

The page language is suggested from declared document metadata, not detected from the text itself. Page and popup text use independent language controls. Closing the page screen returns to the text translator without clearing its text or cancelling accepted page work.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="media/popup-offer-dark.png" />
    <img src="media/popup-offer-light.png" alt="Compact page translation offer above the text translator" width="420" />
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="media/popup-page-controls-dark.png" />
    <img src="media/popup-page-controls-light.png" alt="Expanded page translation controls and site preferences" width="420" />
  </picture>
</p>

## Offers and Automatic Translation

These settings control different behavior:

| Control                                                          | Effect                                                                                                                                                                      |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Offer page translation automatically**, in Settings            | Allows an automatic popup offer once per origin per browser session when the declared language differs from the browser UI language; it does not disable manual translation |
| **Don't suggest for this site…**, in page controls               | Suppresses offers for the site for 1, 7, or 30 days, forever for that origin, or for the selected source language                                                           |
| **Translate pages on this site automatically**, in page controls | Translates later pages on that origin when their declared source language matches the saved pair                                                                            |
| **Excluded elements**, in page controls                          | Keeps the picked elements of that origin in their original language in every translation of the site                                                                         |

A successful accepted manual translation remembers the site and pair for automatic translation. Turning the per-site switch off records an explicit opt-out; translating manually later does not turn it back on. Offer exclusions suppress offers, not manual controls or configured automatic translation.

Use **Privacy → Clear page-translation preferences** and confirm to reset site automatic-translation choices, site/language exclusions, the excluded elements of every site and the dismissed page-offer choice. This action is separate from clearing saved typed text and from removing downloaded resources.

## Excluding elements from page translation

Open the page screen and use **Select element** in the Excluded elements block. The popup closes, the page enters a temporary selection mode, and the element under the pointer is outlined. Right-click the element you want to keep in the original language to pin it: the selection then stays on it while you move the pointer elsewhere, and the panel shows the selector that would be stored and how many elements it covers. Hold Shift to step up to the containing element when the one you want is a whole card or row, and Only this element / Similar elements to exclude one element or all look-alikes. Click an element to store the rule for the site, whether or not it is pinned, or press Save in the panel to store the selector it shows. If a banner, modal backdrop or sticky header covers the element you want, hold Alt (Option on macOS) while pointing: the covering layer steps aside and the element you see behind it is selected, including content the page marked non-clickable. Release the key to go back to the layer on top. Right-click the pinned element again — or anywhere else on the page — to unpin it and resume hovering. Cancel or Escape leaves the page unchanged, and the site's own click and context-menu actions never run while the mode is active. A stored rule reopens the popup on the page screen with the rule listed; a cancelled picker leaves the popup closed.

Stored rules apply to every translation of that origin, whatever the language pair. Each row in the block can be switched off without deleting it, and Delete removes it on the first click. Changing the rules while the page is translated restores the page and translates it again, so excluded regions are never left in the translated language. A rule that no longer matches anything stays in the list and simply has no effect.

## Appearance, Dictionaries, and Resources

- **Settings:** choose System, Light, or Dark; choose the interface language (System follows the browser's UI language, or pick one of the seven shipped locales); and set the Defaults: the source language used when a page does not declare a supported one, and the target language used when no language was chosen before. Both also preselect the pair in the Add models and Create dictionary dialogs. System theme follows the browser's preferred color scheme.
- **Dictionary:** select a built-in dictionary to review its words and override, add, edit, or remove pair-specific words; removing an override restores the shipped wording, and a shipped phrase can be removed from the list. Built-in dictionaries can also be switched on or off. Create a named user dictionary and choose its source and target languages; the pair is independent of the current translation pair, and the list shows dictionaries of every pair. Select one to view its words, then add, edit, or remove word → translation entries through the dialog. A user dictionary applies only to its own pair and can be switched off or deleted; deleting it removes its entries. Import/export is not implemented.
- **Models:** inspect installed or downloading language pairs, open a pair's model details, cancel downloads, or remove resources. Files shared by other pairs require a separate confirmation before forced deletion. The Add models button downloads the models of a language pair you choose, so a pair can be prepared before its first translation; translation requests still download missing resources on demand.

Model binaries and dictionary data are stored in extension-owned IndexedDB; preferences and saved popup text use local extension storage. Page text and typed text are not sent to a remote translation service. Resource downloads use the configured Mozilla CDN and require a network connection; see [security](security.md) and [models](models.md).

## Troubleshooting

| Situation                      | Action or limitation                                                                                                                                                         |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No page offer                  | Check that the page is ordinary HTTP/HTTPS content and that the extension has page access; browser-internal pages, extension stores, and built-in PDF viewers are restricted |
| Wrong suggested page language  | Select the source language explicitly; metadata can be absent or incorrect                                                                                                   |
| Download fails                 | Check connectivity and available storage, then retry; interrupted downloads may restart from the beginning                                                                   |
| Some blocks remain original    | Complex or ambiguous DOM structures are skipped when reconstruction cannot be proven safe                                                                                    |
| Restoration reports a conflict | The page may have changed the translated region; Glyphlet avoids overwriting unrelated site or user edits                                                                    |
| No suitable language pair      | Choose a supported direction in the language picker; availability is limited by the bundled catalog                                                                          |
| Interface not in my language   | Open Settings → Interface language and choose one of `en`, `ru`, `de`, `es`, `fr`, `it`, or Simplified Chinese; System follows the browser's UI language. The extension name and description in the browser still follow the browser language |

Report browser version, language direction, and a minimal public or synthetic reproduction through the [issue tracker](https://github.com/krchvl/glyphlet/issues/new/choose). Do not include private page content or saved personal text. See [project state](../PROJECT_STATE.md) for known verification gaps and [media details](media/README.md) for screenshot provenance.
