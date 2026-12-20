# G5.2 · Recent trail loading

Only the migration overview requests 30-day trails for the pool. Selecting a bird uses the individual timeline. League maps still use their own flock loader.

Leaving the overview stops scheduling work and cancels pending consumers. A worker fetch already in flight can finish. Detailed trails stay available for reuse while the roster, data revision and ten-minute window match. The worker's smaller raw-response cache can evict early birds without forcing downloads for completed trails. Changed inputs invalidate the completed set. A failed or preview-only trail remains eligible for retry.

## Local measurement

Run `npm run build` and then `node tests/recent-trails.mjs` with Playwright installed. For the baseline, use the same script with `--baseline` against the built client from commit `0ede3bc`. The script intercepts HTTP and uses synthetic responses. It runs desktop Edge and a 390 × 844 touch viewport with 4× CPU slowdown on Windows. Other platforms use Playwright Chromium.

| Cold Scout visit | Before | After |
| --- | ---: | ---: |
| Background timeline requests | 191 | 0 |
| Estimated gzip timeline body bytes | 577,584 | 0 |
| Trail workers | 1 | 0 |
| Retained main-page JS heap, desktop | 34.8 MiB | 11.6 MiB |
| Retained main-page JS heap, emulated mobile | 34.8 MiB | 11.6 MiB |

The fixture uses 191 birds with 230 observations each. The baseline was measured after background loading, and the updated build was measured without visiting the map. Heap measurements follow forced garbage collection and exclude the worker, GPU and other browser processes. The gzip estimate excludes headers, assets, ranking requests and roster responses. Results will vary with real data and hardware.

These savings apply to visits that do not need the overview. The first full overview still downloads all 191 timelines. Returning to Scout after the map can retain geometry until invalidation. The change does not reduce the initial JavaScript bundle or change roster polling.
