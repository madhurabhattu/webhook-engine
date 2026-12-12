# Verification

## Measured comparison

Run `node --test test/integration.test.mjs`. The test uses the real SQLite store, the shared runs and receiver handlers with web-standard requests, and the same worker logic used by the Vercel queue consumer. It uses an in-process HTTP adapter and synthetic inventory data. The executed runtime was Node 26.0.0 on an Apple Silicon Mac.

| Metric | Every update | Latest state |
|---|---:|---:|
| Snapshots accepted | 100 | 100 |
| Successful deliveries and attempts after resume | 100 | 1 |
| Superseded snapshots | 0 | 99 |
| Final version | 100 | 100 |
| Final quantity | 100 | 100 |

The receiver preserved version 100 after a labeled simulated late receipt of version 99. A second run started with zero deliveries. The lease test applied the first receipt, advanced the clock beyond the abandoned lease, rejected the old claim token and confirmed that a repeated delivery retained the first receipt timestamp. This is a deterministic behavior comparison for a single product, rather than a throughput measurement.

## Checks and remaining evidence

- `npm test` passed the local suite.
- Two independent reviewers checked backend behavior and the fresh-checkout workflow. Both found a test that assumed an ordering among randomly generated IDs. The corrected test exhausts the relevant claim batches. Backend QA also identified a missing expiry check in receipt handling. Receipt handling now enforces the same run lifetime as the API.
- `npm run test:postgres` discovers the concurrency suite. It skips when the database URL is unavailable. CI includes real PostgreSQL and a socket-based smoke run.
- The workspace blocks local socket creation with EPERM. The dashboard checks inspect markup, source, and responsive styles. Interactive browser verification is pending.
- npm registry DNS resolution failed, and the Vercel Queue package was unavailable offline. A verified npm lockfile and cloud runtime checks are pending.
- On Vercel, apply the schema to the corresponding database before invoking the functions. Hosted queue triggers and authorization still require live verification in the target project.
