# Pivot execution spike (issue #60)

Date: 2026-11-30. Pinned build from `engine-artifacts.lock.json`; fixtures `uk-en` and `en-es`.
Harness: `src/engine/worker/pivot-spike.integration.test.ts` (skips without artifacts). Raw output:
`docs/benchmarks/pivot-spike.json`.

## Criteria

| Criterion | Sequential legs | `translateViaPivoting` |
| --- | --- | --- |
| Correct final text | Yes | Yes |
| HTML markers, same nesting | Yes | Yes |
| Final source → result ranges | Composed from two legs | Returned by the engine |
| Intermediate text for leg-1 dictionaries | Yes | No |
| Per-leg error attribution | Yes | No (one call) |
| Cancellation point | Between legs and batches | None inside the call |
| Cold latency, ms | 196.8 | 45.1 |
| Warm median latency, ms | 42.2 | 40.7 |
| Wrong model order | n/a | Accepted, output is correct only for a valid chain |

Source ranges are UTF-8 byte offsets, not UTF-16 indices. With `Привіт, світ!` the first sentence is
`0..23`, while the string length is 32 code units; decoding the byte range yields the original sentence.

## Memory

Node RSS and WASM linear memory, one process:

- baseline: 55.3 MB RSS / 234.3 MB WASM
- after loading both models: 304.2 MB RSS / 234.3 MB WASM
- after translations: 522.6 MB RSS / 281.1 MB WASM

Both models stay loaded during the operation. WASM memory grew by 46.9 MB after execution.

## Decision

Execute pivot routes as two sequential `translate` calls in `TranslationService`.

Reasons:

- Only sequential calls expose the intermediate text, which leg-1 dictionaries need before leg 2.
- Per-leg errors and cancellation can be classified and retried deterministically.
- Warm latency difference is ~1.5 ms; the native API does not return the intermediate text.
- The native call remains an optimization only for routes without intermediate overlay; that would add
  a second execution path, so it is deferred.

Native ranges are relative to the original source, sequential second-leg ranges are relative to the
intermediate. Both are invertible for the 1:1 sentence pairs used by the overlay mapper.

## Limitations

- Node process, not a browser process. Browser peak memory and cold start remain a release check.
- One language pair, two short sentences. Quality comparison against direct routes uses the same pair.
- No cancellation inside the native call; both approaches block until a batch returns.
