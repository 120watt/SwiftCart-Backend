# Local measurements

Generated from k6 summaries, SQL checks and service samples by `npm run report`. Each group links to its run environment. See the [method, analysis and limitations](../../docs/performance-report.md). A dash means the metric was unavailable or inapplicable. Latencies are milliseconds.

## [capacity-1797273768125](capacity-1797273768125/environment.json)

HTTP throughput excludes setup. Accepted counts and rates exclude stock rejections and replays. Peak covers the lifetime of this API process including warm-up. The pass flag checks thresholds and the SQL balance.

| Trial | Raw k6 | Pass | VUs | Peak | HTTP/s | Accepted | Accepted/s | Stock 409 | Unexpected | Error % | Dropped |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [arrival](capacity-1797273768125/arrival.run.json) | [JSON](capacity-1797273768125/arrival.k6.json) [log](capacity-1797273768125/arrival.k6.txt) | true | 30 | 30 | 93.38 | 1426 | 93.38 | 0 | 0 | 0.000 | 824 |
| [vu-10](capacity-1797273768125/vu-10.run.json) | [JSON](capacity-1797273768125/vu-10.k6.json) [log](capacity-1797273768125/vu-10.k6.txt) | true | 10 | 10 | 113.82 | 921 | 113.82 | 0 | 0 | 0.000 | 0 |
| [vu-100](capacity-1797273768125/vu-100.run.json) | [JSON](capacity-1797273768125/vu-100.k6.json) [log](capacity-1797273768125/vu-100.k6.txt) | true | 100 | 100 | 109.52 | 966 | 109.52 | 0 | 0 | 0.000 | 0 |
| [vu-250](capacity-1797273768125/vu-250.run.json) | [JSON](capacity-1797273768125/vu-250.k6.json) [log](capacity-1797273768125/vu-250.k6.txt) | true | 250 | 250 | 99.86 | 1033 | 99.86 | 0 | 0 | 0.000 | 0 |
| [vu-50](capacity-1797273768125/vu-50.run.json) | [JSON](capacity-1797273768125/vu-50.k6.json) [log](capacity-1797273768125/vu-50.k6.txt) | true | 50 | 50 | 109.88 | 925 | 109.88 | 0 | 0 | 0.000 | 0 |

Accepted checkout HTTP time, or successful product HTTP time for the read-only cases.

| Trial | p50 | p90 | p95 | p99 | Mean | Max |
|---|---|---|---|---|---|---|
| arrival | 266.84 | 526.93 | 626.90 | 902.96 | 309.63 | 1415.75 |
| vu-10 | 67.77 | 176.84 | 211.49 | 290.15 | 87.05 | 496.54 |
| vu-100 | 865.42 | 1059.82 | 1169.72 | 1308.49 | 869.43 | 1667.74 |
| vu-250 | 2349.09 | 2638.47 | 2728.73 | 2969.64 | 2218.37 | 3478.30 |
| vu-50 | 413.18 | 615.50 | 713.05 | 969.74 | 443.48 | 1151.62 |

Order creation to durable terminal timestamp. Publication is mean creation-to-confirmed-publication time. Drain is the post-load poll time until no open orders remained. Final/s samples confirmed completions during load. Ready excludes in-flight messages.

| Trial | Confirmed | Stock left | Held | p50 | p90 | p95 | p99 | Mean | Max | Publication | Drain | Peak ready | Final/s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| arrival | 1426 | 998574 | 0 | 174.46 | 431.44 | 527.86 | 755.11 | 219.71 | 1177.18 | 177.17 | 106.01 | 0 | 92.53 |
| vu-10 | 921 | 999079 | 0 | 112.03 | 222.11 | 257.78 | 335.97 | 130.87 | 547.19 | 91.49 | 106.22 | 0 | 111.92 |
| vu-100 | 966 | 999034 | 0 | 162.19 | 346.49 | 451.28 | 596.77 | 190.31 | 935.98 | 150.51 | 109.92 | 0 | 107.12 |
| vu-250 | 1033 | 998967 | 0 | 171.79 | 390.44 | 472.22 | 703.70 | 205.51 | 1212.65 | 164.49 | 109.39 | 0 | 98.08 |
| vu-50 | 925 | 999075 | 0 | 158.28 | 344.53 | 465.06 | 669.42 | 190.77 | 912.04 | 150.96 | 106.22 | 0 | 107.97 |

Resource samples use API, worker and publisher order for CPU (% of one logical CPU) and peak RSS (MiB). ELU is mean API event-loop utilization. Delay is the highest sampled window p99. PG and Redis are mean probe times. Pool and wait are peak sampled API connections and waiters. SQL reads count product-detail queries only.

| Trial | CPU % | RSS | ELU | Delay | PG | Redis | Pool | Wait | SQL reads | Hits % |
|---|---|---|---|---|---|---|---|---|---|---|
| arrival | 21.6/14.9/9.1 | 136/102/101 | 0.188 | 25.49 | 2.26 | 1.52 | 16 | 14 | 0 | — |
| vu-10 | 21.3/17.1/9.5 | 122/100/98 | 0.220 | 17.45 | 2.54 | 1.75 | 10 | 0 | 0 | — |
| vu-100 | 24.7/16.2/11.3 | 136/101/101 | 0.223 | 21.28 | 2.50 | 1.45 | 16 | 84 | 0 | — |
| vu-250 | 23.5/17.0/7.7 | 141/101/101 | 0.195 | 21.23 | 2.41 | 1.62 | 16 | 234 | 0 | — |
| vu-50 | 26.4/18.1/7.5 | 133/102/100 | 0.221 | 16.38 | 2.34 | 1.50 | 16 | 34 | 0 | — |

## [capacity-1797274100171](capacity-1797274100171/environment.json)

HTTP throughput excludes setup. Accepted counts and rates exclude stock rejections and replays. Peak covers the lifetime of this API process including warm-up. The pass flag checks thresholds and the SQL balance.

| Trial | Raw k6 | Pass | VUs | Peak | HTTP/s | Accepted | Accepted/s | Stock 409 | Unexpected | Error % | Dropped |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [arrival](capacity-1797274100171/arrival.run.json) | [JSON](capacity-1797274100171/arrival.k6.json) [log](capacity-1797274100171/arrival.k6.txt) | true | 30 | 30 | 134.26 | 2042 | 134.26 | 0 | 0 | 0.000 | 209 |
| [vu-10](capacity-1797274100171/vu-10.run.json) | [JSON](capacity-1797274100171/vu-10.k6.json) [log](capacity-1797274100171/vu-10.k6.txt) | true | 10 | 10 | 145.39 | 1174 | 145.39 | 0 | 0 | 0.000 | 0 |
| [vu-100](capacity-1797274100171/vu-100.run.json) | [JSON](capacity-1797274100171/vu-100.k6.json) [log](capacity-1797274100171/vu-100.k6.txt) | true | 100 | 100 | 144.62 | 1249 | 144.62 | 0 | 0 | 0.000 | 0 |
| [vu-250](capacity-1797274100171/vu-250.run.json) | [JSON](capacity-1797274100171/vu-250.k6.json) [log](capacity-1797274100171/vu-250.k6.txt) | true | 250 | 250 | 144.59 | 1381 | 144.59 | 0 | 0 | 0.000 | 0 |
| [vu-50](capacity-1797274100171/vu-50.run.json) | [JSON](capacity-1797274100171/vu-50.k6.json) [log](capacity-1797274100171/vu-50.k6.txt) | true | 50 | 50 | 148.16 | 1240 | 148.16 | 0 | 0 | 0.000 | 0 |

