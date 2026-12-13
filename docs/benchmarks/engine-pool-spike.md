# Engine worker pool spike (R-11)

Date: 2026-12-08. Pinned build from `engine-artifacts.lock.json`; models `uk-en` (21 MB) and `en-es` (35 MB).
Harness: `scripts/engine-pool-spike/` (`runner.ts` drives the unmodified production worker through the wired
worker protocol, `run.py` runs it in Chromium and samples the browser process tree). Raw output:
`docs/benchmarks/engine-pool-spike.json`. Machine: Apple M2, 8 CPUs, 8 GB RAM.

Shape of every request: one segment per `engine.translate` call, `html: false`, `alignment: false` — the page
translation path. Direct = 48 requests on `en-es`. Pivot = 24 operations of `uk-en` → `en-es`, composed as two
sequential translate calls, as in `TranslationService`.

## Criteria set before the run

| Criterion | Threshold | Result |
| --- | --- | --- |
| Throughput at pool size 2 | >= 1.6x | direct 1.88x, pivot 1.87x |
| Per-request latency at pool size 2 | regression <= 10% | direct p50 +4.2%, pivot operation p50 -47% |
| Memory of the second worker | one heap reservation, recoverable | +234 MB peak RSS, released on teardown |
| Cost of adding the second worker | unknown before | 152.2 ms |

## Throughput

`free` = whole requests handed to any idle instance (the hypothesis). `per-leg` = one model per instance.
`c` = operations in flight, matching the page scheduler, which keeps two translations pending.

| Phase | Pool | Total ms, median of 3 | ms per unit | Speedup |
| --- | --- | --- | --- | --- |
| direct, c=1 | 1 | 1441.3 | 30.03 per segment | 1.00 |
| direct, c=2 | 1 | 1464.2 | 30.50 per segment | 0.98 |
| direct, c=2 | 2 | 766.4 | 15.97 per segment | 1.88 |
| direct, c=3 | 3 | 522.5 | 10.89 per segment | 2.76 |
| pivot, c=2, free | 1 | 1090.5 | 45.44 per operation | 1.00 |
| pivot, c=2, free | 2 | 584.7 | 24.36 per operation | 1.87 |
| pivot, c=2, per-leg | 2 | 742.3 | 30.93 per operation | 1.47 |
| pivot, c=3, free | 2 | 577.7 | 24.07 per operation | 1.89 |
| pivot, c=3, free | 3 | 409.3 | 17.05 per operation | 2.66 |

At pool size 1 the extra in-flight operations buy nothing: they only move waiting from the page to the worker
queue (`leg1Wait` median 17.7 ms, `leg2Wait` median 21.9 ms). At pool size 2 with two operations in flight both
waits are 0 ms, so the whole operation is engine time (`leg1` 15.2 + `leg2` 31.55 ms).

`per-leg` binding reproduces the predicted 1.45x: leg 1 has no queueing, while leg 2 spends 44.1 ms median
instead of 31.55 because both legs of the second operation are pushed onto the instance that is already busy.

Batching four segments per request in a two-instance pool gives 14.83 ms per segment against 15.97 ms for one
segment per request — the two levers are within 8% of each other, but batching delays segments while pooling
does not.

## Latency

| Metric | Pool 1 | Pool 2 |
| --- | --- | --- |
| direct request p50, ms | 29.70 | 30.95 |
| direct request p95, ms | 39.80 | 41.90 |
| pivot operation p50, ms | 87.35 | 46.65 |
| pivot operation p95, ms | 103.10 | 58.70 |

Individual requests do not get slower; the wait for an instance replaces the wait inside a single worker queue.

## Memory

