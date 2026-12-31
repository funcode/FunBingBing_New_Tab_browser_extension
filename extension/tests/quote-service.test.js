import { describe, it } from 'node:test';
import assert from 'node:assert';
import { addDays } from '../src/helpers/date.js';
import { createEmptyCatalog } from '../src/worker/catalog.js';
import { createCatalogService } from '../src/worker/catalog-service.js';
import { createQuoteService } from '../src/worker/quote-service.js';
import { STORAGE_KEYS } from '../src/worker/storage-keys.js';

const TARGET = '20261015';
const YESTERDAY = addDays(TARGET, -1);
const TOMORROW = addDays(TARGET, 1);
const MINUTE = 60 * 1000;
const START = 1_000_000;
const FEED_URL = 'https://quotes.example/qotd.json';
const quiet = { warn() {} };

const quoteOf = (date, caption = `Caption ${date}`) => ({
  text: `Quote ${date}`,
  source: `Author ${date}`,
  caption,
  link: `https://cn.bing.com/search?q=${encodeURIComponent(`Author ${date}`)}&form=BTQUOT`
});

function catalogOf(dates) {
  const catalog = createEmptyCatalog();
  catalog.refreshState.date = TARGET;
  for (const date of dates) {
    catalog.entries[date] = { date, imageId: `OHR.Day${date}_ZH-CN1` };
  }
  return catalog;
}

function makeStorage(initial) {
  const data = structuredClone(initial);
  const writtenKeys = new Set();
  return {
    data,
    writtenKeys,
    async get(key) {
      const keys = Array.isArray(key) ? key : [key];
      return Object.fromEntries(keys.filter(k => k in data).map(k => [k, structuredClone(data[k])]));
    },
    async set(items) {
      Object.keys(items).forEach(key => writtenKeys.add(key));
      Object.assign(data, structuredClone(items));
    }
  };
}

function makeWorker({ dates = [TARGET, YESTERDAY, TOMORROW], quotes = {}, sync = { qotd_url: FEED_URL }, feed } = {}) {
  const storage = makeStorage({
    [STORAGE_KEYS.catalog]: catalogOf(dates),
    [STORAGE_KEYS.quoteState]: { quotes }
  });
  const worker = {
    storage,
    sync: makeStorage(sync),
    clock: { now: START, date: TARGET },
    fetches: [],
    broadcasts: [],
    tokens: 0
  };
  worker.service = createQuoteService({
    catalogService: createCatalogService({ storage, syncStorage: worker.sync, fetchJson: async () => ({}), log: quiet }),
    storage,
    syncStorage: worker.sync,
    fetch: async (url, init) => {
      worker.fetches.push({ url, init });
      return feed ? feed(url) : new Response('{}');
    },
    generateToken: () => `token-${++worker.tokens}`,
    now: () => worker.clock.now,
    getTargetDate: () => worker.clock.date,
    broadcast: message => worker.broadcasts.push(message),
    log: quiet
  });
  worker.quotes = () => storage.data[STORAGE_KEYS.quoteState].quotes;
  worker.lease = () => storage.data[STORAGE_KEYS.quoteLease];
  return worker;
}

const json = value => new Response(JSON.stringify(value));
const RELEASED = { date: TARGET, token: '', leaseUntil: 0, retries: {} };
// A date's retry object after its n-th consecutive failure at `at`.
const failedAt = (at, level = 1) => ({
  attemptedAt: at, nextRetryAt: at + [1, 3, 5][Math.min(level, 3) - 1] * MINUTE, retryLevel: level, lastReconnectBypassAt: 0
});