Accepted checkout HTTP time, or successful product HTTP time for the read-only cases.

| Trial | p50 | p90 | p95 | p99 | Mean | Max |
|---|---|---|---|---|---|---|
| arrival | 151.92 | 336.97 | 415.58 | 659.24 | 173.73 | 1181.23 |
| vu-10 | 50.94 | 135.26 | 164.62 | 256.33 | 68.08 | 489.33 |
| vu-100 | 645.45 | 817.09 | 899.02 | 1078.78 | 665.56 | 1387.47 |
| vu-250 | 1636.32 | 1899.29 | 1978.28 | 2105.10 | 1586.90 | 2295.35 |
| vu-50 | 301.55 | 455.42 | 529.30 | 667.49 | 330.21 | 1034.21 |

Order creation to durable terminal timestamp. Publication is mean creation-to-confirmed-publication time. Drain is the post-load poll time until no open orders remained. Final/s samples confirmed completions during load. Ready excludes in-flight messages.

| Trial | Confirmed | Stock left | Held | p50 | p90 | p95 | p99 | Mean | Max | Publication | Drain | Peak ready | Final/s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| arrival | 2042 | 997958 | 0 | 1004.30 | 1296.87 | 1368.11 | 1575.38 | 870.02 | 1895.30 | 109.02 | 1196.86 | 140 | 123.43 |
| vu-10 | 1174 | 998826 | 0 | 363.72 | 997.15 | 1041.16 | 1119.88 | 467.43 | 1297.89 | 72.50 | 977.80 | 114 | 128.57 |
| vu-100 | 1249 | 998751 | 0 | 499.86 | 978.70 | 1043.52 | 1220.71 | 544.08 | 1721.83 | 117.07 | 1079.73 | 115 | 127.10 |
| vu-250 | 1381 | 998619 | 0 | 612.83 | 1195.22 | 1318.80 | 1449.03 | 659.24 | 1986.43 | 116.43 | 1295.94 | 152 | 125.39 |
| vu-50 | 1240 | 998760 | 0 | 601.58 | 1174.74 | 1259.40 | 1404.00 | 642.43 | 1716.92 | 114.54 | 1216.92 | 141 | 128.29 |

Resource samples use API, worker and publisher order for CPU (% of one logical CPU) and peak RSS (MiB). ELU is mean API event-loop utilization. Delay is the highest sampled window p99. PG and Redis are mean probe times. Pool and wait are peak sampled API connections and waiters. SQL reads count product-detail queries only.

| Trial | CPU % | RSS | ELU | Delay | PG | Redis | Pool | Wait | SQL reads | Hits % |
|---|---|---|---|---|---|---|---|---|---|---|
| arrival | 27.6/14.6/9.8 | 137/116/101 | 0.253 | 18.23 | 2.81 | 1.81 | 16 | 14 | 0 | — |
| vu-10 | 38.4/20.8/10.3 | 126/100/98 | 0.300 | 21.61 | 3.33 | 2.18 | 10 | 0 | 0 | — |
| vu-100 | 30.4/17.2/10.7 | 135/102/100 | 0.269 | 18.09 | 2.75 | 1.72 | 16 | 84 | 0 | — |
| vu-250 | 28.3/15.0/11.4 | 142/102/101 | 0.246 | 23.63 | 2.55 | 1.72 | 16 | 234 | 0 | — |
| vu-50 | 33.3/17.5/10.5 | 133/101/100 | 0.271 | 25.79 | 2.72 | 1.69 | 16 | 34 | 0 | — |

## [compare-1797273554665](compare-1797273554665/environment.json)

HTTP throughput excludes setup. Accepted counts and rates exclude stock rejections and replays. Peak covers the lifetime of this API process including warm-up. The pass flag checks thresholds and the SQL balance.

