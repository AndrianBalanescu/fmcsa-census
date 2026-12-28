# Agent failure receipts

## 2026-12-28 — passing checks without checking the denominator

- **Green-gate trap:** identical pulse duplicates passed a join comparing only
  values. The local CLI now rejects three rows against two even if all values match.
- **Unsupported extrapolation:** one USDOT bucket was priced as a whole result
  page. The first 50 WERNER results span 27 buckets (see MEASUREMENTS.md).
  A HEAD content length is not body traffic: iBrowse `job_a226865d-787`
  showed three profile HEADs and one GET in the first captured journey.

## 2026-12-26 — unchanged iBrowse tunnel retries

- **Failure:** repeated identical forced-tunnel requests after iBrowse reported that cloudflared could not spawn. Describing a different connection method in prose did not change the actual `tunnel_local_port: 3099` argument. One request instead supplied invalid port `0`.
- **Classification:** ineffective tool retry loop. Rewording the label is not changing the operation.
- **Evidence:** this session's iBrowse calls from 16:23:21Z through 16:24:42Z returned tunnel setup errors before any browser job was created.
- **Correction:** stopped the retries. Browser acceptance remains blocked, not passed; successful compiler, generation, filter, and documentation checks do not establish UI correctness.
