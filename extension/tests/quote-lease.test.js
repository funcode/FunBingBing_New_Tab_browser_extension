import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  QUOTE_SCRAPE_LEASE_MS,
  grantQuoteLease,
  isValidQuoteSubmission,
  recordQuoteAttempt
} from '../src/helpers/quote-lease.js';

const DATE = '20261015';
const OLDER = '20261014';
const MINUTE = 60 * 1000;

// Deterministic token generator that records how often it was called.
function tokens() {
  let count = 0;
  const generate = () => `token-${++count}`;
  generate.calls = () => count;
  return generate;
}

const backingOff = (fields = {}) => ({ retryLevel: 1, nextRetryAt: 5000, attemptedAt: 1000, lastReconnectBypassAt: 0, ...fields });
const released = retries => ({ date: DATE, token: '', leaseUntil: 0, retries });

describe('Quote lease helpers', () => {
  describe('grantQuoteLease', () => {
    it('grants a 60-second lease with a generated token when none exists', () => {
      const generate = tokens();
      const { granted, state } = grantQuoteLease(null, DATE, 1000, generate);

      assert.strictEqual(granted, true);
      assert.deepStrictEqual(state, { date: DATE, token: 'token-1', leaseUntil: 1000 + QUOTE_SCRAPE_LEASE_MS, retries: {} });
      assert.strictEqual(QUOTE_SCRAPE_LEASE_MS, 60 * 1000);
    });

    it('denies a lease while another is active, without generating a token', () => {
      const generate = tokens();
      const active = grantQuoteLease(null, DATE, 1000, generate).state;

      const denied = grantQuoteLease(active, DATE, 1000 + QUOTE_SCRAPE_LEASE_MS - 1, generate);

      assert.strictEqual(denied.granted, false);
      assert.strictEqual(generate.calls(), 1);
    });

    it('replaces an expired lease with a new token', () => {
      const generate = tokens();
      const expired = grantQuoteLease(null, DATE, 1000, generate).state;

      const { granted, state } = grantQuoteLease(expired, DATE, 1000 + QUOTE_SCRAPE_LEASE_MS, generate);

      assert.strictEqual(granted, true);
      assert.strictEqual(state.token, 'token-2');
    });

    it('denies a lease until a missing date leaves its own backoff window', () => {
      const generate = tokens();
      const stored = released({ [DATE]: backingOff() });

      assert.strictEqual(grantQuoteLease(stored, DATE, 4999, generate).granted, false);
      assert.strictEqual(generate.calls(), 0);
      const { granted, state } = grantQuoteLease(stored, DATE, 5000, generate);
      assert.strictEqual(granted, true);
      assert.strictEqual(state.retries[DATE].retryLevel, 1, 'a grant keeps the retry level');
    });

    it("discards the previous day's active lease and retries at midnight", () => {
      const generate = tokens();
      const held = grantQuoteLease(null, OLDER, 1000, generate).state;
      held.retries = { [OLDER]: backingOff() };
      const { granted, state } = grantQuoteLease(held, DATE, 2000, generate);
      assert.strictEqual(granted, true);
      assert.strictEqual(state.token, 'token-2');
      assert.deepStrictEqual(state.retries, {});
    });

    it('lets one reconnect bypass each backoff window, keeping the level', () => {
      const generate = tokens();
      const stored = released({ [DATE]: backingOff({ retryLevel: 2, nextRetryAt: 500_000 }) });

      const { granted, state } = grantQuoteLease(stored, DATE, 2000, generate, 2000);

      assert.strictEqual(granted, true);
      assert.deepStrictEqual(state.retries[DATE], backingOff({ retryLevel: 2, nextRetryAt: 500_000, lastReconnectBypassAt: 2000 }));
      // A duplicate reconnect signal while the bypassed lease is held grants nothing.
      assert.strictEqual(grantQuoteLease(state, DATE, 3000, generate, 3000).granted, false);
      // The failed bypassed attempt opens a new window at the next level.
      const failed = recordQuoteAttempt(state, 'failed', 4000);
      assert.strictEqual(failed.retries[DATE].retryLevel, 3);
      assert.strictEqual(grantQuoteLease(failed, DATE, 4001, generate).granted, false);
      assert.strictEqual(grantQuoteLease(failed, DATE, 4002, generate, 4002).granted, true);
    });

    it('keeps an unused reconnect bypass until its attempt records a result', () => {
      const generate = tokens();
      const bypassed = grantQuoteLease(released({ [DATE]: backingOff({ nextRetryAt: 500_000 }) }), DATE, 2000, generate, 2000).state;

      // The holder never submitted; its lease expired inside the same window.
      const { granted, state } = grantQuoteLease(bypassed, DATE, 2000 + QUOTE_SCRAPE_LEASE_MS, generate);

      assert.strictEqual(granted, true);
      assert.strictEqual(state.retries[DATE].lastReconnectBypassAt, 2000);
    });
  });

  describe('isValidQuoteSubmission', () => {
    const lease = { date: DATE, token: 'held', leaseUntil: 2000, retries: {} };

    it('accepts the matching token and date before leaseUntil', () => {
      assert.strictEqual(isValidQuoteSubmission(lease, { date: DATE, token: 'held' }, 1999), true);
    });

    it('rejects a replaced token, another date, an expired lease or no lease', () => {
      assert.strictEqual(isValidQuoteSubmission(lease, { date: DATE, token: 'old' }, 1000), false);
      assert.strictEqual(isValidQuoteSubmission(lease, { date: '20261014', token: 'held' }, 1000), false);
      assert.strictEqual(isValidQuoteSubmission(lease, { date: DATE, token: 'held' }, 2000), false);
      assert.strictEqual(isValidQuoteSubmission(null, { date: DATE, token: 'held' }, 1000), false);
      assert.strictEqual(isValidQuoteSubmission({ ...lease, token: '' }, { date: DATE, token: '' }, 1000), false);
    });
  });

  describe('recordQuoteAttempt', () => {
    it('clears the lease and retries when a caption arrives', () => {
      const lease = { date: DATE, token: 'held', leaseUntil: 2000, retries: { [DATE]: backingOff() } };
      assert.deepStrictEqual(recordQuoteAttempt(lease, 'complete', 1000), released({}));
    });

    for (const [result, delays] of [['failed', [1, 3, 5, 5]], ['blank', [1, 3, 5, 10, 15, 15]]]) {
      it(`backs off ${result} attempts for ${delays.join(', ')} minutes`, () => {
        let state = released({});
        let time = 1000;
        for (const delay of delays) {
          const grant = grantQuoteLease(state, DATE, time, tokens());
          assert.strictEqual(grant.granted, true);
          state = recordQuoteAttempt(grant.state, result, time);
          assert.strictEqual(state.token, '');
          assert.strictEqual(state.leaseUntil, 0);
          time += delay * MINUTE;
          assert.strictEqual(state.retries[DATE].nextRetryAt, time);
          assert.strictEqual(grantQuoteLease(state, DATE, time - 1, tokens()).granted, false);
        }
      });
    }
  });
});