| Trial | Raw k6 | Pass | VUs | Peak | HTTP/s | Accepted | Accepted/s | Stock 409 | Unexpected | Error % | Dropped |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [async-1](compare-1797273554665/async-1.run.json) | [JSON](compare-1797273554665/async-1.k6.json) [log](compare-1797273554665/async-1.k6.txt) | true | 10 | 10 | 78.22 | 400 | 78.22 | 0 | 0 | 0.000 | 0 |
| [async-2](compare-1797273554665/async-2.run.json) | [JSON](compare-1797273554665/async-2.k6.json) [log](compare-1797273554665/async-2.k6.txt) | true | 10 | 10 | 103.24 | 524 | 103.24 | 0 | 0 | 0.000 | 0 |
| [async-3](compare-1797273554665/async-3.run.json) | [JSON](compare-1797273554665/async-3.k6.json) [log](compare-1797273554665/async-3.k6.txt) | true | 10 | 10 | 105.96 | 541 | 105.96 | 0 | 0 | 0.000 | 0 |
| [cached-1](compare-1797273554665/cached-1.run.json) | [JSON](compare-1797273554665/cached-1.k6.json) [log](compare-1797273554665/cached-1.k6.txt) | true | 10 | 10 | 4537.26 | 0 | — | 0 | 0 | 0.000 | 0 |
| [cached-2](compare-1797273554665/cached-2.run.json) | [JSON](compare-1797273554665/cached-2.k6.json) [log](compare-1797273554665/cached-2.k6.txt) | true | 10 | 10 | 4548.67 | 0 | — | 0 | 0 | 0.000 | 0 |
| [cached-3](compare-1797273554665/cached-3.run.json) | [JSON](compare-1797273554665/cached-3.k6.json) [log](compare-1797273554665/cached-3.k6.txt) | true | 10 | 10 | 4612.47 | 0 | — | 0 | 0 | 0.000 | 0 |
| [direct-1](compare-1797273554665/direct-1.run.json) | [JSON](compare-1797273554665/direct-1.k6.json) [log](compare-1797273554665/direct-1.k6.txt) | true | 10 | 10 | 3237.04 | 0 | — | 0 | 0 | 0.000 | 0 |
| [direct-2](compare-1797273554665/direct-2.run.json) | [JSON](compare-1797273554665/direct-2.k6.json) [log](compare-1797273554665/direct-2.k6.txt) | true | 10 | 10 | 3265.03 | 0 | — | 0 | 0 | 0.000 | 0 |
| [direct-3](compare-1797273554665/direct-3.run.json) | [JSON](compare-1797273554665/direct-3.k6.json) [log](compare-1797273554665/direct-3.k6.txt) | true | 10 | 10 | 3456.00 | 0 | — | 0 | 0 | 0.000 | 0 |
| [flash-1](compare-1797273554665/flash-1.run.json) | [JSON](compare-1797273554665/flash-1.k6.json) [log](compare-1797273554665/flash-1.k6.txt) | true | 50 | 50 | 633.42 | 100 | 63.34 | 900 | 0 | 0.000 | 0 |
| [flash-2](compare-1797273554665/flash-2.run.json) | [JSON](compare-1797273554665/flash-2.k6.json) [log](compare-1797273554665/flash-2.k6.txt) | true | 50 | 50 | 732.87 | 100 | 73.29 | 900 | 0 | 0.000 | 0 |
| [flash-3](compare-1797273554665/flash-3.run.json) | [JSON](compare-1797273554665/flash-3.k6.json) [log](compare-1797273554665/flash-3.k6.txt) | true | 50 | 50 | 671.89 | 100 | 67.19 | 900 | 0 | 0.000 | 0 |
| [flash-pg-1](compare-1797273554665/flash-pg-1.run.json) | [JSON](compare-1797273554665/flash-pg-1.k6.json) [log](compare-1797273554665/flash-pg-1.k6.txt) | true | 50 | 50 | 424.07 | 100 | 42.41 | 900 | 0 | 0.000 | 0 |
| [flash-pg-2](compare-1797273554665/flash-pg-2.run.json) | [JSON](compare-1797273554665/flash-pg-2.k6.json) [log](compare-1797273554665/flash-pg-2.k6.txt) | true | 50 | 50 | 433.77 | 100 | 43.38 | 900 | 0 | 0.000 | 0 |
| [flash-pg-3](compare-1797273554665/flash-pg-3.run.json) | [JSON](compare-1797273554665/flash-pg-3.k6.json) [log](compare-1797273554665/flash-pg-3.k6.txt) | true | 50 | 50 | 533.54 | 100 | 53.35 | 900 | 0 | 0.000 | 0 |
| [postgres-1](compare-1797273554665/postgres-1.run.json) | [JSON](compare-1797273554665/postgres-1.k6.json) [log](compare-1797273554665/postgres-1.k6.txt) | true | 10 | 10 | 67.91 | 351 | 67.91 | 0 | 0 | 0.000 | 0 |
| [postgres-2](compare-1797273554665/postgres-2.run.json) | [JSON](compare-1797273554665/postgres-2.k6.json) [log](compare-1797273554665/postgres-2.k6.txt) | true | 10 | 10 | 93.25 | 479 | 93.25 | 0 | 0 | 0.000 | 0 |
| [postgres-3](compare-1797273554665/postgres-3.run.json) | [JSON](compare-1797273554665/postgres-3.k6.json) [log](compare-1797273554665/postgres-3.k6.txt) | true | 10 | 10 | 107.89 | 550 | 107.89 | 0 | 0 | 0.000 | 0 |
| [prefetch32-1](compare-1797273554665/prefetch32-1.run.json) | [JSON](compare-1797273554665/prefetch32-1.k6.json) [log](compare-1797273554665/prefetch32-1.k6.txt) | true | 10 | 10 | 74.01 | 378 | 74.01 | 0 | 0 | 0.000 | 0 |
| [prefetch32-2](compare-1797273554665/prefetch32-2.run.json) | [JSON](compare-1797273554665/prefetch32-2.k6.json) [log](compare-1797273554665/prefetch32-2.k6.txt) | true | 10 | 10 | 107.70 | 549 | 107.70 | 0 | 0 | 0.000 | 0 |
| [prefetch32-3](compare-1797273554665/prefetch32-3.run.json) | [JSON](compare-1797273554665/prefetch32-3.k6.json) [log](compare-1797273554665/prefetch32-3.k6.txt) | true | 10 | 10 | 103.68 | 527 | 103.68 | 0 | 0 | 0.000 | 0 |
| [small-pool-1](compare-1797273554665/small-pool-1.run.json) | [JSON](compare-1797273554665/small-pool-1.k6.json) [log](compare-1797273554665/small-pool-1.k6.txt) | true | 10 | 10 | 75.87 | 396 | 75.87 | 0 | 0 | 0.000 | 0 |
| [small-pool-2](compare-1797273554665/small-pool-2.run.json) | [JSON](compare-1797273554665/small-pool-2.k6.json) [log](compare-1797273554665/small-pool-2.k6.txt) | true | 10 | 10 | 109.87 | 559 | 109.87 | 0 | 0 | 0.000 | 0 |
| [small-pool-3](compare-1797273554665/small-pool-3.run.json) | [JSON](compare-1797273554665/small-pool-3.k6.json) [log](compare-1797273554665/small-pool-3.k6.txt) | true | 10 | 10 | 106.95 | 544 | 106.95 | 0 | 0 | 0.000 | 0 |
| [sync-1](compare-1797273554665/sync-1.run.json) | [JSON](compare-1797273554665/sync-1.k6.json) [log](compare-1797273554665/sync-1.k6.txt) | true | 10 | 10 | 76.94 | 393 | 76.94 | 0 | 0 | 0.000 | 0 |
| [sync-2](compare-1797273554665/sync-2.run.json) | [JSON](compare-1797273554665/sync-2.k6.json) [log](compare-1797273554665/sync-2.k6.txt) | true | 10 | 10 | 113.86 | 578 | 113.86 | 0 | 0 | 0.000 | 0 |
| [sync-3](compare-1797273554665/sync-3.run.json) | [JSON](compare-1797273554665/sync-3.k6.json) [log](compare-1797273554665/sync-3.k6.txt) | true | 10 | 10 | 135.62 | 688 | 135.62 | 0 | 0 | 0.000 | 0 |

Accepted checkout HTTP time, or successful product HTTP time for the read-only cases.

| Trial | p50 | p90 | p95 | p99 | Mean | Max |
|---|---|---|---|---|---|---|
| async-1 | 91.00 | 270.09 | 353.35 | 512.82 | 126.11 | 758.03 |
| async-2 | 71.25 | 206.93 | 250.92 | 324.77 | 95.78 | 510.57 |
| async-3 | 69.00 | 182.34 | 257.14 | 383.47 | 93.14 | 479.94 |
| cached-1 | 2.13 | 2.78 | 2.92 | 3.60 | 2.07 | 22.69 |
| cached-2 | 2.06 | 2.79 | 3.27 | 4.05 | 2.07 | 32.51 |
| cached-3 | 2.01 | 2.76 | 3.11 | 3.85 | 2.04 | 23.12 |
| direct-1 | 2.79 | 3.90 | 4.41 | 5.46 | 2.93 | 32.40 |
| direct-2 | 2.76 | 3.85 | 4.40 | 5.78 | 2.91 | 44.43 |
| direct-3 | 2.70 | 3.60 | 3.95 | 4.99 | 2.74 | 17.06 |
| flash-1 | 521.54 | 742.51 | 819.02 | 899.21 | 507.79 | 929.22 |
| flash-2 | 425.71 | 609.20 | 671.81 | 831.21 | 419.24 | 1181.56 |
| flash-3 | 505.06 | 763.11 | 854.87 | 948.54 | 505.45 | 1150.74 |
| flash-pg-1 | 583.92 | 813.54 | 898.53 | 982.54 | 557.40 | 1029.31 |
| flash-pg-2 | 512.13 | 707.26 | 809.78 | 868.07 | 494.80 | 902.95 |
| flash-pg-3 | 365.39 | 610.42 | 648.00 | 803.44 | 378.41 | 850.64 |
| postgres-1 | 105.40 | 307.25 | 373.60 | 596.90 | 144.27 | 714.53 |
| postgres-2 | 79.83 | 213.34 | 280.88 | 431.27 | 105.35 | 706.06 |
| postgres-3 | 68.64 | 198.41 | 241.00 | 372.43 | 91.41 | 603.08 |
| prefetch32-1 | 98.62 | 295.40 | 362.48 | 484.71 | 133.36 | 715.75 |
| prefetch32-2 | 69.69 | 178.00 | 236.39 | 375.03 | 91.53 | 466.29 |
| prefetch32-3 | 67.62 | 207.30 | 258.07 | 401.91 | 95.37 | 712.19 |
| small-pool-1 | 122.58 | 163.04 | 187.39 | 234.15 | 128.57 | 269.75 |
| small-pool-2 | 86.25 | 112.64 | 123.19 | 148.51 | 89.90 | 160.07 |
| small-pool-3 | 88.08 | 119.33 | 130.74 | 162.60 | 92.34 | 211.76 |
| sync-1 | 114.32 | 179.77 | 213.83 | 267.84 | 128.42 | 429.14 |
| sync-2 | 83.53 | 111.69 | 121.51 | 152.15 | 86.89 | 212.90 |
| sync-3 | 71.32 | 81.50 | 85.58 | 114.89 | 72.93 | 161.51 |

