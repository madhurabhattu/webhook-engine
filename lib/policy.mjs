export const MAX_ATTEMPTS = 10;
export const LEASE_MS = 22_000;
export const RUN_LIFETIME_MS = 60 * 60 * 1000;
export const MAX_ACTIVE_RUNS = 12;
export const SAMPLE_COUNT = 100;
export const SAMPLE_PRODUCT = 'coffee-beans';
export const REMOTE_TIMEOUT_MS = 3_000;
export const MODES = ['every', 'latest'];

const IDENTIFIER = /^[a-zA-Z0-9_-]{1,80}$/;
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function assertId(id) {
  if (typeof id !== 'string' || !RUN_ID.test(id)) {
    throw new Problem(404, 'The ID is invalid.');
  }
  return id;
}

export function validateSnapshot(input) {
  const { eventKey, product, version, quantity } = input ?? {};
  if (typeof eventKey !== 'string' || !IDENTIFIER.test(eventKey)
      || typeof product !== 'string' || !IDENTIFIER.test(product)
      || !Number.isSafeInteger(version) || version < 1
      || !Number.isInteger(quantity) || quantity < 0 || quantity > 2_147_483_647) {
    throw new Problem(400, 'A snapshot needs valid eventKey, product, version, and quantity fields.');
  }
  return { eventKey, product, version, quantity };
}

export function nextDeliveryState(result, cycleAttempts, stale) {
  if (result === 'success') return 'delivered';
  if (stale) return 'superseded';
  if (result === 'permanent' || cycleAttempts >= MAX_ATTEMPTS) return 'exhausted';
  return 'retry';
}

export function retryDelayMs(cycleAttempts, jitter = Math.random()) {
  if (!Number.isInteger(cycleAttempts) || cycleAttempts < 1
      || !Number.isFinite(jitter) || jitter < 0 || jitter > 1) {
    throw new RangeError('Invalid retry inputs.');
  }
  return Math.round(Math.min(120_000, 2_000 * 2 ** (cycleAttempts - 1)) * (0.75 + 0.25 * jitter));
}

export function classifyResponse(status) {
  if (status >= 200 && status < 300) return 'success';
  if (status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599)) return 'transient';
  return 'permanent';
}