describe('quote service', () => {
  it('grants one lease for the market date to overlapping requests', async () => {
    const worker = makeWorker();

    const grants = await Promise.all([worker.service.requestLease(), worker.service.requestLease()]);

    assert.deepStrictEqual(grants.filter(grant => grant.granted),
      [{ granted: true, date: TARGET, token: 'token-1', scrape: true }]);
    assert.strictEqual(worker.tokens, 1, 'a denied request generates no token');
    assert.deepStrictEqual(worker.lease(), { date: TARGET, token: 'token-1', leaseUntil: START + MINUTE, retries: {} });
  });

  it('ignores historical gaps when today has a captioned quote', async () => {
    const worker = makeWorker({ quotes: { [TARGET]: quoteOf(TARGET) } });

    assert.deepStrictEqual(await worker.service.requestLease(), { granted: false });
    assert.strictEqual(worker.lease(), undefined);
  });

  it('stores the lease holder\'s quote, clears the lease and notifies pages', async () => {
    const worker = makeWorker({ quotes: { [YESTERDAY]: quoteOf(YESTERDAY) } });
    const { token } = await worker.service.requestLease();

    const result = await worker.service.submit({
      date: TARGET,
      token,
      quote: { text: '“Quote 20261015”', source: 'Author 20261015', caption: 'Caption 20261015', link: '/search?q=Author' }
    });

    assert.deepStrictEqual(result, { ok: true, updatedDates: [TARGET] });
    assert.deepStrictEqual(worker.quotes()[TARGET], { ...quoteOf(TARGET), link: 'https://cn.bing.com/search?q=Author' });
    assert.deepStrictEqual(worker.lease(), RELEASED);
    assert.deepStrictEqual(worker.broadcasts, [{ type: 'quotesUpdated', updatedDates: [TARGET] }]);
    assert.deepStrictEqual(worker.fetches, [], 'a scrape never starts the feed');
    assert.deepStrictEqual([...worker.storage.writtenKeys].sort(), [STORAGE_KEYS.quoteState, STORAGE_KEYS.quoteLease].sort(),
      'quote work never writes the catalog or display state');
  });

  it('rejects expired and replaced tokens without changing quote or retry state, then accepts the replacement', async () => {
    const worker = makeWorker();
    const first = await worker.service.requestLease();
    worker.clock.now += MINUTE;
    const before = structuredClone(worker.storage.data);

    assert.deepStrictEqual(await worker.service.submit({ date: TARGET, token: first.token, quote: quoteOf(TARGET) }),
      { ok: false, rejected: true });
    assert.deepStrictEqual(worker.storage.data, before);

    const replacement = await worker.service.requestLease();
    assert.strictEqual(replacement.token, 'token-2');
    const replaced = structuredClone(worker.storage.data);
    assert.deepStrictEqual(await worker.service.submit({ date: TARGET, token: first.token, quote: quoteOf(TARGET) }),
      { ok: false, rejected: true });
    assert.deepStrictEqual(worker.storage.data, replaced);

    const accepted = await worker.service.submit({ date: TARGET, token: replacement.token, quote: quoteOf(TARGET) });
    assert.strictEqual(accepted.ok, true);
    assert.deepStrictEqual(worker.quotes()[TARGET], quoteOf(TARGET));
  });

  it('targets today without a catalog and rejects a submission after midnight', async () => {
    const worker = makeWorker({ dates: [] });
    const stale = await worker.service.requestLease();
    assert.strictEqual(stale.date, TARGET);
    worker.clock.date = TOMORROW;
    assert.deepStrictEqual(await worker.service.submit({ ...stale, quote: quoteOf(TARGET) }), { ok: false, rejected: true });
    const replacement = await worker.service.requestLease();
    assert.strictEqual(replacement.date, TOMORROW);
    assert.deepStrictEqual(worker.quotes(), {});
  });

  it('shares one feed request while Bing commits immediately and the feed corrects it', async () => {
    const response = Promise.withResolvers();
    const worker = makeWorker({ feed: () => response.promise });
    const pending = Promise.all([worker.service.syncRemote(), worker.service.syncRemote()]);
    const grant = await worker.service.requestLease();
    await worker.service.submit({ ...grant, quote: quoteOf(TARGET) });
    assert.deepStrictEqual(worker.quotes(), { [TARGET]: quoteOf(TARGET) });
    assert.deepStrictEqual(worker.lease(), RELEASED);
    assert.deepStrictEqual(worker.broadcasts, [{ type: 'quotesUpdated', updatedDates: [TARGET] }]);

    const corrected = { ...quoteOf(TARGET), text: 'Correction' };
    response.resolve(json({ [TARGET]: corrected, [YESTERDAY]: quoteOf(YESTERDAY) }));
    await pending;
    assert.deepStrictEqual(worker.quotes(), { [TARGET]: corrected, [YESTERDAY]: quoteOf(YESTERDAY) });
    assert.deepStrictEqual(worker.broadcasts[1], { type: 'quotesUpdated', updatedDates: [TARGET, YESTERDAY] });
    await worker.service.syncRemote();
    assert.deepStrictEqual(worker.fetches,
      [{ url: FEED_URL, init: { credentials: 'omit', cache: 'no-store', redirect: 'error' } }]);
  });

  for (const first of ['Bing', 'feed']) {
    for (const [label, fields, matches] of [
      ['matching caption', { caption: 'Bio' }, true],
      ['matching blank', { caption: '' }, true],
      ['different author', { source: 'Another author', caption: 'Bio' }, false],
      ['different text and blank', { text: 'Another quote', caption: '' }, false]
    ]) {
      it(`merges a partial feed with Bing (${label}, ${first} first)`, async () => {
        const response = Promise.withResolvers();
        const started = Promise.withResolvers();
        const worker = makeWorker({ feed: () => {
          started.resolve();
          return response.promise;
        } });
        await worker.service.submit({ ...await worker.service.requestLease(), quote: null });
        worker.clock.now += MINUTE;
        const grant = await worker.service.requestLease();
        const pending = worker.service.syncRemote();
        await started.promise;
        const quote = { ...quoteOf(TARGET), ...fields, link: '/search?q=bing' };
        if (first === 'Bing') {
          await worker.service.submit({ ...grant, quote });
        }
        response.resolve(json({ [TARGET]: { ...quoteOf(TARGET, ''), link: '/search?q=feed' } }));
        const result = await pending;
        if (first === 'feed') {
          await worker.service.submit({ ...grant, quote });
        }
        assert.deepStrictEqual(worker.quotes()[TARGET], {
          ...quoteOf(TARGET, matches ? fields.caption : ''), link: 'https://cn.bing.com/search?q=feed'
        });
        assert.strictEqual(result.repairCaption, undefined);
        assert.deepStrictEqual(await worker.service.requestLease(), { granted: false });
        if (!matches) {
          assert.deepStrictEqual(worker.lease().retries[TARGET], failedAt(worker.clock.now, 2));
        }
        worker.clock.now += (matches ? 1 : 3) * MINUTE;
        assert.strictEqual((await worker.service.requestLease()).granted, !matches || !fields.caption);
      });
    }
  }

  for (const timing of ['before', 'after', 'after cooldown']) {
    it(`reconciles a reconnect around a provisional Bing result (${timing})`, async () => {
      const response = Promise.withResolvers();
      const worker = makeWorker({ feed: () => response.promise });
      const pending = worker.service.syncRemote();
      const grant = await worker.service.requestLease();
      const reconnect = () => worker.service.requestLease({ reconnect: true });
      if (timing === 'before') assert.strictEqual((await reconnect()).granted, false);
      worker.clock.now++;
      await worker.service.submit({ ...grant, quote: { ...quoteOf(TARGET), source: 'Wrong' } });
      if (timing === 'after cooldown') worker.clock.now += MINUTE;
      if (timing !== 'before') assert.strictEqual((await reconnect()).granted, false);
      response.resolve(json({ [TARGET]: quoteOf(TARGET, '') }));
      const result = await pending;
      assert.strictEqual(Boolean(result.repairCaption), timing !== 'before');
      const grants = await Promise.all([worker.service.requestLease(), worker.service.requestLease()]);
      assert.strictEqual(grants.filter(grant => grant.granted).length, timing === 'before' ? 0 : 1);
      if (timing === 'after') {
        await worker.service.submit({ ...grants.find(grant => grant.granted), quote: null });
        assert.strictEqual((await reconnect()).granted, false);
      }
    });
  }

  for (const replacement of ['pending', 'submitted']) {
    it(`keeps the first matching caption when a replacement is ${replacement}`, async () => {
      const response = Promise.withResolvers();
      const earlier = { ...quoteOf(TARGET, ''), source: 'Earlier author' };
      const worker = makeWorker({ feed: () => worker.fetches.length === 1 ? json({ [TARGET]: earlier }) : response.promise });
      await worker.service.syncRemote();
      worker.clock.now += 30 * MINUTE;
      const pending = worker.service.syncRemote();
      await worker.service.submit({ ...await worker.service.requestLease(), quote: quoteOf(TARGET) });
      worker.clock.now += 5000;
      const next = await worker.service.requestLease({ reconnect: true });
      assert.strictEqual(next.granted, true);
      if (replacement === 'submitted') {
        await worker.service.submit({ ...next, quote: null });
      }
      response.resolve(json({ [TARGET]: quoteOf(TARGET, '') }));
      await pending;
      assert.deepStrictEqual(worker.quotes()[TARGET], quoteOf(TARGET));
      assert.deepStrictEqual(worker.lease(), RELEASED);
    });

    it(`counts both Bing mismatches when the replacement is ${replacement} at feed arrival`, async () => {
      const response = Promise.withResolvers();
      const worker = makeWorker({ feed: () => response.promise });
      const pending = worker.service.syncRemote();
      const quote = { ...quoteOf(TARGET, ''), source: 'Wrong author' };
      await worker.service.submit({ ...await worker.service.requestLease(), quote });
      worker.clock.now += 5000;
      const next = await worker.service.requestLease({ reconnect: true });
      if (replacement === 'submitted') {
        await worker.service.submit({ ...next, quote });
      }
      response.resolve(json({ [TARGET]: quoteOf(TARGET, '') }));
      await pending;
      if (replacement === 'pending') {
        assert.strictEqual((await worker.service.submit({ ...next, quote })).ok, true);
      }
      assert.deepStrictEqual(worker.lease().retries[TARGET], {
        ...failedAt(worker.clock.now, 2), lastReconnectBypassAt: worker.clock.now
      });
    });
  }

  it('keeps an unused reconnect bypass when a late feed extends the retry window', async () => {
    const response = Promise.withResolvers();
    const worker = makeWorker({ feed: () => response.promise });
    const pending = worker.service.syncRemote();
    await worker.service.submit({ ...await worker.service.requestLease(), quote: null });
    worker.clock.now += MINUTE;
    const quote = { ...quoteOf(TARGET, ''), source: 'Wrong author' };
    await worker.service.submit({ ...await worker.service.requestLease(), quote });
    worker.clock.now += MINUTE;
    const reconnect = await worker.service.requestLease({ reconnect: true });
    assert.strictEqual(reconnect.granted, true);
    response.resolve(json({ [TARGET]: quoteOf(TARGET, '') }));
    await pending;
    assert.strictEqual(worker.lease().retries[TARGET].retryLevel, 2);
    worker.clock.now = worker.lease().leaseUntil;
    assert.strictEqual((await worker.service.requestLease()).granted, true);
  });

  it('preserves the first reconnect bypass when an expired lease is replaced during a feed request', async () => {
    const response = Promise.withResolvers();
    const worker = makeWorker({ feed: () => response.promise });
    const fail = async grant => worker.service.submit({ ...grant, quote: null });
    await fail(await worker.service.requestLease());
    worker.clock.now += MINUTE;
    const pending = worker.service.syncRemote();
    await fail(await worker.service.requestLease());
    worker.clock.now += 5000;
    const reconnect = () => worker.service.requestLease({ reconnect: true });
    assert.strictEqual((await reconnect()).granted, true);
    worker.clock.now = worker.lease().leaseUntil;
    await fail(await reconnect());
    response.resolve(json({ [TARGET]: quoteOf(TARGET, '') }));
    await pending;
    worker.clock.now += 5000;
    assert.strictEqual((await reconnect()).granted, true);
  });

  it('cancels an outstanding Bing lease when the feed verifies today', async () => {
    const worker = makeWorker({ feed: () => json({ [TARGET]: quoteOf(TARGET) }) });
    const lease = await worker.service.requestLease();
    await worker.service.syncRemote();
    assert.deepStrictEqual(await worker.service.submit({ ...lease, quote: quoteOf(YESTERDAY) }), { ok: false, rejected: true });
    assert.deepStrictEqual(worker.quotes()[TARGET], quoteOf(TARGET));
    assert.deepStrictEqual(worker.lease(), RELEASED);
    assert.deepStrictEqual(await worker.service.requestLease(), { granted: false });
  });

  it('stores a usable blank quote immediately and preserves it when Bing then fails', async () => {
    const worker = makeWorker();
    const blank = quoteOf(TARGET, '');
    await worker.service.submit({ ...await worker.service.requestLease(), quote: { ...blank, caption: '   ' } });
    assert.deepStrictEqual(worker.quotes()[TARGET], blank);
    assert.deepStrictEqual(worker.fetches, []);
    for (const quote of [null, { ...quoteOf(TARGET), source: '  ' }]) {
      worker.clock.now = worker.lease().retries[TARGET].nextRetryAt;
      await worker.service.submit({ ...await worker.service.requestLease(), quote });
      assert.deepStrictEqual(worker.quotes()[TARGET], blank);
    }
    assert.deepStrictEqual(worker.lease().retries[TARGET], failedAt(worker.clock.now, 2));
    worker.clock.now += 3 * MINUTE;
    await worker.service.submit({ ...await worker.service.requestLease(), quote: quoteOf(TARGET, ' … ') });
    assert.strictEqual(worker.quotes()[TARGET].caption, '…');
    assert.deepStrictEqual(await worker.service.requestLease(), { granted: false });
  });

  it('lets a reconnect bypass the quote backoff window once', async () => {
    const worker = makeWorker();
    await worker.service.submit({ date: TARGET, ...(await worker.service.requestLease()), quote: null });
    worker.clock.now += 10 * 1000;

    assert.deepStrictEqual(await worker.service.requestLease(), { granted: false });
    const bypass = await worker.service.requestLease({ reconnect: true });
    assert.strictEqual(bypass.granted, true);
    assert.strictEqual(worker.lease().retries[TARGET].retryLevel, 1, 'a bypass keeps the level');

    await worker.service.submit({ date: TARGET, token: bypass.token, quote: null });
    assert.strictEqual(worker.lease().retries[TARGET].retryLevel, 2, 'a failed bypass advances the level');
    assert.deepStrictEqual(await worker.service.requestLease(), { granted: false });
  });

  it('requires matching text and author before preserving a caption or accepting a Bing repair', async () => {
    const worker = makeWorker({
      quotes: { [TARGET]: quoteOf(TARGET), [YESTERDAY]: quoteOf(YESTERDAY) },
      feed: () => json({
        [TARGET]: { ...quoteOf(TARGET, ''), source: 'Correct author' },
        [YESTERDAY]: { ...quoteOf(YESTERDAY, ''), text: 'Correct text' }
      })
    });
    assert.deepStrictEqual(await worker.service.requestLease(), { granted: false });
    const result = await worker.service.syncRemote();
    assert.strictEqual(result.repairCaption, true);
    assert.strictEqual(worker.quotes()[TARGET].caption, '');
    assert.strictEqual(worker.quotes()[YESTERDAY].caption, '');
    await worker.service.submit({ ...await worker.service.requestLease(), quote: quoteOf(TARGET) });
    assert.strictEqual(worker.quotes()[TARGET].source, 'Correct author');
    assert.strictEqual(worker.quotes()[TARGET].caption, '');
    worker.clock.now += MINUTE;
    const repair = { ...quoteOf(TARGET), source: 'Correct author' };
    await worker.service.submit({ ...await worker.service.requestLease(), quote: repair });
    assert.strictEqual(worker.quotes()[TARGET].caption, repair.caption);
  });

  it('keeps matching local captions while the feed is incomplete and rechecks after 30 minutes', async () => {
    const worker = makeWorker({
      quotes: { [TARGET]: quoteOf(TARGET) },
      feed: () => json({ [TARGET]: { ...quoteOf(TARGET, '  '), text: '“Quote 20261015”', source: ' Author 20261015 ' } })
    });
    await worker.service.syncRemote();
    assert.deepStrictEqual(worker.quotes()[TARGET], quoteOf(TARGET));
    assert.deepStrictEqual(worker.broadcasts, []);
    assert.deepStrictEqual(await worker.service.requestLease(), { granted: false });
    worker.clock.now += 30 * MINUTE - 1;
    await worker.service.syncRemote();
    assert.strictEqual(worker.fetches.length, 1);
    worker.clock.now++;
    await worker.service.syncRemote();
    assert.strictEqual(worker.fetches.length, 2);
  });

  it('fills and corrects recent history even without catalog entries, leaving absent dates intact', async () => {
    const missing = addDays(TARGET, -7);
    const existing = addDays(TARGET, -3);
    const worker = makeWorker({
      dates: [],
      quotes: { [TARGET]: quoteOf(TARGET), [YESTERDAY]: quoteOf(TARGET), [existing]: quoteOf(existing) },
      feed: () => json({
        [TARGET]: quoteOf(TARGET), [YESTERDAY]: quoteOf(YESTERDAY), [missing]: quoteOf(missing),
        [TOMORROW]: quoteOf(TOMORROW), [addDays(TARGET, -30)]: quoteOf(YESTERDAY)
      })
    });
    await worker.service.syncRemote();
    assert.deepStrictEqual(worker.quotes(), {
      [TARGET]: quoteOf(TARGET), [YESTERDAY]: quoteOf(YESTERDAY), [existing]: quoteOf(existing), [missing]: quoteOf(missing)
    });
    assert.deepStrictEqual(worker.broadcasts, [{ type: 'quotesUpdated', updatedDates: [YESTERDAY, missing] }]);
    worker.clock.now += 31 * MINUTE;
    await worker.service.syncRemote();
    assert.strictEqual(worker.fetches.length, 1);
  });

  it('uses only the current HTTPS sync URL and ignores an in-flight response after the URL is cleared', async () => {
    const response = Promise.withResolvers();
    const started = Promise.withResolvers();
    const worker = makeWorker({
      sync: {},
      feed: () => {
        started.resolve();
        return response.promise;
      }
    });
    await worker.service.syncRemote();
    worker.sync.data.qotd_url = 'http://quotes.example/qotd.json';
    await worker.service.syncRemote();
    assert.deepStrictEqual(worker.fetches, []);
    worker.sync.data.qotd_url = FEED_URL;
    const pending = worker.service.syncRemote();
    await started.promise;
    worker.sync.data.qotd_url = '';
    response.resolve(json({ [TARGET]: quoteOf(TARGET) }));
    await pending;
    assert.deepStrictEqual(worker.quotes(), {});
    assert.ok(!('qotd_url' in worker.storage.data));
  });

  it('retries on reconnect while the worker is saving a failed feed request', async () => {
    const saving = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const worker = makeWorker({ feed: () => worker.fetches.length === 1
      ? new Response('', { status: 503 })
      : json({ [TARGET]: quoteOf(TARGET) }) });
    const save = worker.storage.set;
    worker.storage.set = async items => {
      if (items[STORAGE_KEYS.quoteState]?.remoteRetry) {
        saving.resolve();
        await resume.promise;
      }
      await save(items);
    };
    const failed = worker.service.syncRemote();
    await saving.promise;
    const recovery = worker.service.syncRemote({ reconnect: true });
    resume.resolve();
    await Promise.all([failed, recovery]);
    assert.strictEqual(worker.fetches.length, 2);
    assert.deepStrictEqual(worker.quotes()[TARGET], quoteOf(TARGET));
  });

  it('coalesces reconnects with a normal sync and bypasses only a failed feed cooldown', async () => {
    const responses = [
      new Response('', { status: 503 }), json({}), json({ [TARGET]: quoteOf(TARGET, '') }), json({ [TARGET]: quoteOf(TARGET) })
    ];
    const worker = makeWorker({ feed: () => responses.shift() });
    const reconnect = () => worker.service.syncRemote({ reconnect: true });
    await worker.service.syncRemote();
    await worker.service.syncRemote();
    assert.strictEqual(worker.fetches.length, 1);
    await Promise.all([worker.service.syncRemote(), reconnect(), reconnect()]);
    assert.strictEqual(worker.fetches.length, 2);
    for (const count of [2, 3, 4]) {
      await reconnect();
      assert.strictEqual(worker.fetches.length, count);
      worker.clock.now += 30 * MINUTE;
      await reconnect();
    }
    assert.strictEqual(worker.fetches.length, 4);
    assert.deepStrictEqual(worker.quotes()[TARGET], quoteOf(TARGET));
  });

  it('retries failed feed requests separately, resetting on success and at midnight', async () => {
    let succeeds = false;
    const worker = makeWorker({ feed: () => succeeds ? json({}) : new Response('', { status: 503 }) });
    let requests = 0;
    for (const delay of [1, 3, 5, 10, 15, 15, 30, 1]) {
      succeeds = delay === 30;
      await worker.service.syncRemote();
      worker.clock.now += delay * MINUTE - 1;
      await worker.service.syncRemote();
      assert.strictEqual(worker.fetches.length, ++requests);
      worker.clock.now++;
    }
    worker.clock.now--;
    worker.clock.date = TOMORROW;
    await worker.service.syncRemote();
    assert.strictEqual(worker.fetches.length, requests + 1);
    assert.strictEqual(worker.lease(), undefined);
  });

  it('starts a fresh request at midnight and discards the older response', async () => {
    const response = Promise.withResolvers();
    const started = Promise.withResolvers();
    const worker = makeWorker({ feed: () => {
      if (worker.clock.date === TARGET) {
        started.resolve();
        return response.promise;
      }
      return json({ [TOMORROW]: quoteOf(TOMORROW) });
    } });
    const pending = worker.service.syncRemote();
    await started.promise;
    worker.clock.date = TOMORROW;
    await worker.service.syncRemote();
    response.resolve(json({ [TARGET]: quoteOf(TARGET) }));
    await pending;
    assert.deepStrictEqual(worker.quotes(), { [TOMORROW]: quoteOf(TOMORROW) });
  });

  for (const [label, body] of [
    ['an oversized', JSON.stringify({ [TARGET]: quoteOf(TARGET), padding: 'x'.repeat(64 * 1024) })],
    ['a malformed', JSON.stringify({ [TARGET]: { text: 'Quote', source: 42, caption: 'Caption' } })],
    ['a non-JSON', '<html>quote</html>']
  ]) {
    it(`keeps a cached blank-caption quote when the feed is ${label} response`, async () => {
      const blank = quoteOf(TARGET, '');
      const worker = makeWorker({ dates: [TARGET], quotes: { [TARGET]: blank }, feed: () => new Response(body) });
      await worker.service.syncRemote();
      assert.deepStrictEqual(worker.quotes()[TARGET], blank);
      assert.strictEqual(worker.lease(), undefined);
      assert.deepStrictEqual(worker.broadcasts, []);
    });
  }

  it('ignores a malformed historical author without losing the verified quote', async () => {
    const worker = makeWorker({ feed: () => json({
      [TARGET]: quoteOf(TARGET),
      [YESTERDAY]: { text: 'Invalid author', source: '\ud800' }
    }) });
    await worker.service.syncRemote();
    await worker.service.syncRemote();
    assert.deepStrictEqual(worker.quotes(), { [TARGET]: quoteOf(TARGET) });
    assert.strictEqual(worker.fetches.length, 1);
  });

  it('keeps the full feed through a two-day catalog lag without another fetch', async () => {
    const days = Array.from({ length: 10 }, (_, i) => addDays(TARGET, -i));
    const batch = dates => Object.fromEntries(dates.map(day => [day, quoteOf(day)]));
    const recent = days.slice(0, 8);
    const older = days.slice(2);
    const worker = makeWorker({ dates: older, quotes: batch(older), feed: () => json(batch(recent)) });
    worker.storage.data[STORAGE_KEYS.catalog].refreshState.date = older[0];
    await worker.service.syncRemote();
    assert.deepStrictEqual(worker.quotes(), batch(days));
    worker.storage.data[STORAGE_KEYS.catalog] = catalogOf(recent);
    await worker.service.prune();
    await worker.service.syncRemote();
    assert.deepStrictEqual(worker.quotes(), batch(recent));
    assert.strictEqual(worker.fetches.length, 1);
  });

  it('retains the eight navigable dates plus today until the catalog catches up', async () => {
    const dates = Array.from({ length: 8 }, (_, i) => addDays(TARGET, -1 - i));
    const worker = makeWorker({ dates, quotes: Object.fromEntries(dates.map(day => [day, quoteOf(day)])) });
    worker.storage.data[STORAGE_KEYS.catalog].refreshState.date = YESTERDAY;
    await worker.service.submit({ ...await worker.service.requestLease(), quote: quoteOf(TARGET) });
    await worker.service.prune();
    assert.deepStrictEqual(Object.keys(worker.quotes()).sort().reverse(), [TARGET, ...dates]);
    worker.storage.data[STORAGE_KEYS.catalog] = catalogOf([TARGET, ...dates]);
    await worker.service.prune();
    assert.deepStrictEqual(Object.keys(worker.quotes()).sort().reverse(), [TARGET, ...dates.slice(0, 7)]);
  });

  it('keeps at most eight quotes, the latest dates first', async () => {
    const older = Array.from({ length: 8 }, (_, i) => addDays(TARGET, -2 - i));
    const worker = makeWorker({ quotes: Object.fromEntries(older.map(date => [date, quoteOf(date)])) });
    const { token } = await worker.service.requestLease();

    await worker.service.submit({ date: TARGET, token, quote: quoteOf(TARGET) });

    assert.deepStrictEqual(Object.keys(worker.quotes()).sort().reverse(), [TARGET, ...older.slice(0, 7)]);
  });
});