Order creation to durable terminal timestamp. Publication is mean creation-to-confirmed-publication time. Drain is the post-load poll time until no open orders remained. Final/s samples confirmed completions during load. Ready excludes in-flight messages.

| Trial | Confirmed | Stock left | Held | p50 | p90 | p95 | p99 | Mean | Max | Publication | Drain | Peak ready | Final/s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| async-1 | 400 | 999600 | 0 | 141.96 | 318.00 | 416.18 | 562.10 | 176.93 | 802.39 | 131.30 | 111.89 | 0 | 74.69 |
| async-2 | 524 | 999476 | 0 | 117.62 | 252.87 | 298.28 | 365.32 | 141.63 | 553.65 | 100.45 | 110.98 | 0 | 100.60 |
| async-3 | 541 | 999459 | 0 | 113.75 | 228.24 | 294.56 | 423.13 | 137.80 | 529.73 | 97.54 | 115.72 | 0 | 102.38 |
| flash-1 | 100 | 0 | 0 | 215.48 | 461.24 | 531.18 | 585.71 | 246.91 | 631.33 | 201.68 | 2.14 | 0 | 58.07 |
| flash-2 | 100 | 0 | 0 | 172.21 | 353.62 | 396.33 | 605.21 | 207.79 | 1008.81 | 166.06 | 1.73 | 0 | 67.07 |
| flash-3 | 100 | 0 | 0 | 186.13 | 486.71 | 499.85 | 608.19 | 231.86 | 683.69 | 189.36 | 1.57 | 0 | 61.05 |
| flash-pg-1 | 100 | 0 | 0 | 221.96 | 491.68 | 539.74 | 639.19 | 244.83 | 918.54 | 200.11 | 3.16 | 0 | 39.79 |
| flash-pg-2 | 100 | 0 | 0 | 200.27 | 394.75 | 490.36 | 615.61 | 231.39 | 828.62 | 187.08 | 2.84 | 0 | 41.37 |
| flash-pg-3 | 100 | 0 | 0 | 154.84 | 375.26 | 427.75 | 518.13 | 184.64 | 568.03 | 143.84 | 1.63 | 0 | 50.15 |
| postgres-1 | 351 | 999649 | 0 | 157.86 | 357.94 | 424.43 | 645.98 | 198.70 | 762.84 | 151.56 | 112.88 | 0 | 65.85 |
| postgres-2 | 479 | 999521 | 0 | 128.90 | 266.67 | 328.49 | 479.08 | 154.29 | 769.71 | 111.51 | 104.46 | 0 | 91.12 |
| postgres-3 | 550 | 999450 | 0 | 114.86 | 244.99 | 287.17 | 421.56 | 137.64 | 645.07 | 97.37 | 110.29 | 0 | 104.53 |
| prefetch32-1 | 378 | 999622 | 0 | 149.44 | 346.56 | 418.37 | 529.12 | 186.14 | 762.15 | 139.53 | 110.78 | 0 | 71.46 |
| prefetch32-2 | 549 | 999451 | 0 | 114.33 | 224.08 | 284.82 | 419.66 | 135.84 | 511.23 | 95.57 | 106.35 | 0 | 104.84 |
| prefetch32-3 | 527 | 999473 | 0 | 112.59 | 256.46 | 303.09 | 447.38 | 140.41 | 750.70 | 99.92 | 112.45 | 0 | 100.87 |
| small-pool-1 | 396 | 999604 | 0 | 101.77 | 143.44 | 162.85 | 209.30 | 108.06 | 223.85 | 61.63 | 109.15 | 0 | 74.00 |
| small-pool-2 | 559 | 999441 | 0 | 81.03 | 104.46 | 114.23 | 132.40 | 84.12 | 159.47 | 43.90 | 114.57 | 0 | 107.12 |
| small-pool-3 | 544 | 999456 | 0 | 81.65 | 109.13 | 121.20 | 148.08 | 86.00 | 188.13 | 45.58 | 111.99 | 0 | 103.99 |
| sync-1 | 393 | 999607 | 0 | 92.96 | 161.23 | 188.88 | 246.56 | 106.46 | 412.64 | — | 1.41 | 0 | 75.06 |
| sync-2 | 578 | 999422 | 0 | 65.38 | 91.30 | 101.82 | 135.96 | 69.12 | 190.26 | — | 2.22 | 0 | 111.67 |
| sync-3 | 688 | 999312 | 0 | 55.49 | 64.20 | 67.73 | 88.20 | 56.92 | 117.86 | — | 1.99 | 0 | 132.03 |

Resource samples use API, worker and publisher order for CPU (% of one logical CPU) and peak RSS (MiB). ELU is mean API event-loop utilization. Delay is the highest sampled window p99. PG and Redis are mean probe times. Pool and wait are peak sampled API connections and waiters. SQL reads count product-detail queries only.

