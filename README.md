# Webhook Engine

A demo of webhook delivery during an outage. Queue the same 100 inventory snapshots in two modes, recover the receiver, and compare the ledger, HTTP attempts, and final receiver state.

## Run locally

Use Node.js 24. Run `npm start` and open the URL shown in the terminal. The local SQLite demo uses Node built-ins. Set `POSTGRES_URL` and install the dependencies when using the PostgreSQL driver.

Run `npm test` for the local test suite. With a disposable PostgreSQL database configured, install dependencies and run `npm run migrate` followed by `npm run test:postgres`. In a second terminal, run `npm run smoke -- http://127.0.0.1:3000` against the running app. Change the origin if you configured another port. The smoke script runs the outage comparison, injects a late version, and checks isolation with a second run.

## Demo walkthrough

1. Create a run, pause its receiver, and queue 100 snapshots.
2. Resume the receiver and watch the deliveries settle. Compare successful deliveries, superseded deliveries, and receiver version in the two modes.
3. Use the late-arrival control to inject version 99 after version 100. Check the receipt timeline and current receiver state.

A complete snapshot carries the quantity at its version. Latest mode applies to that type of payload. A delta such as “subtract five” requires independent delivery because later deltas depend on earlier events.

## Architecture

```mermaid
flowchart LR
  Dashboard --> API
  API --> PostgreSQL
  API --> Queue["Vercel Queues"]
  Queue --> Worker
  Worker --> PostgreSQL
  Worker --> Receiver
  Receiver --> PostgreSQL
```

The ledger is authoritative for pending work and attempt history. A worker claims a short lease and commits the claim before sending HTTP. An acknowledgement completes the lease if its token remains current. Recovery can repeat an ambiguous delivery. The receiver stores a receipt for each delivery and updates the stock count only when its version advances.

## Deployment

Use one Vercel project for the dashboard, API, synthetic receiver, and queue consumer. Connect a PostgreSQL database through the Vercel Marketplace and apply the schema with `npm run migrate` using the intended environment's connection string. Production and preview should use separate database credentials. Configure the environment entries in `.env.example` in the corresponding Vercel environments. Verify the actual queue trigger and receiver origin on the deployed build, then run the smoke script against that URL. Start with synthetic data.

## Interview walkthrough

- Explain why an HTTP timeout is ambiguous when the receiver might already have committed.
- Show where the worker claims ownership and where the lease token fences a stale worker.
- Trace how version 100 supersedes queued version 99 while a delayed in-flight version can still reach the receiver.
- Defend the measured comparison by distinguishing HTTP attempts, successful delivery identities, and receiver state.
