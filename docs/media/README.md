# README Media

These assets show Glyphlet's production Chromium MV3 build from application commit `6eb14b0` (package version `0.1.1`). Translations were produced by the packaged Bergamot engine with downloaded English-to-Spanish resources in a clean, temporary browser profile.

| Asset | Content |
| :--- | :--- |
| `page-translation.png` | Translated demo article beside the popup's page controls |
| `page-translation.gif` | Page translation followed by restoration of the original English article |
| `text-translation.gif` | Typing into the popup and receiving a local Spanish translation |
| `popup-light.png` | Text translation in the Light theme |
| `popup-dark.png` | Text translation in the Dark theme |

The sample article is original demonstration content served from a loopback address (`127.0.0.1`). No third-party webpage or private user content appears in these assets. Translation results and interface states are actual browser captures, without mocked responses.

The page overview and animation arrange unmodified page and popup screenshots side by side on a neutral background. This composition is documentation layout, not an additional application view. The page GIF uses 4 frames per second; the text GIF uses 5. Both loop and hold key states for readability. Language resources were downloaded before recording.

## Refreshing the Captures

1. Run `pnpm build` and load `.output/chrome-mv3` in a clean Chromium profile.
2. Choose English and Spanish, then request a translation to install the required language resources.
3. Open an original local HTML article, record **Translate page**, and wait for the translated state. Record **Restore original** and verify that the original article is restored.
4. At a popup viewport of 420 x 440, record typing text and wait for the real translated result.
5. Capture the same text view in Light and Dark themes through the popup's appearance settings.
6. Preserve the framing above, encode the GIFs with readable holds, and update the application commit in this document.

These captures verify the displayed Chromium workflows. They do not establish Firefox or minimum-version browser coverage; consult [compatibility](../compatibility.md) and [project state](../../PROJECT_STATE.md) for those checks.