| Trial | CPU % | RSS | ELU | Delay | PG | Redis | Pool | Wait | SQL reads | Hits % |
|---|---|---|---|---|---|---|---|---|---|---|
| async-1 | 19.1/9.4/6.2 | 102/98/91 | 0.158 | 20.23 | 2.19 | 1.48 | 10 | 0 | 0 | — |
| async-2 | 28.4/12.4/10.9 | 107/100/96 | 0.231 | 15.29 | 2.33 | 1.52 | 10 | 0 | 0 | — |
| async-3 | 31.2/14.9/9.5 | 106/100/95 | 0.237 | 19.46 | 2.03 | 1.32 | 10 | 0 | 0 | — |
| cached-1 | 82.8/0.9/5.8 | 153/87/87 | 0.677 | 18.07 | 2.56 | 1.75 | 10 | 0 | 10 | 99.956 |
| cached-2 | 87.7/0.6/3.6 | 142/86/87 | 0.679 | 23.97 | 2.72 | 1.65 | 10 | 0 | 10 | 99.956 |
| cached-3 | 90.5/0.9/5.2 | 155/87/87 | 0.672 | 21.23 | 2.47 | 1.73 | 10 | 0 | 10 | 99.957 |
| direct-1 | 103.2/0.6/6.4 | 108/87/87 | 0.821 | 17.32 | 2.96 | 2.43 | 10 | 0 | 16212 | — |
| direct-2 | 96.9/0.3/3.9 | 109/86/87 | 0.835 | 24.80 | 2.56 | 1.92 | 10 | 0 | 16353 | — |
| direct-3 | 100.6/0.3/4.3 | 109/87/87 | 0.798 | 22.66 | 2.56 | 1.65 | 10 | 0 | 17299 | — |
| flash-1 | 57.1/7.2/8.2 | 108/93/88 | 0.464 | 17.89 | 1.90 | 1.70 | 16 | 34 | 0 | — |
| flash-2 | 51.3/10.5/9.5 | 108/94/88 | 0.573 | 20.48 | 1.94 | 1.93 | 16 | 34 | 0 | — |
| flash-3 | 63.9/19.0/8.6 | 108/93/89 | 0.525 | 21.30 | 2.77 | 2.50 | 16 | 34 | 0 | — |
| flash-pg-1 | 60.3/11.8/11.8 | 114/93/87 | 0.585 | 22.09 | 2.49 | 1.84 | 16 | 34 | 0 | — |
| flash-pg-2 | 70.5/5.8/11.0 | 115/93/88 | 0.602 | 18.17 | 2.59 | 1.80 | 16 | 34 | 0 | — |
| flash-pg-3 | 75.2/8.6/4.0 | 117/94/88 | 0.573 | 18.15 | 1.91 | 1.30 | 16 | 34 | 0 | — |
| postgres-1 | 15.7/12.1/6.5 | 104/99/93 | 0.147 | 23.87 | 2.32 | 1.51 | 10 | 0 | 0 | — |
| postgres-2 | 22.7/17.6/7.8 | 105/100/94 | 0.190 | 20.36 | 2.30 | 1.43 | 10 | 0 | 0 | — |
| postgres-3 | 24.8/13.4/11.9 | 106/101/97 | 0.221 | 18.76 | 2.31 | 1.43 | 10 | 0 | 0 | — |
| prefetch32-1 | 23.6/14.1/8.1 | 104/100/93 | 0.171 | 20.51 | 2.62 | 1.71 | 10 | 0 | 0 | — |
| prefetch32-2 | 30.6/18.3/10.2 | 106/101/96 | 0.254 | 24.59 | 2.09 | 1.69 | 10 | 0 | 0 | — |
| prefetch32-3 | 32.0/19.0/8.4 | 106/101/96 | 0.247 | 15.56 | 2.09 | 1.35 | 10 | 0 | 0 | — |
| small-pool-1 | 20.3/15.6/9.7 | 104/100/93 | 0.156 | 24.08 | 2.65 | 1.69 | 4 | 6 | 0 | — |
| small-pool-2 | 32.3/20.8/10.8 | 107/100/97 | 0.231 | 16.62 | 2.17 | 1.45 | 4 | 6 | 0 | — |
| small-pool-3 | 30.4/15.6/12.0 | 107/101/98 | 0.229 | 17.02 | 2.27 | 1.62 | 4 | 6 | 0 | — |
| sync-1 | 24.2/0.9/2.4 | 106/86/87 | 0.225 | 19.61 | 2.59 | 1.66 | 10 | 0 | 0 | — |
| sync-2 | 36.8/0.0/3.0 | 121/87/87 | 0.311 | 17.94 | 2.23 | 1.45 | 10 | 0 | 0 | — |
| sync-3 | 42.9/0.6/4.5 | 135/87/87 | 0.341 | 20.14 | 1.98 | 1.37 | 10 | 0 | 0 | — |

## [normal-1797273742498](normal-1797273742498/environment.json)

HTTP throughput excludes setup. Accepted counts and rates exclude stock rejections and replays. Peak covers the lifetime of this API process including warm-up. The pass flag checks thresholds and the SQL balance.

| Trial | Raw k6 | Pass | VUs | Peak | HTTP/s | Accepted | Accepted/s | Stock 409 | Unexpected | Error % | Dropped |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [normal](normal-1797273742498/normal.run.json) | [JSON](normal-1797273742498/normal.k6.json) [log](normal-1797273742498/normal.k6.txt) | true | 10 | 10 | 171.44 | 690 | 34.29 | 0 | 0 | 0.000 | 0 |

Accepted checkout HTTP time, or successful product HTTP time for the read-only cases.

| Trial | p50 | p90 | p95 | p99 | Mean | Max |
|---|---|---|---|---|---|---|
| normal | 19.10 | 30.26 | 34.05 | 53.96 | 21.08 | 91.48 |

Order creation to durable terminal timestamp. Publication is mean creation-to-confirmed-publication time. Drain is the post-load poll time until no open orders remained. Final/s samples confirmed completions during load. Ready excludes in-flight messages.

| Trial | Confirmed | Stock left | Held | p50 | p90 | p95 | p99 | Mean | Max | Publication | Drain | Peak ready | Final/s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| normal | 690 | 999310 | 0 | 69.07 | 85.22 | 92.30 | 104.18 | 70.74 | 137.33 | 28.81 | 1.19 | 0 | 34.09 |

Resource samples use API, worker and publisher order for CPU (% of one logical CPU) and peak RSS (MiB). ELU is mean API event-loop utilization. Delay is the highest sampled window p99. PG and Redis are mean probe times. Pool and wait are peak sampled API connections and waiters. SQL reads count product-detail queries only.

| Trial | CPU % | RSS | ELU | Delay | PG | Redis | Pool | Wait | SQL reads | Hits % |
|---|---|---|---|---|---|---|---|---|---|---|
| normal | 15.9/5.1/4.6 | 132/99/97 | 0.135 | 32.23 | 2.55 | 1.72 | 10 | 0 | 359 | 47.971 |

## [smoke-1797273542215](smoke-1797273542215/environment.json)

HTTP throughput excludes setup. Accepted counts and rates exclude stock rejections and replays. Peak covers the lifetime of this API process including warm-up. The pass flag checks thresholds and the SQL balance.

| Trial | Raw k6 | Pass | VUs | Peak | HTTP/s | Accepted | Accepted/s | Stock 409 | Unexpected | Error % | Dropped |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [smoke](smoke-1797273542215/smoke.run.json) | [JSON](smoke-1797273542215/smoke.k6.json) [log](smoke-1797273542215/smoke.k6.txt) | true | 1 | 1 | 8.83 | 6 | 1.77 | 0 | 0 | 0.000 | 0 |

Accepted checkout HTTP time, or successful product HTTP time for the read-only cases.

| Trial | p50 | p90 | p95 | p99 | Mean | Max |
|---|---|---|---|---|---|---|
| smoke | 21.41 | 34.94 | 41.11 | 46.05 | 23.47 | 47.28 |

Order creation to durable terminal timestamp. Publication is mean creation-to-confirmed-publication time. Drain is the post-load poll time until no open orders remained. Final/s samples confirmed completions during load. Ready excludes in-flight messages.

| Trial | Confirmed | Stock left | Held | p50 | p90 | p95 | p99 | Mean | Max | Publication | Drain | Peak ready | Final/s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| smoke | 6 | 999994 | 0 | 74.57 | 126.64 | 147.89 | 164.89 | 86.48 | 169.15 | 36.02 | 2.05 | 0 | 1.70 |

Resource samples use API, worker and publisher order for CPU (% of one logical CPU) and peak RSS (MiB). ELU is mean API event-loop utilization. Delay is the highest sampled window p99. PG and Redis are mean probe times. Pool and wait are peak sampled API connections and waiters. SQL reads count product-detail queries only.

| Trial | CPU % | RSS | ELU | Delay | PG | Redis | Pool | Wait | SQL reads | Hits % |
|---|---|---|---|---|---|---|---|---|---|---|
| smoke | 1.8/0.9/1.8 | 89/84/84 | 0.023 | 26.02 | 3.32 | 2.30 | 1 | 0 | 6 | 0.000 |

## [soak-1797273833792](soak-1797273833792/environment.json)

HTTP throughput excludes setup. Accepted counts and rates exclude stock rejections and replays. Peak covers the lifetime of this API process including warm-up. The pass flag checks thresholds and the SQL balance.

