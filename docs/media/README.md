# README Media

These assets show Glyphlet's production Chromium MV3 build from application commit `6eb14b0` (package version `0.1.1`). Translations were produced by the packaged Bergamot engine with downloaded English-to-Spanish and Spanish-to-English resources in a temporary browser profile.

| Asset                           | Content                                                                                             |
| :------------------------------ | :-------------------------------------------------------------------------------------------------- |
| `page-translation.png`          | Translated demo article beside the popup's page controls                                            |
| `page-translation.gif`          | Page translation followed by restoration of the original English article                            |
| `text-translation.gif`          | English-to-Spanish typing and translation, language swap, then a new Spanish-to-English translation |
| `popup-light.png`               | Text translation in the Light theme, captured at twice the native pixel density                     |
| `popup-dark.png`                | Text translation in the Dark theme, captured at twice the native pixel density                      |
| `popup-offer-light.png`         | Light text translator with the compact page-translation offer                                       |
| `popup-offer-dark.png`          | Dark text translator with the compact page-translation offer                                        |
| `popup-page-controls-light.png` | Light page-translation screen with language selectors and site preferences                          |
| `popup-page-controls-dark.png`  | Dark page-translation screen with language selectors and site preferences                           |

The sample article is original demonstration content served from a loopback address (`127.0.0.1`). No third-party webpage or private user content appears in these assets. Translation results and interface states are actual browser captures, without mocked responses.

The page overview and animation arrange unmodified page and popup screenshots side by side on a neutral background. This composition is documentation layout, not an additional application view. The page GIF uses 4 frames per second. The popup GIF uses 5 frames per second at 672 x 704, runs for 16.2 seconds, and holds each newly translated result for 4 seconds. Its first frame already shows a completed translation. The popup is captured on a browser-internal tab, so page controls do not distract from text translation. Language resources were downloaded before recording.

The current popup demonstration translates `Good ideas bring people together.` into `Las buenas ideas unen a la gente.`. After swapping the direction, it translates the newly typed `Las buenas ideas no tienen fronteras.` into `Good ideas have no boundaries.`. Both results were asserted against the rendered interface during capture. The README uses theme-aware `<picture>` elements for the static popup views and direct links to both themes.

The additional page-offer captures use the local article as the active browser tab. They show the compact offer above typed-text translation and its expanded page controls before translation starts. All four images use a 420 x 440 viewport at device scale factor 2. Each was saved only after finite animations finished and two consecutive screenshots matched.

## Refreshing the Captures

1. Run `pnpm build` and load `.output/chrome-mv3` in a clean Chromium profile.
2. Request translations in both English-to-Spanish and Spanish-to-English directions to install the required language resources.
3. Open an original local HTML article, record **Translate page**, and wait for the translated state. Record **Restore original** and verify that the original article is restored.
4. At a popup viewport of 420 x 440 and device scale factor 2, start with a completed English-to-Spanish result, clear the text, and record typing a new sentence. Hold the real result for 4 seconds. Swap the languages, type a new Spanish sentence, and hold its English result for 4 seconds.
5. Select Light or Dark through the popup's appearance settings, then reload the popup to capture the saved theme without a closing-menu transition. Wait for finite animations to finish, click the header wordmark to leave the text editor unfocused, and move the pointer outside the controls. Verify that two consecutive screenshots match before saving the still capture.
6. For the page-offer variants, activate the local article tab and reopen the popup. Capture the compact offer, open it, and capture the page controls. Repeat in both themes, waiting for animations and verifying consecutive screenshots match.
7. Preserve the framing above, encode the GIFs with readable holds, and update the application commit in this document.

These captures verify the displayed Chromium workflows. They do not establish Firefox or minimum-version browser coverage; consult [compatibility](../compatibility.md) and [project state](../../PROJECT_STATE.md) for those checks.
