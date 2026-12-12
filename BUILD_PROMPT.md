# Webhook Engine build and verification brief

Use CONTRACT.md for current interfaces. The requested deployment target is Vercel Hobby. The active implementation uses Node.js, Vercel Functions and Vercel Queues. Keep the delivery ledger, lease ownership, and receiver receipts in PostgreSQL. Use the SQLite runtime for quick local demos and portable tests. Verify the PostgreSQL implementation independently.

The dashboard runs a controlled outage with 100 versioned inventory snapshots per strategy. Both strategies should reach the same final version and quantity. Every-update delivery should send 100 distinct snapshots. Latest-state delivery should send one snapshot and preserve the other 99 records as superseded. Expose a visibly labeled late-arrival simulation that reaches the receiver with version 99 after version 100. The receiver must preserve version 100.

Store logical event identity separately from attempt identity. Accept duplicates with the same payload idempotently and reject conflicting reuses. Make snapshot supersession transactional. Claim work with a bounded lease and fence outcome writes using its token. Send HTTP outside the claim transaction. Recover expired leases and preserve ambiguous attempts. Acknowledge receipts and update receiver state together. Keep retries and manual replay bounded. Make Vercel queue callbacks safe to redeliver and make lost or delayed wake-ups recoverable.

Use a fixed, authenticated synthetic receiver for public requests. Scope data to individual demo runs and use bounded test fixtures. Use protected environment variables. Confirm that the provisioned provider, plan and app settings are appropriate before any paid or external action.

Sol coordinates parallel ownership and integration. Use low-effort coding agents where available and give each agent an exclusive file scope. After integration, have independent agents run backend failure scenarios and fresh-checkout browser checks. Reproduce and repair verified issues and record evidence for each check.

Record measured outcomes separately from expectations. Include SQLite, PostgreSQL, browser, and hosted checks in the final verification report. Include exact commands and distinguish failures, skipped checks, and unexecuted tests. Publish only within the user's authorization and after verifying the target. Return a source archive with WEBHOOK ENGINE as the top-level directory if Downloads remains outside the writable workspace.