| Trial | Raw k6 | Pass | VUs | Peak | HTTP/s | Accepted | Accepted/s | Stock 409 | Unexpected | Error % | Dropped |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [soak](soak-1797273833792/soak.run.json) | [JSON](soak-1797273833792/soak.k6.json) [log](soak-1797273833792/soak.k6.txt) | true | 10 | 10 | 170.11 | 4092 | 34.02 | 0 | 0 | 0.000 | 0 |

Accepted checkout HTTP time, or successful product HTTP time for the read-only cases.

| Trial | p50 | p90 | p95 | p99 | Mean | Max |
|---|---|---|---|---|---|---|
| soak | 16.73 | 30.45 | 42.20 | 84.80 | 20.71 | 239.77 |

Order creation to durable terminal timestamp. Publication is mean creation-to-confirmed-publication time. Drain is the post-load poll time until no open orders remained. Final/s samples confirmed completions during load. Ready excludes in-flight messages.

| Trial | Confirmed | Stock left | Held | p50 | p90 | p95 | p99 | Mean | Max | Publication | Drain | Peak ready | Final/s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| soak | 4092 | 995908 | 0 | 72.34 | 93.45 | 104.08 | 160.07 | 75.88 | 334.67 | 31.00 | 3.55 | 0 | 33.97 |

Resource samples use API, worker and publisher order for CPU (% of one logical CPU) and peak RSS (MiB). ELU is mean API event-loop utilization. Delay is the highest sampled window p99. PG and Redis are mean probe times. Pool and wait are peak sampled API connections and waiters. SQL reads count product-detail queries only.

| Trial | CPU % | RSS | ELU | Delay | PG | Redis | Pool | Wait | SQL reads | Hits % |
|---|---|---|---|---|---|---|---|---|---|---|
| soak | 16.6/5.2/4.0 | 136/110/99 | 0.148 | 26.59 | 2.34 | 1.58 | 10 | 0 | 2115 | 48.314 |

## [tune-1797274172529](tune-1797274172529/environment.json)

HTTP throughput excludes setup. Accepted counts and rates exclude stock rejections and replays. Peak covers the lifetime of this API process including warm-up. The pass flag checks thresholds and the SQL balance.

| Trial | Raw k6 | Pass | VUs | Peak | HTTP/s | Accepted | Accepted/s | Stock 409 | Unexpected | Error % | Dropped |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [prefetch16-1](tune-1797274172529/prefetch16-1.run.json) | [JSON](tune-1797274172529/prefetch16-1.k6.json) [log](tune-1797274172529/prefetch16-1.k6.txt) | true | 10 | 10 | 147.25 | 748 | 147.25 | 0 | 0 | 0.000 | 0 |
| [prefetch16-2](tune-1797274172529/prefetch16-2.run.json) | [JSON](tune-1797274172529/prefetch16-2.k6.json) [log](tune-1797274172529/prefetch16-2.k6.txt) | true | 10 | 10 | 142.03 | 720 | 142.03 | 0 | 0 | 0.000 | 0 |
| [prefetch16-3](tune-1797274172529/prefetch16-3.run.json) | [JSON](tune-1797274172529/prefetch16-3.k6.json) [log](tune-1797274172529/prefetch16-3.k6.txt) | true | 10 | 10 | 134.64 | 683 | 134.64 | 0 | 0 | 0.000 | 0 |
| [prefetch8-1](tune-1797274172529/prefetch8-1.run.json) | [JSON](tune-1797274172529/prefetch8-1.k6.json) [log](tune-1797274172529/prefetch8-1.k6.txt) | true | 10 | 10 | 144.79 | 733 | 144.79 | 0 | 0 | 0.000 | 0 |
| [prefetch8-2](tune-1797274172529/prefetch8-2.run.json) | [JSON](tune-1797274172529/prefetch8-2.k6.json) [log](tune-1797274172529/prefetch8-2.k6.txt) | true | 10 | 10 | 149.41 | 756 | 149.41 | 0 | 0 | 0.000 | 0 |
| [prefetch8-3](tune-1797274172529/prefetch8-3.run.json) | [JSON](tune-1797274172529/prefetch8-3.k6.json) [log](tune-1797274172529/prefetch8-3.k6.txt) | true | 10 | 10 | 149.64 | 757 | 149.64 | 0 | 0 | 0.000 | 0 |

Accepted checkout HTTP time, or successful product HTTP time for the read-only cases.

| Trial | p50 | p90 | p95 | p99 | Mean | Max |
|---|---|---|---|---|---|---|
| prefetch16-1 | 50.23 | 131.72 | 170.45 | 251.55 | 67.04 | 537.79 |
| prefetch16-2 | 48.66 | 135.68 | 182.54 | 282.06 | 69.54 | 426.73 |
| prefetch16-3 | 53.34 | 157.34 | 206.38 | 303.65 | 73.39 | 534.31 |
| prefetch8-1 | 50.99 | 137.68 | 184.57 | 271.67 | 68.31 | 392.86 |
| prefetch8-2 | 47.13 | 133.11 | 168.84 | 267.95 | 66.19 | 457.50 |
| prefetch8-3 | 51.97 | 131.17 | 175.29 | 254.67 | 66.10 | 330.99 |

Order creation to durable terminal timestamp. Publication is mean creation-to-confirmed-publication time. Drain is the post-load poll time until no open orders remained. Final/s samples confirmed completions during load. Ready excludes in-flight messages.

| Trial | Confirmed | Stock left | Held | p50 | p90 | p95 | p99 | Mean | Max | Publication | Drain | Peak ready | Final/s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| prefetch16-1 | 748 | 999252 | 0 | 96.87 | 178.98 | 218.85 | 294.69 | 112.93 | 573.31 | 72.02 | 115.04 | 0 | 143.52 |
| prefetch16-2 | 720 | 999280 | 0 | 95.58 | 184.51 | 225.84 | 327.19 | 115.67 | 485.04 | 74.31 | 117.68 | 0 | 138.16 |
| prefetch16-3 | 683 | 999317 | 0 | 99.58 | 203.35 | 249.69 | 360.83 | 120.33 | 577.31 | 78.84 | 110.30 | 0 | 131.08 |
| prefetch8-1 | 733 | 999267 | 0 | 229.32 | 583.30 | 621.51 | 691.82 | 286.81 | 800.04 | 72.56 | 540.64 | 55 | 123.90 |
| prefetch8-2 | 756 | 999244 | 0 | 607.03 | 834.45 | 879.02 | 953.54 | 551.54 | 1048.17 | 70.74 | 903.11 | 92 | 124.10 |
| prefetch8-3 | 757 | 999243 | 0 | 330.77 | 719.44 | 750.35 | 856.61 | 369.54 | 1034.86 | 70.84 | 791.53 | 67 | 125.87 |

Resource samples use API, worker and publisher order for CPU (% of one logical CPU) and peak RSS (MiB). ELU is mean API event-loop utilization. Delay is the highest sampled window p99. PG and Redis are mean probe times. Pool and wait are peak sampled API connections and waiters. SQL reads count product-detail queries only.

