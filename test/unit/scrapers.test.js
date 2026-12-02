const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { installAdapter } = require('../helpers/mockHttp');
const mirrors = require('../../src/utils/mirrors');

const fixtures = path.join(__dirname, '..', 'fixtures');
const readFixture = name => fs.readFileSync(path.join(fixtures, name), 'utf8');

const tpb = require('../../src/scrapers/tpb');
const x1337 = require('../../src/scrapers/1337x');
const limetorrents = require('../../src/scrapers/limetorrents');
const rargb = require('../../src/scrapers/rargb');
const { parseResults } = require('../../src/scrapers/community');

test.beforeEach(() => mirrors.reset());

test('community scraper parser extracts inline magnets consistently', () => {
  const results = parseResults(readFixture('community.html'), 'TorLock');

  assert.equal(results.length, 1);
  assert.equal(results[0].infoHash, '0123456789abcdef0123456789abcdef01234567');
  assert.equal(results[0].sizeBytes, Math.round(2.4 * 1024 * 1024 * 1024));
  assert.equal(results[0].seeders, 42);
  assert.equal(results[0].source, 'TorLock');
});

test('all eight general and mixed providers are registered', () => {
  const { SCRAPERS } = require('../../src/scrapers');
  for (const provider of ['torlock', 'pussytorrents', 'yourbittorrent2', 'bootytape', 'mypornclub', 'lovetorrent', 'xxxclub', 'pornrips']) {
    assert.equal(typeof SCRAPERS[provider].search, 'function', provider);
  }
});

test('JAV providers are registered', () => {
  const { SCRAPERS } = require('../../src/scrapers');
  for (const provider of ['sukebei', 'tokyotosho', 'ffjav']) {
    assert.equal(typeof SCRAPERS[provider].search, 'function', provider);
  }
});

test('ThePirateBay scrape parses title, hash, size and seeders', async () => {
  const restore = installAdapter(() => ({ data: readFixture('tpb.html') }));

  try {
    const results = await tpb.search('Inception');

    assert.equal(results.length, 1);
    assert.equal(results[0].rawTitle, 'Inception.2010.1080p.BluRay.x264-GROUP');
    assert.equal(results[0].infoHash, '0123456789abcdef0123456789abcdef01234567');
    assert.equal(results[0].seeders, 1234);
    assert.equal(results[0].sizeBytes, Math.round(2.4 * 1024 * 1024 * 1024));
    assert.equal(results[0].source, 'ThePirateBay');
  } finally {
    restore();
  }
});

test('1337x scrape follows the detail page for the magnet link', async () => {
  const searchHtml = readFixture('1337x-search.html');
  const detailHtml = readFixture('1337x-detail.html');

  const restore = installAdapter(config => ({
    data: String(config.url).includes('/search/') ? searchHtml : detailHtml
  }));

  try {
    const results = await x1337.search('Inception');

    assert.equal(results.length, 1);
    assert.equal(results[0].infoHash, 'abcdefabcdefabcdefabcdefabcdefabcdefabcd');
    assert.equal(results[0].seeders, 432);
    assert.equal(results[0].source, '1337x');
  } finally {
    restore();
  }
});

test('LimeTorrents scrape extracts the hash from the torrent URL', async () => {
  const restore = installAdapter(() => ({ data: readFixture('limetorrents.html') }));

  try {
    const results = await limetorrents.search('Inception');

    assert.equal(results.length, 2);
    assert.equal(results[0].infoHash, '1111111111111111111111111111111111111111');
    assert.equal(results[0].seeders, 987);
    assert.equal(results[0].source, 'LimeTorrents');
    assert.equal(results[1].infoHash, '2222222222222222222222222222222222222222');
    assert.equal(results[1].seeders, 123);
  } finally {
    restore();
  }
});

test('RARBG scrape prefers the magnet hash and parses the fixture row', async () => {
  const restore = installAdapter(() => ({ data: readFixture('rargb.html') }));

  try {
    const results = await rargb.search('Inception');

    assert.equal(results.length, 1);
    assert.equal(results[0].infoHash, '2222222222222222222222222222222222222222');
    assert.equal(results[0].seeders, 654);
    assert.equal(results[0].source, 'RARBG');
  } finally {
    restore();
  }
});

test('a failing mirror is skipped after repeated failures', async () => {
  const urls = [];
  const restore = installAdapter(config => {
    urls.push(String(config.url));
    const error = new Error('blocked');
    error.response = { status: 403, data: 'blocked' };
    throw error;
  });

  try {
    await tpb.search('first');
    await tpb.search('second');
    await tpb.search('third');

    const before = urls.length;
    assert.equal(before, 12); // 3 mirrors + Apibay fallback, three times

    await tpb.search('fourth');
    const lastCall = urls.slice(before);

    // All mirrors are in cooldown; only the Apibay fallback is attempted.
    assert.equal(lastCall.length, 1);
    assert.ok(lastCall[0].includes('apibay.org'));
  } finally {
    restore();
  }
});

