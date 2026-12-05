# External DOM Mutation Recovery: Benchmark Report

## Result summary

The regression workload uses a translated HostText Fiber: the target element has an element child and a Text child, so React must update the Text node rather than using its direct-text-content optimization. The unmodified `main` build left the visible DOM translated/stale in 101/101 runs at each size. The candidate produced the new React text in 101/101 runs at each size; the separate production build did so in 21/21 runs at each size.

This correctness gain has measurable costs. The production `react-dom/client` bundle grew by 70,136 bytes minified (+10.0%) and 11,629 bytes gzip (+9.4%). Re-render p50 increased by 10.1% at 100,000 nodes in the uninstrumented production cross-check (43.980 to 48.429 ms). The 1,000-root stress case increased mount p50 by 157.8% and unmount p50 by 229.5%. At 100,000 nodes, external sibling-order recovery took a p50 of 210.495 ms. These are material trade-offs, not zero-cost protection.

## Method

- **Baseline:** React `main` at `1b7f0e2940856d3bf7aaf4be97b5f236691feec3`.
- **Candidate source:** `d1cded513ee03ed0b8a230421ca3964cb7a9a053`.
- **Benchmark harness:** `631ad7b37fd9384ab13ca29c3e2361e156073897`.
- **Machine:** Windows 10.0.26300 x64, Intel Core Ultra 7 268V, 8 logical CPUs, Node v24.12.0, JSDOM 26.1.0.
- **Sizes:** 100, 1,000, 10,000, and 100,000 DOM nodes. The main workload verifies its node count before timing.
- **Profiled runs:** 101 samples per version and size using `NODE_PROFILING`; each size ran in separate baseline-then-candidate Node processes. The run records wall time, Node thread CPU time, Profiler render duration, a commit-phase proxy, retained heap, and forced-GC time.
- **Production cross-check:** 21 samples per version and size using `NODE_PROD`, without Profiler instrumentation.
- **Memory:** 21 fresh Node processes for each version, size, and tree shape. Each worker forces GC before and after mounting. `retainedBytes` is the post-mount heap delta. The root case measures 1,000 live roots over 21 rounds.
- **Recovery:** 21 repetitions per size on the candidate build. The order-recovery case measures the observer-driven repair of a parent containing that many children.
- Percentiles use linear interpolation; standard deviation is population standard deviation. The 101-sample results give a more useful P99 than the 21-sample memory and recovery runs. `SUMMARY.json` contains the machine-readable aggregate measurements and percentile summaries. Per-run raw output is kept out of this PR; the checked-in harness can regenerate it.

The profiling build's `commitPhaseMs` is the time from the Profiler's `commitTime` to a layout-effect probe. It is a commit-phase proxy, not a direct timer around the whole commit. `commitEstimateMs` is also an estimate. Per-flush CPU samples are below the useful timer resolution for some small workloads; batch CPU totals are included in `SUMMARY.json`. Initial-render batch CPU includes root setup and teardown.

The profiling build records render/commit breakdowns but adds instrumentation. The separate `NODE_PROD` run is the cross-check for ordinary production wall time. Neither JSDOM run measures browser layout, paint, native GC, or a live Google Translate extension.

## Profiled normal-path wall time

Each distribution cell is `P50 / P95 / P99 / SD` in milliseconds. The last column is the P50 change from baseline to candidate.