| Trial | CPU % | RSS | ELU | Delay | PG | Redis | Pool | Wait | SQL reads | Hits % |
|---|---|---|---|---|---|---|---|---|---|---|
| prefetch16-1 | 36.7/24.4/11.4 | 107/101/97 | 0.284 | 17.70 | 2.61 | 1.64 | 10 | 0 | 0 | — |
| prefetch16-2 | 33.9/26.6/11.5 | 107/101/96 | 0.297 | 16.65 | 3.12 | 1.89 | 10 | 0 | 0 | — |
| prefetch16-3 | 25.9/23.5/7.5 | 106/101/96 | 0.239 | 24.04 | 2.28 | 1.84 | 10 | 0 | 0 | — |
| prefetch8-1 | 33.0/18.3/12.6 | 104/97/95 | 0.271 | 19.73 | 2.53 | 1.62 | 10 | 0 | 0 | — |
| prefetch8-2 | 34.2/14.2/12.7 | 107/100/98 | 0.275 | 16.59 | 2.70 | 1.80 | 10 | 0 | 0 | — |
| prefetch8-3 | 43.3/16.4/8.2 | 107/100/100 | 0.278 | 15.49 | 2.31 | 1.87 | 10 | 0 | 0 | — |

## [verify-1797273996559](verify-1797273996559/environment.json)

HTTP throughput excludes setup. Accepted counts and rates exclude stock rejections and replays. Peak covers the lifetime of this API process including warm-up. The pass flag checks thresholds and the SQL balance.

| Trial | Raw k6 | Pass | VUs | Peak | HTTP/s | Accepted | Accepted/s | Stock 409 | Unexpected | Error % | Dropped |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [async-1](verify-1797273996559/async-1.run.json) | [JSON](verify-1797273996559/async-1.k6.json) [log](verify-1797273996559/async-1.k6.txt) | true | 10 | 10 | 144.93 | 733 | 144.93 | 0 | 0 | 0.000 | 0 |
| [async-2](verify-1797273996559/async-2.run.json) | [JSON](verify-1797273996559/async-2.k6.json) [log](verify-1797273996559/async-2.k6.txt) | true | 10 | 10 | 146.97 | 744 | 146.97 | 0 | 0 | 0.000 | 0 |
| [async-3](verify-1797273996559/async-3.run.json) | [JSON](verify-1797273996559/async-3.k6.json) [log](verify-1797273996559/async-3.k6.txt) | true | 10 | 10 | 139.45 | 711 | 139.45 | 0 | 0 | 0.000 | 0 |
| [client-async-1](verify-1797273996559/client-async-1.run.json) | [JSON](verify-1797273996559/client-async-1.k6.json) [log](verify-1797273996559/client-async-1.k6.txt) | true | 5 | 5 | 300.13 | 233 | 56.95 | 0 | 0 | 0.000 | 0 |
| [client-async-2](verify-1797273996559/client-async-2.run.json) | [JSON](verify-1797273996559/client-async-2.k6.json) [log](verify-1797273996559/client-async-2.k6.txt) | true | 5 | 5 | 286.16 | 216 | 53.15 | 0 | 0 | 0.000 | 0 |
| [client-async-3](verify-1797273996559/client-async-3.run.json) | [JSON](verify-1797273996559/client-async-3.k6.json) [log](verify-1797273996559/client-async-3.k6.txt) | true | 5 | 5 | 281.57 | 214 | 52.21 | 0 | 0 | 0.000 | 0 |
| [client-sync-1](verify-1797273996559/client-sync-1.run.json) | [JSON](verify-1797273996559/client-sync-1.k6.json) [log](verify-1797273996559/client-sync-1.k6.txt) | true | 5 | 5 | 141.36 | 289 | 70.68 | 0 | 0 | 0.000 | 0 |
| [client-sync-2](verify-1797273996559/client-sync-2.run.json) | [JSON](verify-1797273996559/client-sync-2.k6.json) [log](verify-1797273996559/client-sync-2.k6.txt) | true | 5 | 5 | 134.51 | 271 | 67.25 | 0 | 0 | 0.000 | 0 |
| [client-sync-3](verify-1797273996559/client-sync-3.run.json) | [JSON](verify-1797273996559/client-sync-3.k6.json) [log](verify-1797273996559/client-sync-3.k6.txt) | true | 5 | 5 | 135.40 | 276 | 67.70 | 0 | 0 | 0.000 | 0 |
| [flash-1](verify-1797273996559/flash-1.run.json) | [JSON](verify-1797273996559/flash-1.k6.json) [log](verify-1797273996559/flash-1.k6.txt) | true | 50 | 50 | 955.38 | 100 | 95.54 | 900 | 0 | 0.000 | 0 |
| [flash-2](verify-1797273996559/flash-2.run.json) | [JSON](verify-1797273996559/flash-2.k6.json) [log](verify-1797273996559/flash-2.k6.txt) | true | 50 | 50 | 709.80 | 100 | 70.98 | 900 | 0 | 0.000 | 0 |
| [flash-3](verify-1797273996559/flash-3.run.json) | [JSON](verify-1797273996559/flash-3.k6.json) [log](verify-1797273996559/flash-3.k6.txt) | true | 50 | 50 | 924.12 | 100 | 92.41 | 900 | 0 | 0.000 | 0 |
| [sync-1](verify-1797273996559/sync-1.run.json) | [JSON](verify-1797273996559/sync-1.k6.json) [log](verify-1797273996559/sync-1.k6.txt) | true | 10 | 10 | 144.18 | 730 | 144.18 | 0 | 0 | 0.000 | 0 |
| [sync-2](verify-1797273996559/sync-2.run.json) | [JSON](verify-1797273996559/sync-2.k6.json) [log](verify-1797273996559/sync-2.k6.txt) | true | 10 | 10 | 140.08 | 710 | 140.08 | 0 | 0 | 0.000 | 0 |
| [sync-3](verify-1797273996559/sync-3.run.json) | [JSON](verify-1797273996559/sync-3.k6.json) [log](verify-1797273996559/sync-3.k6.txt) | true | 10 | 10 | 141.08 | 715 | 141.08 | 0 | 0 | 0.000 | 0 |

Accepted checkout HTTP time, or successful product HTTP time for the read-only cases.

| Trial | p50 | p90 | p95 | p99 | Mean | Max |
|---|---|---|---|---|---|---|
| async-1 | 51.92 | 135.23 | 171.09 | 280.77 | 68.20 | 442.90 |
| async-2 | 50.50 | 133.25 | 168.09 | 244.88 | 67.26 | 365.90 |
| async-3 | 52.62 | 136.78 | 179.03 | 277.16 | 70.61 | 660.15 |
| client-async-1 | 11.39 | 17.00 | 18.50 | 27.17 | 12.51 | 38.58 |
| client-async-2 | 12.63 | 19.00 | 19.88 | 37.76 | 14.26 | 55.97 |
| client-async-3 | 13.82 | 23.60 | 30.21 | 39.27 | 16.07 | 45.63 |
| client-sync-1 | 67.80 | 75.07 | 77.45 | 84.41 | 67.75 | 86.62 |
| client-sync-2 | 70.52 | 82.36 | 87.42 | 94.05 | 71.23 | 95.56 |
| client-sync-3 | 68.36 | 82.21 | 83.79 | 88.42 | 69.94 | 97.98 |
| flash-1 | 290.52 | 441.60 | 473.51 | 513.88 | 295.85 | 514.73 |
| flash-2 | 371.31 | 616.80 | 666.18 | 720.95 | 400.45 | 805.16 |
| flash-3 | 302.25 | 437.75 | 489.74 | 674.63 | 310.46 | 844.78 |
| sync-1 | 66.67 | 78.24 | 83.33 | 113.20 | 68.58 | 173.80 |
| sync-2 | 67.83 | 83.02 | 88.02 | 95.00 | 70.61 | 131.88 |
| sync-3 | 67.93 | 78.14 | 82.92 | 109.56 | 70.04 | 169.63 |

