import { addDays, getZhCnTargetDate } from '../helpers/date.js';
import {
  grantQuoteLease,
  isValidQuoteSubmission,
  nextQuoteRetry,
  recordQuoteAttempt
} from '../helpers/quote-lease.js';
import { validateUrlSetting } from '../helpers/migration.js';
import { canBypassWithReconnect, isRetryEligible, recordReconnectBypass } from '../helpers/retry.js';
import { getNavigableDates } from '../helpers/retention.js';
import { STORAGE_KEYS } from './storage-keys.js';

export const QUOTE_SLOTS = 8;
const REMOTE_MAX_BYTES = 64 * 1024;

function quoteLink(link, source) {
  if (typeof link === 'string' && link.startsWith('/search')) {
    return `https://cn.bing.com${link}`;
  }
  return source ? `https://cn.bing.com/search?q=${encodeURIComponent(source)}&form=BTQUOT` : '';
}

/**
 * A quote is a text string with optional source and caption strings. Links
 * are kept only as Bing search paths; otherwise they are derived from the
 * source. Pages render every field as text.
 *
 * @returns {{text: string, source: string, caption: string, link: string}|null}
 */
export function normalizeQuote(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const { text, source = '', caption = '', link } = raw;
  if (typeof text !== 'string' || typeof source !== 'string' || typeof caption !== 'string') {
    return null;
  }
  const cleaned = text.trim().replace(/^["'“”‘’]+/, '').replace(/["'“”‘’]+$/, '').trim();
  if (!cleaned || /[\uD800-\uDFFF]/u.test(source)) {
    return null;
  }
  return { text: cleaned, source: source.trim(), caption: caption.trim(), link: quoteLink(link, source.trim()) };
}

function sameIdentity(a, b) {
  return a?.text === b.text && a.source === b.source;
}

function mergeCaption(feed, other) {
  return !feed.caption && other?.caption && sameIdentity(other, feed) ? { ...feed, caption: other.caption } : feed;
}

function scrapeResult(quote, scraped) {
  if (!scraped?.source || !sameIdentity(quote, scraped)) {
    return 'failed';
  }
  return scraped.caption ? 'complete' : 'blank';
}

function reconcileAttempts(quote, attempts, lease) {
  let corrected = attempts[0].lease;
  for (const { scraped, time, nextReconnectAt } of attempts) {
    corrected = recordQuoteAttempt(corrected, scrapeResult(quote, scraped), time);
    quote = mergeCaption(quote, scraped);
    if (quote.caption) {
      return { quote, lease: corrected };
    }
    const retry = corrected.retries[corrected.date];
    if (nextReconnectAt && canBypassWithReconnect(retry, nextReconnectAt, nextReconnectAt)) {
      corrected.retries[corrected.date] = recordReconnectBypass(retry, nextReconnectAt);
    }
  }
  return { quote, lease: { ...lease, retries: corrected.retries } };
}

function updateQuote(quotes, date, quote) {
  const cached = quotes[date];
  if (sameIdentity(cached, quote) && cached.caption === quote.caption && cached.link === quote.link) {
    return false;
  }
  quotes[date] = quote;
  return true;
}

function recentDates(today) {
  return Array.from({ length: QUOTE_SLOTS }, (_, i) => addDays(today, -i));
}

export function pruneQuotes(quotes, today, navigable = []) {
  const recent = today ? recentDates(today) : [];
  const priority = new Set([...recent, ...navigable].filter(day => quotes[day]));
  const dates = new Set([...priority, ...Object.keys(quotes).sort().reverse()]);
  for (const day of [...dates].slice(Math.max(QUOTE_SLOTS, priority.size))) {
    delete quotes[day];
  }
}

async function readBounded(response, limit) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return text + decoder.decode();
    }
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Quote feed response exceeds 64 KiB');
    }
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * @param {Object} deps
 * @param {{read: Function}} deps.catalogService
 * @param {{get: Function, set: Function}} deps.storage - chrome.storage.local-shaped area
 * @param {{get: Function}} deps.syncStorage - chrome.storage.sync-shaped area holding `qotd_url`
 * @param {typeof fetch} deps.fetch
 * @param {() => string} deps.generateToken - Called only for a granted lease
 * @param {() => number} [deps.now]
 * @param {() => string} [deps.getTargetDate]
 * @param {(message: Object) => void} [deps.broadcast]
 * @param {{warn: Function}} [deps.log]
 */