| DOM nodes | Workload | Baseline P50 / P95 / P99 / SD | Candidate P50 / P95 / P99 / SD | P50 change |
| ---: | --- | ---: | ---: | ---: |
| 100 | Initial render | 0.766 / 4.218 / 10.495 / 1.720 | 0.865 / 3.236 / 14.831 / 2.117 | +12.9% |
| 100 | Re-render | 0.090 / 0.240 / 1.356 / 0.227 | 0.134 / 0.485 / 1.408 / 0.235 | +48.1% |
| 100 | Large update | 0.125 / 0.426 / 0.813 / 0.215 | 0.178 / 0.612 / 1.544 / 0.442 | +41.7% |
| 1,000 | Initial render | 5.930 / 12.736 / 17.050 / 3.816 | 6.620 / 12.606 / 17.475 / 3.658 | +11.6% |
| 1,000 | Re-render | 0.452 / 1.224 / 3.085 / 0.630 | 0.548 / 1.404 / 5.746 / 1.219 | +21.2% |
| 1,000 | Large update | 1.276 / 2.206 / 5.560 / 0.795 | 1.352 / 2.390 / 5.944 / 1.183 | +5.9% |
| 10,000 | Initial render | 72.362 / 89.767 / 96.983 / 8.122 | 77.362 / 97.438 / 126.882 / 12.302 | +6.9% |
| 10,000 | Re-render | 4.802 / 8.763 / 11.562 / 1.726 | 5.451 / 9.123 / 14.884 / 2.130 | +13.5% |
| 10,000 | Large update | 16.517 / 21.486 / 28.732 / 3.555 | 15.571 / 19.845 / 21.883 / 2.320 | -5.7% |
| 100,000 | Initial render | 786.365 / 1,051.655 / 1,158.728 / 90.922 | 777.010 / 1,048.547 / 1,142.028 / 98.210 | -1.2% |
| 100,000 | Re-render | 59.324 / 71.438 / 110.767 / 29.146 | 57.262 / 71.923 / 75.188 / 38.205 | -3.5% |
| 100,000 | Large update | 158.978 / 184.169 / 288.936 / 44.018 | 167.578 / 191.623 / 305.913 / 37.504 | +5.4% |

The very large relative changes at 100 nodes correspond to tens of microseconds in the median. At 1,000 nodes, the re-render median increased by 0.096 ms. At 100,000 nodes, the profiled render medians are close, though the production-only cross-check below shows a 4.449 ms re-render increase. Percent changes and absolute time should be read together.

## Uninstrumented production cross-check

These 21-round `NODE_PROD` wall-time medians use the same workloads without Profiler instrumentation. Each cell is `baseline -> candidate (P50 change)` in milliseconds.

| DOM nodes | Initial render | Re-render | Large update |
| ---: | ---: | ---: | ---: |
| 100 | 3.265 -> 2.950 (-9.6%) | 0.283 -> 0.412 (+45.8%) | 0.671 -> 0.334 (-50.2%) |
| 1,000 | 16.735 -> 15.331 (-8.4%) | 1.257 -> 1.708 (+35.9%) | 4.288 -> 3.685 (-14.1%) |
| 10,000 | 146.308 -> 153.225 (+4.7%) | 5.499 -> 5.363 (-2.5%) | 34.729 -> 31.661 (-8.8%) |
| 100,000 | 1,182.307 -> 1,219.035 (+3.1%) | 43.980 -> 48.429 (+10.1%) | 252.124 -> 273.125 (+8.3%) |

The P95, P99, standard deviation, CPU samples, and percentage changes for every production workload are in `SUMMARY.json`. In the 100,000-node run, the re-render P95 was 58.785 -> 85.810 ms and P99 was 71.291 -> 88.844 ms; the large-update P95 was 263.727 -> 303.964 ms and P99 was 295.687 -> 317.719 ms.

## Commit-phase proxy and CPU

`commitPhaseMs` below uses the Profiler-to-layout-effect proxy described above. Each distribution is `P50 / P95 / P99 / SD` in milliseconds.

| DOM nodes | Baseline | Candidate | P50 change |
| ---: | ---: | ---: | ---: |
| 100 | 0.016 / 0.069 / 0.136 / 0.061 | 0.051 / 0.220 / 0.867 / 0.181 | +226.3% |
| 1,000 | 0.059 / 0.232 / 0.857 / 0.537 | 0.114 / 0.367 / 1.033 / 0.232 | +95.2% |
| 10,000 | 0.656 / 1.494 / 3.698 / 0.517 | 0.996 / 1.684 / 4.473 / 0.734 | +51.9% |
| 100,000 | 8.583 / 12.967 / 15.301 / 1.818 | 8.676 / 12.751 / 13.816 / 1.706 | +1.1% |