test('scraper orchestrator deduplicates hashes and keeps the highest seeders', async () => {
  const { searchAll } = require('../../src/scrapers');
  const originalTpb = tpb.search;
  const originalX1337 = x1337.search;

  tpb.search = async () => ([
    { rawTitle: 'Inception.2010.1080p', infoHash: 'a'.repeat(40), seeders: 10, sizeBytes: 1, source: 'tpb' }
  ]);
  x1337.search = async () => ([
    { rawTitle: 'Inception.2010.1080p', infoHash: 'a'.repeat(40), seeders: 99, sizeBytes: 1, source: '1337x' }
  ]);

  try {
    const results = await searchAll('Inception', ['tpb', '1337x']);
    assert.equal(results.length, 1);
    assert.equal(results[0].seeders, 99);
    assert.equal(results[0].source, '1337x');
  } finally {
    tpb.search = originalTpb;
    x1337.search = originalX1337;
  }
});

test('a hanging provider cannot hold the whole search past the deadline', async () => {
  const { searchAll } = require('../../src/scrapers');
  const originalTpb = tpb.search;
  const originalX1337 = x1337.search;

  tpb.search = () => new Promise(() => {});
  x1337.search = async () => ([
    { rawTitle: 'Deadline Cache Test 1080p', infoHash: 'b'.repeat(39) + 'c', seeders: 3, sizeBytes: 1, source: '1337x' }
  ]);

  const started = Date.now();
  try {
    const results = await searchAll('deadline probe', ['tpb', '1337x'], { timeoutMs: 1000 });
    const elapsed = Date.now() - started;

    assert.equal(results.length, 1);
    assert.equal(results[0].source, '1337x');
    assert.ok(elapsed < 2500, `search took ${elapsed}ms`);
  } finally {
    tpb.search = originalTpb;
    x1337.search = originalX1337;
  }
});

test('RuTracker and PornoLab providers are registered', () => {
  const { SCRAPERS } = require('../../src/scrapers');
  for (const provider of ['rutracker', 'pornolab']) {
    assert.equal(typeof SCRAPERS[provider].search, 'function', provider);
  }
});

test('TorrentPier scrapers return empty array without auth cookie or credentials', async () => {
  const rutracker = require('../../src/scrapers/rutracker');
  const pornolab = require('../../src/scrapers/pornolab');
  const saved = {
    RUTRACKER_COOKIE: process.env.RUTRACKER_COOKIE,
    RUTRACKER_USER: process.env.RUTRACKER_USER,
    RUTRACKER_PASS: process.env.RUTRACKER_PASS,
    PORNOLAB_COOKIE: process.env.PORNOLAB_COOKIE,
    PORNOLAB_USER: process.env.PORNOLAB_USER,
    PORNOLAB_PASS: process.env.PORNOLAB_PASS
  };
  for (const k of Object.keys(saved)) delete process.env[k];

  try {
    assert.deepEqual(await rutracker.search('Inception'), []);
    assert.deepEqual(await pornolab.search('Test'), []);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v !== undefined) process.env[k] = v;
    }
  }
});

test('RuTracker and PornoLab parse tracker.php rows and topic magnet links', async () => {
  const rutracker = require('../../src/scrapers/rutracker');
  const pornolab = require('../../src/scrapers/pornolab');
  const prevRt = process.env.RUTRACKER_COOKIE;
  const prevPl = process.env.PORNOLAB_COOKIE;
  process.env.RUTRACKER_COOKIE = 'bb_session=test';
  process.env.PORNOLAB_COOKIE = 'bb_session=test';

  const searchHtml = `
    <table id="tor-tbl">
      <tbody>
        <tr class="tCenter hl-tr">
          <td class="t-title-col"><a class="med tLink" href="viewtopic.php?t=12345">Sample.Release.2026.1080p</a></td>
          <td class="tor-size"><u>2147483648</u><a class="tr-dl">2.00 GB</a></td>
          <td><b class="seedmed">88</b></td>
        </tr>
      </tbody>
    </table>
  `;
  const detailHtml = `
    <div class="attach">
      <a class="magnet-link" href="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample">Magnet</a>
    </div>
  `;

  const restore = installAdapter(config => ({
    status: 200,
    data: String(config.url).includes('tracker.php') ? searchHtml : detailHtml
  }));

  try {
    const rtResults = await rutracker.search('Sample');
    assert.equal(rtResults.length, 1);
    assert.equal(rtResults[0].rawTitle, 'Sample.Release.2026.1080p');
    assert.equal(rtResults[0].infoHash, '0123456789abcdef0123456789abcdef01234567');
    assert.equal(rtResults[0].sizeBytes, 2147483648);
    assert.equal(rtResults[0].seeders, 88);
    assert.equal(rtResults[0].source, 'RuTracker');

    const plResults = await pornolab.search('Sample');
    assert.equal(plResults.length, 1);
    assert.equal(plResults[0].source, 'PornoLab');
    assert.equal(plResults[0].infoHash, '0123456789abcdef0123456789abcdef01234567');
  } finally {
    restore();
    if (prevRt === undefined) delete process.env.RUTRACKER_COOKIE;
    else process.env.RUTRACKER_COOKIE = prevRt;
    if (prevPl === undefined) delete process.env.PORNOLAB_COOKIE;
    else process.env.PORNOLAB_COOKIE = prevPl;
  }
});