Peak RSS of the whole Chromium process tree, sampled every 300 ms, headless Chromium, one tab. `renderer` is the
process that hosts the engine workers (the offscreen document's renderer in the extension).

| Phase | Tree peak, MB | Renderer peak, MB |
| --- | --- | --- |
| browser started, no engine | 275 | 88 |
| engineless page baseline | 358 | 166 |
| pool of 1 | 712 | 534 |
| pool of 2 | 946 | 771 |
| pool of 3 | 1302 | 1144 |
| pool of 1, boot peak | 711 | 534 |
| pool of 2, boot peak | 1019 | 842 |
| all workers terminated | 570 | 435 |

Marginal cost of the second worker: +234 MB tree and +237 MB renderer between warm pools, +283 MB and +288 MB
between boot peaks. That is the documented `BERGAMOT_INITIAL_MEMORY` reservation (234.3 MB) showing up almost
one-to-one in resident memory, so "engine memory x2" is confirmed rather than approximate: the engine part of the
renderer is 368 MB at one worker and 605 MB at two.

The third worker adds another +356 MB warm and gives +43% throughput over two — the trade stops being attractive
at size 2. Run-to-run spread at pool size 3 was wide (1094 MB in the first run, 1302 MB in the published one),
which is another reason not to go past two.

Teardown returns the memory: after terminating the workers the tree settles at 570 MB with the page still open,
so an idle second worker can be released rather than kept.

Adding the second worker while the first one is already translating (single worker kept busy for 10 s, 324
requests) costs 152.2 ms — 17.6 ms worker creation and init, 134.6 ms to load both models — and takes ~5% off
the throughput of the request stream during that window.

## Implemented pool

The last group of rows runs the same workload through `createEngineHostPool` over `createEngineHost` — the code
that ships — instead of the hand-rolled dispatcher.

| Phase | Requests | Total ms | ms per unit | Speedup vs pool 1 | Hosts created |
| --- | --- | --- | --- | --- | --- |
| pool direct, c=1 | 24 | 718.2 | 29.93 per segment | 1.00 | 1 |
| pool direct, c=2 | 48 | 759.9 | 15.83 per segment | 1.90 | 2 |
| pool pivot, c=2 | 24 ops | 575.0 | 23.96 per operation | 1.90 | 2 |

| Memory phase | Tree peak, MB | Renderer peak, MB |
| --- | --- | --- |
| pool path, one host | 607 | 477 |
| pool path, two hosts | 890 | 756 |
| pool path, after dispose | 648 | 513 |

The shipped pool reaches the same numbers as the hand-rolled dispatcher (15.83 vs 15.97 ms per segment,
23.96 vs 24.36 ms per pivot operation), the single-stream workload never creates a second host
(`hosts=1`, 29.93 ms per segment — no regression against the single-worker baseline), and the second host costs
+279 MB renderer at peak, matching the reservation-bound estimate.

## Decision

Implement the pool of 2 engine hosts behind `EngineHost`, dispatching whole translate requests to the instance
with the fewest in-flight requests.

- Cap the size at 2 and create the second instance only when all live instances are busy, so a single
  in-flight request never pays the memory cost or the 152.2 ms bring-up.
- Release an idle extra instance after a timeout, because the reservation is not shared and teardown is the only
  way to get the 234 MB back.
- Broadcast `loadModel`/`unloadModel` to every instance: the whole-request binding needs both models of a pivot
  route in one instance, and it is what makes 1.9x reachable where per-leg binding gives 1.45x.
- Keep cancel as a broadcast, since a request can be on any instance.
- Leave `EngineHostAdapter`, the wired protocol, the per-instance sequential queue and the pivot composition in
  `TranslationService` unchanged.

## Limitations

- Measured in a plain page, not in an MV3 offscreen document, and headless: no extension service worker, no
  content script on the page. Absolute values will differ in the shipped build; the deltas are the point.
- Two language pairs only, and models are warm: no download, no IndexedDB contention.
- The bring-up measurement loads models from buffers already in the page. In production the second instance reads
  them from IndexedDB through its own model file reader, so its cold cost is higher than 152.2 ms.
- Peak RSS of the process tree cannot separate two workers inside one renderer; per-instance cost is derived from
  the pool-size deltas and the known heap reservation.