For CPU, `process.threadCpuUsage` was measured across 101-operation batches. Re-render CPU per operation was 0.16 -> 0.31 ms at 100 nodes, 0.62 -> 0.78 ms at 1,000, 5.10 -> 5.56 ms at 10,000, and 58.48 -> 58.79 ms at 100,000. Large-update CPU per operation was 0.31 -> 0.16, 1.09 -> 1.54, 15.94 -> 14.08, and 149.90 -> 159.05 ms respectively. Small samples are noisy; `SUMMARY.json` includes batch CPU percentages and aggregate percentiles.

## Exceptional text update

This workload replaces a managed Text node with nested `<font>` elements and commits a new React string. It includes both the external mutation and React update. The baseline's faster result is not a successful update: it leaves the translated wrapper visible and writes to the detached source Text node.

| DOM nodes | Baseline wall P50 / P95 / P99 / SD | Candidate wall P50 / P95 / P99 / SD | P50 change | Correct results, baseline -> candidate |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 0.087 / 0.222 / 0.264 / 0.073 | 0.189 / 0.767 / 1.239 / 0.241 | +116.9% | 0/101 -> 101/101 |
| 1,000 | 0.536 / 0.971 / 1.845 / 1.649 | 0.857 / 2.808 / 3.811 / 0.822 | +59.8% | 0/101 -> 101/101 |
| 10,000 | 5.695 / 7.264 / 9.076 / 6.639 | 7.520 / 11.177 / 16.654 / 3.063 | +32.0% | 0/101 -> 101/101 |
| 100,000 | 56.779 / 65.403 / 69.283 / 23.652 | 59.813 / 71.457 / 80.468 / 43.456 | +5.3% | 0/101 -> 101/101 |

The uninstrumented production candidate also succeeded 21/21 times at each size; baseline succeeded 0/21. Its P50 wall time was 0.772 ms at 100 nodes, 2.260 ms at 1,000, 10.238 ms at 10,000, and 44.621 ms at 100,000. At 100,000 nodes, baseline was 38.822 ms but left incorrect visible DOM. The profiler build's combined mutation-plus-commit end-to-end P50 was 0.352, 1.856, 19.603, and 175.563 ms respectively; most of the 100,000-node value is constructing and reconciling the large React tree.

## Heap, garbage collection, and bundle size

Heap figures are retained post-mount heap medians from 21 fresh processes. GC figures are the median explicit full-GC duration after unmount. `SUMMARY.json` contains P95/P99/SD and percentage deltas for each figure.

| DOM nodes | Sparse retained heap, baseline -> candidate | Text-heavy retained heap, baseline -> candidate | Sparse GC P50, baseline -> candidate | Text-heavy GC P50, baseline -> candidate |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 1,046.1 -> 1,097.8 KiB (+4.95%) | 985.8 -> 1,045.1 KiB (+6.01%) | 5.32 -> 6.70 ms (+25.9%) | 5.73 -> 7.58 ms (+32.4%) |
| 1,000 | 3,498.0 -> 3,553.3 KiB (+1.58%) | 2,596.0 -> 2,648.0 KiB (+2.00%) | 6.08 -> 8.64 ms (+42.1%) | 6.52 -> 9.12 ms (+40.0%) |
| 10,000 | 26,235.9 -> 26,272.3 KiB (+0.14%) | 17,456.5 -> 17,514.4 KiB (+0.33%) | 9.61 -> 13.09 ms (+36.2%) | 9.70 -> 11.26 ms (+16.0%) |
| 100,000 | 253,582.9 -> 253,637.5 KiB (+0.02%) | 164,807.9 -> 164,867.4 KiB (+0.04%) | 47.92 -> 54.34 ms (+13.4%) | 35.26 -> 37.47 ms (+6.3%) |

The retained heap difference is roughly 36-60 KiB across these single-root shapes rather than growing with the number of child nodes. The separate 1,000-root test measures the per-root observer cost:

| Metric over 1,000 active roots | Baseline P50 | Candidate P50 | P50 change |
| --- | ---: | ---: | ---: |
| Retained heap per root | 88,880 B | 91,771 B | +3.3% (+2,891 B) |
| Mount all roots | 273.07 ms | 703.90 ms | +157.8% |
| Unmount all roots | 91.99 ms | 303.14 ms | +229.5% |
| Full GC after unmount | 38.24 ms | 55.38 ms | +44.8% |

The minified production `react-dom/client` bundle was 701,237 bytes (123,695 gzip) at baseline and 771,373 bytes (135,324 gzip) in the candidate: **+70,136 bytes / +10.0% raw and +11,629 bytes / +9.4% gzip**.

## Observer recovery latency

Each case ran 21 times on the candidate and succeeded 21/21 times at all four sizes. The first row measures callback latency while preserving the translated wrapper; it is **not** DOM repair time because preserving the visible translated DOM requires no DOM write. The other rows measure actual repair after a character-data edit or sibling reorder. Each distribution is `P50 / P95 / P99 / SD` in milliseconds.

| DOM nodes | Case | P50 / P95 / P99 / SD |
| ---: | --- | ---: |
| 100 | Translate wrapper observation | 0.580 / 1.206 / 3.449 / 0.762 |
| 100 | Character-data repair | 0.418 / 1.000 / 1.603 / 0.378 |
| 100 | Sibling-order repair | 0.462 / 1.394 / 1.440 / 0.352 |
| 1,000 | Translate wrapper observation | 0.566 / 0.969 / 1.087 / 0.219 |
| 1,000 | Character-data repair | 0.210 / 0.382 / 0.467 / 0.092 |
| 1,000 | Sibling-order repair | 2.032 / 3.596 / 3.946 / 0.839 |
| 10,000 | Translate wrapper observation | 0.427 / 0.861 / 0.937 / 0.164 |
| 10,000 | Character-data repair | 0.335 / 0.681 / 8.045 / 2.031 |
| 10,000 | Sibling-order repair | 17.179 / 20.102 / 21.472 / 1.481 |
| 100,000 | Translate wrapper observation | 0.652 / 1.177 / 1.213 / 0.212 |
| 100,000 | Character-data repair | 0.583 / 1.480 / 9.594 / 2.356 |
| 100,000 | Sibling-order repair | 210.495 / 230.914 / 339.022 / 43.883 |

Sibling-order repair is linear in the number of direct children and the observed 100,000-child latency is substantial. This path runs only after a relevant external child-list mutation; it is not paid on every clean render. Character-data repair remained below 1 ms at P50 in these samples, though P99 outliers at 10,000 and 100,000 nodes are visible above.

## Limitations and scope

- These measurements use Node/JSDOM. They do not measure browser paint, layout, real extension scheduling, or Google Translate versions emitting different mutation batches.
- Translate adoption is intentionally limited to the nested `<font>` insertion/removal shape identified in the regression. Different wrappers or separately consumed mutation batches are not guaranteed to retain translation.
- Arbitrary injected children, attributes, form-property edits, Shadow DOM contents, and general reconstruction inside `dangerouslySetInnerHTML`, `contentEditable`, `textarea`, or `noscript` are outside the ownership guarantee. User edits in tested contentEditable cases remain preserved.
- Recovery requires surviving ownership evidence and sibling/range anchors. If ownership is ambiguous, a Suspense marker is outside its recorded range, or outside code keeps mutating during repair, the implementation reports an explicit error instead of claiming success.
- Without MutationObserver, commit-time host recovery may work for a later React update, but there is no asynchronous recovery guarantee while React is idle.
- The 21-round P99 values in recovery/memory/root tests approximate the high end with a small sample. The harness and aggregate data are included; individual per-run output is omitted from this PR to keep the review focused.

## Reproduction

The raw inputs, machine-readable summary, and benchmark scripts are committed with this change. The scripts accept `--sizes`, `--rounds`, `--build-root`, `--source-revision`, and `--output`; the summary script accepts the result directory and output path. The profiling and production build artifacts are generated from the source revisions listed above.
