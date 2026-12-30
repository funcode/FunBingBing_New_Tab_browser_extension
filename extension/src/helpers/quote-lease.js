import {
  canBypassWithReconnect,
  hasUnusedReconnectBypass,
  isRetryEligible,
  recordFailure,
  recordReconnectBypass
} from './retry.js';

export const QUOTE_SCRAPE_LEASE_MS = 60 * 1000;

const QUOTE_RETRY_MINUTES = [1, 3, 5, 10, 15];

export function nextQuoteRetry(retry, now) {
  const retryLevel = Math.min((retry?.retryLevel || 0) + 1, QUOTE_RETRY_MINUTES.length);
  return { retryLevel, nextRetryAt: now + QUOTE_RETRY_MINUTES[retryLevel - 1] * 60_000 };
}

function hasActiveLease(state, now) {
  return Boolean(state?.token) && now < state.leaseUntil;
}

export function grantQuoteLease(stored, date, now, generateToken, reconnectTime = 0) {
  if (stored?.date === date && hasActiveLease(stored, now)) {
    return { granted: false };
  }
  let retry = stored?.retries?.[date];
  if (!isRetryEligible(retry, now) && !hasUnusedReconnectBypass(retry)) {
    if (!reconnectTime || !canBypassWithReconnect(retry, now, reconnectTime)) {
      return { granted: false };
    }
    retry = recordReconnectBypass(retry, reconnectTime);
  }
  const retries = retry ? { [date]: retry } : {};
  return {
    granted: true,
    state: { date, token: generateToken(), leaseUntil: now + QUOTE_SCRAPE_LEASE_MS, retries }
  };
}

export function isValidQuoteSubmission(state, { date, token }, now) {
  return hasActiveLease(state, now) && state.date === date && state.token === token;
}

export function recordQuoteAttempt(state, result, now) {
  const { date } = state;
  const retries = {};
  const retry = state.retries?.[date];
  if (result === 'failed') {
    retries[date] = recordFailure(retry?.blankCaption ? {} : retry ?? {}, now);
  } else if (result === 'blank') {
    retries[date] = {
      ...nextQuoteRetry(retry?.blankCaption ? retry : null, now),
      blankCaption: true,
      attemptedAt: now,
      lastReconnectBypassAt: retry?.lastReconnectBypassAt || 0
    };
  }
  return { date, token: '', leaseUntil: 0, retries };
}