export function createQuoteService({
  catalogService,
  storage,
  syncStorage,
  fetch: fetchImpl,
  generateToken,
  now = Date.now,
  getTargetDate = getZhCnTargetDate,
  broadcast = () => {},
  log = console
}) {
  // Lease grants and quote commits run one at a time against fresh reads.
  let chain = Promise.resolve();
  let inFlight;

  function serialize(task) {
    const run = chain.then(task);
    chain = run.catch(() => {});
    return run;
  }

  async function readDates() {
    const { catalog } = await catalogService.read();
    return getNavigableDates(catalog, catalog.refreshState.date);
  }

  async function readQuoteState() {
    const stored = await storage.get([STORAGE_KEYS.quoteState, STORAGE_KEYS.quoteLease]);
    const storedState = stored[STORAGE_KEYS.quoteState];
    const state = storedState && typeof storedState === 'object' ? storedState : {};
    if (!state.quotes || typeof state.quotes !== 'object') {
      state.quotes = {};
    }
    return { state, lease: stored[STORAGE_KEYS.quoteLease] };
  }

  function prune() {
    return serialize(async () => {
      const { state } = await readQuoteState();
      const count = Object.keys(state.quotes).length;
      if (count <= QUOTE_SLOTS) {
        return;
      }
      const dates = await readDates();
      pruneQuotes(state.quotes, getTargetDate(), dates);
      if (Object.keys(state.quotes).length < count) {
        await storage.set({ [STORAGE_KEYS.quoteState]: state });
      }
    });
  }

  async function commit(state, lease, updatedDates) {
    const writes = {};
    if (state) {
      writes[STORAGE_KEYS.quoteState] = state;
    }
    if (lease) {
      writes[STORAGE_KEYS.quoteLease] = lease;
    }
    await storage.set(writes);
    if (updatedDates.length) {
      broadcast({ type: 'quotesUpdated', updatedDates });
    }
    return { ok: true, updatedDates };
  }

  function requestLease({ reconnect = false } = {}) {
    return serialize(async () => {
      const { state, lease } = await readQuoteState();
      const date = getTargetDate();
      const cached = normalizeQuote(state.quotes[date]);
      if (cached?.source && cached.caption) {
        if (reconnect && inFlight?.date === date && inFlight.attempts.length) {
          inFlight.deniedReconnectAt ??= now();
        }
        return { granted: false };
      }
      const time = now();
      const grant = grantQuoteLease(lease, date, time, generateToken, reconnect ? time : 0);
      if (!grant.granted) {
        return { granted: false };
      }
      await storage.set({ [STORAGE_KEYS.quoteLease]: grant.state });
      if (reconnect && inFlight?.date === date && inFlight.attempts.length) {
        inFlight.attempts.at(-1).nextReconnectAt ??= time;
      }
      return { granted: true, date, token: grant.state.token, scrape: true };
    });
  }

  function submit({ date, token, quote }) {
    return serialize(async () => {
      const { state, lease } = await readQuoteState();
      const dates = Object.keys(state.quotes).length >= QUOTE_SLOTS ? await readDates() : [];
      const time = now();
      if (date !== getTargetDate() || !isValidQuoteSubmission(lease, { date, token }, time)) {
        return { ok: false, rejected: true };
      }
      const scraped = normalizeQuote(quote);
      const partial = state.remotePartialDate === date ? state.quotes[date] : null;
      const merged = partial ? mergeCaption(partial, scraped) : scraped;
      const result = scrapeResult(merged, scraped);
      const updatedDates = [];
      if (result !== 'failed' && updateQuote(state.quotes, date, merged)) {
        updatedDates.push(date);
        pruneQuotes(state.quotes, date, dates);
      }
      const released = recordQuoteAttempt(lease, result, time);
      const response = await commit(updatedDates.length ? state : null, released, updatedDates);
      if (inFlight?.date === date) {
        inFlight.attempts.push({ lease, scraped, time });
      }
      return response;
    });
  }

  async function fetchRemote(url) {
    try {
      const response = await fetchImpl(url, { credentials: 'omit', cache: 'no-store', redirect: 'error' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = JSON.parse(await readBounded(response, REMOTE_MAX_BYTES));
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('Quote feed payload is not an object');
      }
      return payload;
    } catch (error) {
      log.warn('[quotes] Quote feed failed', error);
      return null;
    }
  }

  async function syncDate(request) {
    const { date } = request;
    const { qotd_url: url } = await syncStorage.get('qotd_url');
    const skipped = { ok: true, updatedDates: [] };
    if (!validateUrlSetting(url)) {
      return skipped;
    }
    const { state } = await serialize(readQuoteState);
    const retry = state.remoteRetry;
    if (state.remoteVerifiedDate === date ||
        (retry?.date === date && now() < retry.nextRetryAt && !(request.reconnect && retry.retryLevel > 0))) {
      return skipped;
    }

    const remote = await fetchRemote(url);
    if (!remote && inFlight === request) {
      inFlight = null;
    }
    return serialize(async () => {
      const { state, lease } = await readQuoteState();
      const dates = remote ? await readDates() : [];
      const settings = await syncStorage.get('qotd_url');
      if (date !== getTargetDate() || url !== settings.qotd_url) {
        return skipped;
      }
      if (!remote) {
        const retry = state.remoteRetry?.date === date ? state.remoteRetry : null;
        state.remoteRetry = { date, ...nextQuoteRetry(retry, now()) };
        await storage.set({ [STORAGE_KEYS.quoteState]: state });
        return { ok: false, updatedDates: [] };
      }

      const recent = recentDates(date);
      const updatedDates = [];
      let updatedLease;
      let repairCaption = false;
      for (const day of new Set([...recent, ...dates])) {
        let quote = normalizeQuote(remote[day]);
        const cached = normalizeQuote(state.quotes[day]);
        if (day > date || !quote || (!quote.source && (day === date || cached?.source))) {
          continue;
        }
        if (day === date) {
          if (quote.caption) {
            state.remoteVerifiedDate = date;
            delete state.remotePartialDate;
          } else {
            state.remotePartialDate = date;
          }
        }
        if (day === date && !quote.caption && request.attempts.length) {
          ({ quote, lease: updatedLease } = reconcileAttempts(quote, request.attempts, lease));
          const reconnectAt = request.deniedReconnectAt;
          if (!quote.caption && reconnectAt) {
            const retry = updatedLease.retries[date];
            if (canBypassWithReconnect(retry, reconnectAt, reconnectAt)) {
              retry.nextRetryAt = reconnectAt;
              updatedLease.retries[date] = recordReconnectBypass(retry, reconnectAt);
            }
            repairCaption = isRetryEligible(retry, now());
          }
        } else {
          quote = mergeCaption(quote, cached);
          if (day === date && quote.caption && lease?.date === date) {
            updatedLease = recordQuoteAttempt(lease, 'complete', now());
          } else if (day === date && !quote.caption && cached?.source && cached.caption) {
            repairCaption = true;
          }
        }
        if (updateQuote(state.quotes, day, quote)) {
          updatedDates.push(day);
        }
      }
      if (state.remoteVerifiedDate === date) {
        delete state.remoteRetry;
      } else {
        state.remoteRetry = { date, retryLevel: 0, nextRetryAt: now() + 30 * 60_000 };
      }
      pruneQuotes(state.quotes, date, dates);
      const response = await commit(state, updatedLease, updatedDates.filter(day => state.quotes[day]));
      return repairCaption ? { ...response, repairCaption } : response;
    });
  }

  function syncRemote({ reconnect = false } = {}) {
    const date = getTargetDate();
    if (inFlight?.date !== date) {
      const request = { date, reconnect, attempts: [] };
      request.task = syncDate(request).finally(() => {
        if (inFlight === request) {
          inFlight = null;
        }
      });
      inFlight = request;
    } else if (reconnect) {
      inFlight.reconnect = true;
    }
    return inFlight.task;
  }

  return { requestLease, submit, syncRemote, prune };
}
