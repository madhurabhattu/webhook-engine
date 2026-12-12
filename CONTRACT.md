# Webhook Engine contract

JSON routes use one Vercel function at /api/runs to avoid framework routing requirements.
- POST /api/runs with {} creates a run.
- GET /api/runs?id=RUN reads a run.
- POST /api/runs with {id,action} mutates a run. Actions are pause, seed, resume, late, replay, enqueue and kick. Replay passes deliveryId. Enqueue passes mode and snapshot and requires the operator credential. kick only requests work for an existing run.
- Every successful route returns the run view directly. Errors return {error:"User-facing message"} and an appropriate status. A post-commit wake-up problem may return the saved view with wakePending:true.
- /api/receiver and /api/consumer are internal infrastructure.

Run view:
{id,online,seeded,recoveredMs,modes:{every:ModeView,latest:ModeView},deliveries:DeliveryView[],attempts:AttemptView[]}
ModeView {accepted,delivered,superseded,exhausted,pending,attempts,attemptsAfterResume,receiverVersion,receiverQuantity}. Counters are numbers, absent receiver values are null.
DeliveryView {id,mode,eventKey,product,version,quantity,state,cycleAttempts,supersedingVersion,receivedMs,simulated}. States from db/schema.sql. Nullable version/receipt fields. Boolean simulated.
AttemptView {id,deliveryId,mode,version,startedMs,finishedMs,result,statusCode}. Nullable unfinished fields. Result values from db/schema.sql.

Storage contract, lib/store.mjs exports createStore(database). The store provides createRun(now) -> id, view(id,now) -> run view, setOnline(id,online,now), seed(id,now), late(id,now), replay(id,deliveryId,now), enqueue(id,mode,snapshot,now) -> delivery id, claim(id,now,limit) -> claim array, settle(claim,result,statusCode,now,jitter?) -> boolean, recover(id,now) -> number, nextWake(id,now) -> timestamp or null, receive(deliveryId,snapshot,now) -> void. now is Unix time in milliseconds. Claim {id,runId,mode,token,snapshot:{eventKey,product,version,quantity}}. Use Problem from policy.mjs for expected errors. All database operations are async. The store may additionally expose listDueRunIds(now,limit) for reconciliation. Workers process real HTTP delivery with a fixed endpoint. The late control inserts a labeled simulated receipt.