Client-observed time from submission until a GET first returned CONFIRMED, with 20 ms between polls. This includes the time to acknowledge.

| Trial | p50 | p90 | p95 | p99 | Mean | Max |
|---|---|---|---|---|---|---|
| client-async-1 | 82.00 | 102.00 | 104.00 | 106.68 | 86.91 | 122.00 |
| client-async-2 | 93.00 | 107.00 | 113.25 | 125.70 | 93.34 | 131.00 |
| client-async-3 | 89.00 | 115.70 | 125.05 | 137.48 | 95.27 | 158.00 |
| client-sync-1 | 70.00 | 78.00 | 80.60 | 86.24 | 70.24 | 89.00 |
| client-sync-2 | 73.00 | 86.00 | 92.00 | 97.60 | 74.15 | 99.00 |
| client-sync-3 | 72.00 | 86.00 | 87.25 | 92.00 | 73.07 | 102.00 |

Order creation to durable terminal timestamp. Publication is mean creation-to-confirmed-publication time. Drain is the post-load poll time until no open orders remained. Final/s samples confirmed completions during load. Ready excludes in-flight messages.

| Trial | Confirmed | Stock left | Held | p50 | p90 | p95 | p99 | Mean | Max | Publication | Drain | Peak ready | Final/s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| async-1 | 733 | 999267 | 0 | 254.57 | 683.83 | 733.09 | 806.83 | 329.64 | 1016.74 | 72.58 | 686.34 | 67 | 122.06 |
| async-2 | 744 | 999256 | 0 | 312.44 | 607.13 | 638.17 | 703.82 | 332.50 | 848.72 | 71.54 | 660.04 | 55 | 128.15 |
| async-3 | 711 | 999289 | 0 | 150.05 | 456.79 | 533.12 | 621.48 | 214.23 | 840.92 | 75.66 | 559.69 | 31 | 124.88 |
| client-async-1 | 233 | 999767 | 0 | 61.33 | 73.19 | 76.46 | 83.21 | 62.06 | 87.74 | 19.87 | 2.07 | 0 | 55.70 |
| client-async-2 | 216 | 999784 | 0 | 66.44 | 78.60 | 82.18 | 86.30 | 66.34 | 93.75 | 23.85 | 1.64 | 0 | 51.87 |
| client-async-3 | 214 | 999786 | 0 | 65.46 | 84.49 | 88.92 | 96.37 | 67.89 | 104.10 | 23.65 | 7.08 | 0 | 50.86 |
| client-sync-1 | 289 | 999711 | 0 | 52.69 | 58.80 | 60.64 | 64.86 | 52.72 | 67.65 | — | 3.21 | 0 | 68.96 |
| client-sync-2 | 271 | 999729 | 0 | 53.52 | 62.35 | 65.69 | 71.04 | 54.37 | 74.50 | — | 1.40 | 0 | 65.68 |
| client-sync-3 | 276 | 999724 | 0 | 51.46 | 59.63 | 61.60 | 68.21 | 52.18 | 71.34 | — | 3.17 | 0 | 66.12 |
| flash-1 | 100 | 0 | 0 | 132.11 | 288.88 | 316.23 | 373.47 | 156.97 | 424.84 | 111.66 | 2.36 | 0 | 87.49 |
| flash-2 | 100 | 0 | 0 | 143.50 | 374.00 | 403.71 | 516.88 | 193.68 | 776.08 | 149.98 | 1.79 | 0 | 63.33 |
| flash-3 | 100 | 0 | 0 | 136.18 | 250.24 | 365.02 | 563.64 | 162.16 | 657.00 | 118.76 | 1.74 | 0 | 83.47 |
| sync-1 | 730 | 999270 | 0 | 50.71 | 58.04 | 61.43 | 71.22 | 51.51 | 109.34 | — | 2.10 | 0 | 140.36 |
| sync-2 | 710 | 999290 | 0 | 51.76 | 60.30 | 63.11 | 66.97 | 52.78 | 89.40 | — | 1.79 | 0 | 137.52 |
| sync-3 | 715 | 999285 | 0 | 51.45 | 59.05 | 62.31 | 72.10 | 52.59 | 105.10 | — | 1.96 | 0 | 137.29 |

Resource samples use API, worker and publisher order for CPU (% of one logical CPU) and peak RSS (MiB). ELU is mean API event-loop utilization. Delay is the highest sampled window p99. PG and Redis are mean probe times. Pool and wait are peak sampled API connections and waiters. SQL reads count product-detail queries only.

| Trial | CPU % | RSS | ELU | Delay | PG | Redis | Pool | Wait | SQL reads | Hits % |
|---|---|---|---|---|---|---|---|---|---|---|
| async-1 | 35.2/22.7/12.7 | 104/98/96 | 0.301 | 18.01 | 2.93 | 2.03 | 10 | 0 | 0 | — |
| async-2 | 33.6/21.8/11.5 | 107/100/98 | 0.281 | 18.43 | 2.91 | 1.96 | 10 | 0 | 0 | — |
| async-3 | 29.3/19.8/11.1 | 107/102/97 | 0.291 | 22.79 | 2.39 | 1.81 | 10 | 0 | 0 | — |
| client-async-1 | 28.0/4.1/10.4 | 104/99/93 | 0.204 | 21.73 | 1.91 | 1.44 | 5 | 0 | 0 | — |
| client-async-2 | 29.6/6.4/6.4 | 105/100/92 | 0.242 | 18.58 | 2.55 | 1.46 | 5 | 0 | 0 | — |
| client-async-3 | 29.7/8.2/5.9 | 105/100/93 | 0.257 | 20.04 | 2.81 | 1.72 | 5 | 0 | 0 | — |
| client-sync-1 | 26.5/0.0/4.1 | 104/86/87 | 0.208 | 22.89 | 2.33 | 1.66 | 5 | 0 | 0 | — |
| client-sync-2 | 26.1/0.0/6.0 | 105/87/87 | 0.214 | 25.94 | 2.61 | 2.08 | 5 | 0 | 0 | — |
| client-sync-3 | 34.8/0.0/2.6 | 105/87/88 | 0.268 | 21.50 | 2.20 | 1.58 | 5 | 0 | 0 | — |
| flash-1 | 76.6/21.9/5.5 | 108/96/88 | 0.695 | 19.41 | 2.70 | 2.55 | 16 | 11 | 0 | — |
| flash-2 | 76.1/20.8/11.9 | 108/97/88 | 0.627 | 21.30 | 2.91 | 2.09 | 16 | 34 | 0 | — |
| flash-3 | 76.9/9.2/10.4 | 109/95/88 | 0.645 | 20.46 | 2.19 | 1.60 | 16 | 2 | 0 | — |
| sync-1 | 45.1/0.0/4.5 | 129/86/87 | 0.369 | 15.38 | 2.33 | 1.49 | 10 | 0 | 0 | — |
| sync-2 | 40.8/1.5/3.6 | 128/86/87 | 0.355 | 16.56 | 2.52 | 1.73 | 10 | 0 | 0 | — |
| sync-3 | 42.9/0.6/4.5 | 133/87/87 | 0.348 | 19.04 | 2.11 | 1.49 | 10 | 0 | 0 | — |
