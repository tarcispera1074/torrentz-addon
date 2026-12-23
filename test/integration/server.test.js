const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('../../src/server');
const cache = require('../../src/utils/cache');
const { DEFAULT_CONFIG, encodeConfig } = require('../../src/config');
const { streamsCacheKey, debridFlagsCacheKey } = require('../../src/utils/cacheKeys');
const scrapers = require('../../src/scrapers');
const debrid = require('../../src/debrid');
const stashbox = require('../../src/metadata/stashbox');
const tubehub = require('../../src/streaming/tubehub');

const HASH_1080 = 'a'.repeat(40);
const HASH_720 = 'b'.repeat(40);
const HASH_1080_WEB = 'c'.repeat(40);
const HASH_INTERSTELLAR = 'd'.repeat(40);

const TORRENTS = [
  {
    rawTitle: 'Inception.2010.1080p.BluRay.x264-GRP',
    infoHash: HASH_1080,
    sizeBytes: 2.4 * 1024 * 1024 * 1024,
    seeders: 100,
    source: '1337x'
  },
  {
    rawTitle: 'Inception.2010.720p.BluRay.x264-GRP',
    infoHash: HASH_720,
    sizeBytes: 900 * 1024 * 1024,
    seeders: 90,
    source: '1337x'
  },
  {
    rawTitle: 'Inception.2010.1080p.WEB-DL.x265-OTHER',
    infoHash: HASH_1080_WEB,
    sizeBytes: 1.5 * 1024 * 1024 * 1024,
    seeders: 80,
    source: 'tpb'
  },
  {
    rawTitle: 'Interstellar.2014.1080p.BluRay.x264-GRP',
    infoHash: HASH_INTERSTELLAR,
    sizeBytes: 3 * 1024 * 1024 * 1024,
    seeders: 200,
    source: 'tpb'
  }
];

let server;
let baseUrl;

before(async () => {
  cache.clear();
  cache.set('meta:movie:tt1375666', { name: 'Inception', year: '2010' }, 60_000);
  cache.set(
    streamsCacheKey('movie', 'Inception 2010', DEFAULT_CONFIG.providers),
    TORRENTS,
    60_000
  );

  server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

async function getJson(path) {
  const response = await fetch(`${baseUrl}${path}`);
  return { status: response.status, body: await response.json() };
}

test('serves the dynamic manifest with the shared version', async () => {
  const { status, body } = await getJson('/manifest.json');

  assert.equal(status, 200);
  assert.equal(body.version, '1.5.0');
  assert.equal(body.id, 'community.torrentz.addon');
  assert.deepEqual(body.resources, ['catalog', 'meta', 'stream']);
  assert.deepEqual(body.types, ['movie']);
  assert.ok(body.idPrefixes.includes('torrentz-group:'));
  for (const prefix of ['tpdb-scene:', 'stashdb-scene:', 'javstash-scene:', 'pmvstash-scene:', 'fansdb-scene:']) {
    assert.ok(body.idPrefixes.includes(prefix));
  }
});

test('configuration page exposes both provider actions and the manifest URL', async () => {
  const response = await fetch(`${baseUrl}/configure`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /Select all/);
  assert.match(html, /Deselect all/);
  assert.match(html, /id="manifestUrl"/);
  for (const source of ['tpdb', 'stashdb', 'javstash', 'pmvstash', 'fansdb']) {
    assert.match(html, new RegExp(`metadata-key-${source}`));
    assert.match(html, new RegExp(`metadata-source-${source}`));
    assert.match(html, new RegExp(`metadata-test-${source}`));
  }
  assert.match(html, /Adult Metadata Catalogs/);
  assert.match(html, /Base64 is not encryption/);
  assert.match(html, /ZPorn WebTubes/);
  assert.match(html, /tubeInstallLinks/);
  assert.match(html, /tube-install-url/);
  assert.match(html, /Copy URL/);
  assert.match(html, /Install ZPorn Torrents/);
  assert.match(html, /Install ZPorn WebTubes/);
  assert.match(html, /off = send through Debrid/);
  for (const site of ['xhamster', 'xhamster_4k', 'xvideos', 'redtube', 'tube8']) {
    assert.match(html, new RegExp(`tubesite-${site}`));
  }
  for (const provider of ['realdebrid', 'alldebrid', 'premiumize', 'torbox', 'debridlink']) {
    assert.match(html, new RegExp(`debrid-key-${provider}`));
    assert.match(html, new RegExp(`debrid-provider-${provider}`));
  }
  assert.match(html, /Debrid Providers \(Multiple Supported\)/);
});

test('configured Stash-Box sources add independent named catalogs to the manifest', async () => {
  const config = encodeConfig({
    metadataSources: ['tpdb', 'stashdb'],
    metadataApiKeys: { tpdb: 'read-token', stashdb: 'read-token-2' }
  });
  const { status, body } = await getJson(`/${config}/manifest.json`);

  assert.equal(status, 200);
  assert.deepEqual(body.catalogs.slice(0, 2).map(catalog => catalog.name), [
    'ZPorn: PornDB',
    'ZPorn: StashDB'
  ]);
  assert.deepEqual(body.catalogs.slice(0, 2).map(catalog => catalog.id), ['torrentz_tpdb', 'torrentz_stashdb']);
  assert.ok(body.idPrefixes.includes('tpdb-scene:'));
  assert.ok(body.idPrefixes.includes('fansdb-scene:'));
});

test('metadata API key test endpoint validates a key without returning it', async () => {
  const original = stashbox.checkApiKey;
  stashbox.checkApiKey = async (source, apiKey) => ({
    valid: source === 'tpdb' && apiKey === 'test-token',
    message: 'API key works; read access confirmed.'
  });

  try {
    const response = await fetch(`${baseUrl}/metadata/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'tpdb', apiKey: 'test-token' })
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.valid, true);
    assert.equal(JSON.stringify(body).includes('test-token'), false);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  } finally {
    stashbox.checkApiKey = original;
  }
});

test('groups same-title releases and orders them by quality', async () => {
  const { body } = await getJson('/stream/movie/tt1375666.json');
  const { streams } = body;

  assert.equal(streams.length, 4);

  // Groups are ordered by their best seeder count: Interstellar, then Inception.
  assert.ok(streams[0].title.startsWith('Interstellar (2014)'));
  assert.ok(streams[1].title.startsWith('Inception (2010)'));

  const inceptionIndexes = streams
    .map((stream, index) => (stream.title.startsWith('Inception (2010)') ? index : -1))
    .filter(index => index >= 0);
  assert.deepEqual(inceptionIndexes, [1, 2, 3]);

  // Cached-first, then 1080p, then 720p.
  assert.equal(streams[1].name, '[P2P] [1337x] 1080p');
  assert.equal(streams[2].name, '[P2P] [ThePirateBay] 1080p');
  assert.equal(streams[3].name, '[P2P] [1337x] 720p');

  // Quality variants share the same first line, which is what makes them read
  // as one title with multiple options in the client.
  assert.ok(streams[1].title.startsWith('Inception (2010)\n'));
  assert.ok(streams[3].title.startsWith('Inception (2010)\n'));
  assert.equal(streams[1].behaviorHints.filename, 'Inception.2010.1080p.BluRay.x264-GRP');
});

test('grouping can be disabled through the config segment', async () => {
  const config = encodeConfig({ groupByTitle: false });
  const { body } = await getJson(`/${config}/stream/movie/tt1375666.json`);
  const { streams } = body;

  assert.equal(streams.length, 4);
  assert.ok(streams[0].title.startsWith('Interstellar (2014)'));
  assert.equal(streams[1].name, '[P2P] [1337x] 1080p');
  assert.equal(streams[2].name, '[P2P] [1337x] 720p');
});

test('resolution selection filters lower qualities', async () => {
  const config = encodeConfig({ resolutions: ['1080p'] });
  const { body } = await getJson(`/${config}/stream/movie/tt1375666.json`);

  assert.equal(body.streams.length, 3);
  assert.ok(body.streams.every(stream => /\[(?:1337x|ThePirateBay)\] 1080p$/.test(stream.name)));
});

test('Debrid-cached hashes become playback URLs with a cached badge', async () => {
  const original = debrid.checkCache;
  debrid.checkCache = async () => new Set([HASH_1080]);

  try {
    const config = encodeConfig({ debridProvider: 'torbox', debridApiKey: 'test-key' });
    const { body } = await getJson(`/${config}/stream/movie/tt1375666.json`);

    const cached = body.streams.find(stream => stream.name === '[TORBOX+] [1337x] 1080p');
    assert.ok(cached, 'expected a TorBox cached stream');
    assert.match(cached.url, /\/playback\/.+\/a{40}$/);
    assert.equal(cached.infoHash, undefined);

    const p2p = body.streams.find(stream => stream.name === '[P2P] [1337x] 720p');
    assert.ok(p2p);
    assert.ok(p2p.infoHash);
  } finally {
    debrid.checkCache = original;
  }
});

test('playback endpoint rejects requests without Debrid configured', async () => {
  const response = await fetch(`${baseUrl}/playback/abc/${HASH_1080}`);
  assert.equal(response.status, 400);
});

test('catalog uses real Cinemeta posters and an SVG fallback', async () => {
  cache.set('catalog:movie:inception', [
    {
      name: 'Inception',
      releaseInfo: '2010',
      poster: 'https://img.example/inception.jpg',
      background: 'https://img.example/inception-bg.jpg'
    }
  ], 60_000);

  const original = scrapers.searchAll;
  scrapers.searchAll = async () => ([
    {
      rawTitle: 'Inception.2010.1080p.BluRay.x264-GRP',
      infoHash: 'e'.repeat(40),
      sizeBytes: 1024,
      seeders: 5,
      source: '1337x'
    },
    {
      rawTitle: 'Inception.2010.720p.WEB-DL.x264-OTHER',
      infoHash: 'g'.repeat(40),
      sizeBytes: 512,
      seeders: 4,
      source: 'tpb'
    },
    {
      rawTitle: 'Unknown.Movie.2024.1080p.WEB-DL.x264-OTHER',
      infoHash: 'f'.repeat(40),
      sizeBytes: 2048,
      seeders: 4,
      source: 'tpb'
    }
  ]);

  try {
    const { body } = await getJson('/catalog/movie/torrentz_movies/search=Inception.json');

    assert.equal(body.metas.length, 2);
    assert.equal(body.metas[0].name, 'Inception (2010)');
    assert.equal(body.metas[0].poster, 'https://img.example/inception.jpg');
    assert.equal(body.metas[0].background, 'https://img.example/inception-bg.jpg');
    assert.equal(body.metas[0].releaseInfo, '2010');
    assert.match(body.metas[0].id, /^torrentz-group:/);
    assert.match(body.metas[0].description, /2 quality options/);

    const groupedStreams = await getJson(`/stream/movie/${encodeURIComponent(body.metas[0].id)}.json`);
    assert.equal(groupedStreams.body.streams.length, 2);
    assert.deepEqual(
      groupedStreams.body.streams.map(stream => stream.name),
      ['[P2P] [1337x] 1080p', '[P2P] [ThePirateBay] 720p']
    );

    assert.match(body.metas[1].poster, /^https:\/\/placehold\.co\/300x450\/.*\.png\?text=/);
  } finally {
    scrapers.searchAll = original;
  }
});

test('catalog search decodes an ampersand in the title exactly once', async () => {
  const original = scrapers.searchAll;
  let seenQuery = null;
  scrapers.searchAll = async (query) => {
    seenQuery = query;
    return [];
  };

  try {
    await getJson('/catalog/movie/torrentz_movies/search=Fast%20%26%20Furious.json');
    assert.equal(seenQuery, 'Fast & Furious');
  } finally {
    scrapers.searchAll = original;
  }
});

test('catalog responses are cached between client refreshes', async () => {
  const original = scrapers.searchAll;
  let calls = 0;
  scrapers.searchAll = async () => {
    calls += 1;
    return [{
      rawTitle: 'Cache Test 2024 1080p',
      infoHash: 'h'.repeat(40),
      sizeBytes: 1024,
      seeders: 4,
      source: 'tpb'
    }];
  };

  try {
    const first = await getJson('/catalog/movie/torrentz_xxx/search=Cache%20Test.json');
    const second = await getJson('/catalog/movie/torrentz_xxx/search=Cache%20Test.json');

    assert.equal(calls, 1);
    assert.equal(first.body.metas.length, 1);
    assert.deepEqual(second.body.metas, first.body.metas);
  } finally {
    scrapers.searchAll = original;
  }
});

test('grouped IDs still resolve after an in-memory cache reset', async () => {
  const original = scrapers.searchAll;
  const groupId = Buffer.from('blacked blair williams in the moment|||').toString('base64url');

  scrapers.searchAll = async () => ([
    {
      rawTitle: 'Blacked - Blair Williams - In The Moment 1080p',
      infoHash: 'i'.repeat(40),
      sizeBytes: 2048,
      seeders: 10,
      source: 'tpb'
    },
    {
      rawTitle: 'Blacked - Blair Williams - In The Moment 720p',
      infoHash: 'j'.repeat(40),
      sizeBytes: 1024,
      seeders: 5,
      source: 'tpb'
    }
  ]);

  try {
    const { status, body } = await getJson(`/stream/movie/${encodeURIComponent(`torrentz-group:${groupId}`)}.json`);

    assert.equal(status, 200);
    assert.equal(body.streams.length, 2);
    assert.deepEqual(body.streams.map(stream => stream.name), ['[P2P] [ThePirateBay] 1080p', '[P2P] [ThePirateBay] 720p']);
  } finally {
    scrapers.searchAll = original;
  }
});

test('metadata catalogs search independently and route matching torrents with source labels', async () => {
  const originalSearch = stashbox.search;
  const originalScrape = scrapers.searchAll;
  const originalTubeSearch = tubehub.searchForScene;
  const query = 'Sheila Ortega';
  const searchedSources = [];
  const torrentQueries = [];
  const config = encodeConfig({
    providers: ['tpb', '1337x'],
    metadataSources: ['tpdb', 'stashdb'],
    metadataApiKeys: { tpdb: 'tpdb-test-key', stashdb: 'stashdb-test-key' }
  });

  stashbox.search = async source => {
    searchedSources.push(source);
    return [{
      id: `${source}-scene-42`,
      provider: source,
      providerName: source === 'tpdb' ? 'ThePornDB' : 'StashDB',
      title: 'The Set Up',
      date: '2021-04-29',
      code: '',
      studio: 'XConfessions',
      performers: ['Sheila Ortega', 'Tommy Cabrio'],
      poster: source === 'tpdb' ? 'https://images.example/scene.jpg' : 'https://images.example/duplicate.jpg',
      urls: []
    }];
  };
  scrapers.searchAll = async searchQuery => {
    torrentQueries.push(searchQuery);
    if (searchQuery === 'The Set Up') {
      return [{
        rawTitle: 'BrazzersExxtra - Rachel Starr, Azul Hermosa - The Set Up 1080p',
        infoHash: 'm'.repeat(40),
        sizeBytes: 900 * 1024 * 1024,
        seeders: 25,
        source: 'LimeTorrents'
      }];
    }
    if (searchQuery === 'The Set Up XConfessions') return [];
    assert.equal(searchQuery, 'Sheila Ortega');
    return [
      {
        rawTitle: 'XConfessions.Sheila.Ortega.The.Set.Up.1080p.WEB-DL',
        infoHash: 'k'.repeat(40),
        sizeBytes: 2 * 1024 * 1024 * 1024,
        seeders: 30,
        source: 'ThePirateBay'
      },
      {
        rawTitle: 'XConfessions.Sheila.Ortega.The.Set.Up.720p.WEB-DL',
        infoHash: 'l'.repeat(40),
        sizeBytes: 800 * 1024 * 1024,
        seeders: 20,
        source: '1337x'
      }
    ];
  };
  tubehub.searchForScene = async () => [];

  try {
    const catalog = await getJson(`/${config}/catalog/movie/torrentz_tpdb/search=${encodeURIComponent(query)}.json`);
    assert.equal(catalog.status, 200);
    assert.equal(catalog.body.metas.length, 1);
    const [meta] = catalog.body.metas;
    assert.match(meta.id, /^tpdb-scene:/);
    assert.equal(meta.poster, 'https://images.example/scene.jpg');
    assert.match(meta.description, /Metadata: ThePornDB/);
    assert.deepEqual(searchedSources, ['tpdb'], 'a TPDB catalog must not query the other metadata sources');

    const stashdbCatalog = await getJson(`/${config}/catalog/movie/torrentz_stashdb/search=${encodeURIComponent(query)}.json`);
    assert.equal(stashdbCatalog.body.metas.length, 1);
    assert.match(stashdbCatalog.body.metas[0].id, /^stashdb-scene:/);
    assert.equal(stashdbCatalog.body.metas[0].poster, 'https://images.example/duplicate.jpg');
    assert.deepEqual(searchedSources, ['tpdb', 'stashdb']);

    const detail = await getJson(`/${config}/meta/movie/${encodeURIComponent(meta.id)}.json`);
    assert.equal(detail.body.meta.name, 'The Set Up');

    const streams = await getJson(`/${config}/stream/movie/${encodeURIComponent(meta.id)}.json`);
    assert.equal(streams.body.streams.length, 2);
    assert.match(streams.body.streams[0].name, /\[ThePirateBay\]/);
    assert.match(streams.body.streams[1].name, /\[1337x\]/);
    assert.deepEqual(torrentQueries, ['The Set Up', 'The Set Up XConfessions', 'Sheila Ortega']);
    assert.ok(streams.body.streams.every(stream => stream.title.startsWith('The Set Up')));
  } finally {
    stashbox.search = originalSearch;
    scrapers.searchAll = originalScrape;
    tubehub.searchForScene = originalTubeSearch;
  }
});

test('uncached metadata matches from multiple providers use TorBox downloads without P2P', async () => {
  const originalSearch = stashbox.search;
  const originalScrape = scrapers.searchAll;
  const originalCacheCheck = debrid.checkCache;
  const config = encodeConfig({
    providers: ['tpb', 'limetorrents'],
    metadataSources: ['stashdb'],
    metadataApiKeys: { stashdb: 'stashdb-torbox-test-key' },
    debridProvider: 'torbox',
    debridApiKey: 'torbox-test-key',
    showP2PFallback: false,
    tubeSites: []
  });

  stashbox.search = async () => ([{
    id: 'wedding-banger-torbox-test-scene',
    provider: 'stashdb',
    providerName: 'StashDB',
    title: 'The Wedding Banger',
    studio: 'BoldlyGirls',
    performers: ['Sheila Ortega'],
    poster: 'https://images.example/wedding-banger.jpg',
    urls: []
  }]);
  scrapers.searchAll = async () => ([{
    rawTitle: '[BoldlyGirls/CumLouder] Sheila Ortega - The Wedding Banger 1080p',
    infoHash: '9'.repeat(40),
    sizeBytes: 2 * 1024 * 1024 * 1024,
    seeders: 18,
    source: 'ThePirateBay'
  }, {
    rawTitle: 'Sheila Ortega - The Wedding Banger 711x400 mp4',
    infoHash: '8'.repeat(40),
    sizeBytes: 325 * 1024 * 1024,
    seeders: 0,
    source: 'LimeTorrents'
  }]);
  debrid.checkCache = async () => new Set();

  try {
    const catalog = await getJson(`/${config}/catalog/movie/torrentz_stashdb/search=The%20Wedding%20Banger.json`);
    const sceneId = catalog.body.metas[0].id;
    const streams = await getJson(`/${config}/stream/movie/${encodeURIComponent(sceneId)}.json`);

    assert.equal(streams.body.streams.length, 2);
    assert.deepEqual(streams.body.streams.map(stream => stream.name), [
      '[TORBOX download] [ThePirateBay] 1080p',
      '[TORBOX download] [LimeTorrents] HD'
    ]);
    assert.match(streams.body.streams[0].url, /\/playback\/.+\/9{40}$/);
    assert.match(streams.body.streams[1].url, /\/playback\/.+\/8{40}$/);
    assert.ok(streams.body.streams.every(stream => stream.infoHash === undefined));
  } finally {
    stashbox.search = originalSearch;
    scrapers.searchAll = originalScrape;
    debrid.checkCache = originalCacheCheck;
  }
});

test('configuration produces one torrent addon and one combined TubeHub addon', async () => {
  const config = encodeConfig({ tubeSites: ['xhamster', 'xhamster_4k', 'xvideos'] });

  const tubeHub = await getJson(`/${config}/tube/manifest.json`);
  const legacySite = await getJson(`/${config}/tube/xhamster/manifest.json`);
  const disabledTubeHub = await getJson(`/${encodeConfig({ tubeSites: [] })}/tube/manifest.json`);
  const torrent = await getJson(`/${config}/manifest.json`);

  assert.equal(tubeHub.status, 200);
  assert.equal(tubeHub.body.name, 'ZPorn WebTubes');
  assert.equal(tubeHub.body.id, 'community.torrentz.tubehub');
  assert.deepEqual(tubeHub.body.resources, ['catalog', 'meta', 'stream']);
  assert.deepEqual(tubeHub.body.catalogs.map(c => c.id), [
    'onlyporn_tube_xhamster',
    'onlyporn_tube_xhamster_4k',
    'onlyporn_tube_xvideos'
  ]);
  assert.equal(legacySite.body.name, 'xHamster (HD)');
  assert.equal(disabledTubeHub.status, 404);
  assert.equal(torrent.body.id, 'community.torrentz.addon');
  assert.equal(torrent.body.name, 'ZPorn Torrents');
  assert.ok(!torrent.body.catalogs.some(catalog => /xHamster|xVideos|Tube8/.test(catalog.name)));
});

test('combined TubeHub addon searches all selected sites when torrents have no match', async () => {
  const originalSearch = stashbox.search;
  const originalScrape = scrapers.searchAll;
  const originalTubeSearch = tubehub.searchForScene;
  const tubeLookups = [];
  const config = encodeConfig({
    providers: ['tpb'],
    metadataSources: ['stashdb'],
    metadataApiKeys: { stashdb: 'stashdb-test-key' },
    tubeSites: ['xhamster', 'xvideos']
  });

  stashbox.search = async () => ([{
    id: 'direct-video-scene',
    provider: 'stashdb',
    providerName: 'StashDB',
    title: 'The Set Up',
    date: '2021-04-29',
    studio: 'XConfessions',
    performers: ['Sheila Ortega', 'Tommy Cabrio'],
    poster: 'https://images.example/setup.jpg',
    urls: []
  }]);
  scrapers.searchAll = async () => [];
  tubehub.searchForScene = async (scene, sites) => {
    assert.equal(scene.title, 'The Set Up');
    assert.deepEqual(sites, ['xhamster', 'xvideos']);
    tubeLookups.push(sites);
    return [{
      name: 'ZPorn WebTubes: xHamster (HD)',
      title: '🛡️ auto (HLS)',
      url: 'https://tubehub-addon.onrender.com/proxy/hls.m3u8?url=master',
      behaviorHints: { notWebReady: false }
    }, {
      name: 'TubeHub: xVideos (HD)',
      title: 'Exact title match • 1080p HLS',
      url: 'https://tubehub-addon.onrender.com/proxy/xvideos.m3u8',
      behaviorHints: { notWebReady: false }
    }];
  };

  try {
    const catalog = await getJson(`/${config}/catalog/movie/torrentz_stashdb/search=The%20Set%20Up.json`);
    const sceneId = catalog.body.metas[0].id;
    const result = await getJson(`/${config}/tube/stream/movie/${encodeURIComponent(sceneId)}.json`);
    const mainResult = await getJson(`/${config}/stream/movie/${encodeURIComponent(sceneId)}.json`);

    assert.equal(result.body.streams.length, 2);
    assert.equal(result.body.streams[0].name, 'ZPorn WebTubes: xHamster (HD)');
    assert.equal(result.body.streams[1].name, 'TubeHub: xVideos (HD)');
    assert.match(result.body.streams[0].url, /tubehub-addon\.onrender\.com\/proxy/);
    assert.deepEqual(mainResult.body.streams, []);
    assert.deepEqual(tubeLookups, [['xhamster', 'xvideos']]);
  } finally {
    stashbox.search = originalSearch;
    scrapers.searchAll = originalScrape;
    tubehub.searchForScene = originalTubeSearch;
  }
});

test('combined TubeHub addon labels the originating site for metadata scene streams', async () => {
  const originalSearch = stashbox.search;
  const originalScrape = scrapers.searchAll;
  const originalTubeSearch = tubehub.searchForScene;
  const config = encodeConfig({
    providers: ['tpb'],
    metadataSources: ['tpdb'],
    metadataApiKeys: { tpdb: 'tpdb-test-key' },
    tubeSites: ['xhamster']
  });

  stashbox.search = async () => ([{
    id: 'tubehub-integration-scene',
    provider: 'tpdb',
    providerName: 'ThePornDB',
    title: 'Direct Site Match Example',
    date: '2025-01-01',
    code: '',
    studio: 'Example Studio',
    performers: ['Example Performer'],
    poster: 'https://images.example/direct.jpg',
    urls: []
  }]);
  scrapers.searchAll = async () => [];
  tubehub.searchForScene = async (scene, sites) => {
    assert.equal(scene.title, 'Direct Site Match Example');
    assert.deepEqual(sites, ['xhamster']);
    return [{
      name: 'ZPorn WebTubes: xHamster (HD)',
      title: 'Exact title match • 1080p HLS',
      url: 'https://tubehub-addon.onrender.com/proxy?url=https%3A%2F%2Fvideo.example%2Fmaster.m3u8',
      behaviorHints: { notWebReady: false }
    }];
  };

  try {
    const catalog = await getJson(`/${config}/catalog/movie/torrentz_tpdb/search=Direct%20Site%20Match%20Example.json`);
    const sceneId = catalog.body.metas[0].id;
    const response = await getJson(`/${config}/tube/stream/movie/${encodeURIComponent(sceneId)}.json`);
    assert.equal(response.body.streams.length, 1);
    assert.equal(response.body.streams[0].name, 'ZPorn WebTubes: xHamster (HD)');
    assert.match(response.body.streams[0].url, /tubehub-addon\.onrender\.com\/proxy/);
  } finally {
    stashbox.search = originalSearch;
    scrapers.searchAll = originalScrape;
    tubehub.searchForScene = originalTubeSearch;
  }
});

test('multiple Debrid providers check cache in parallel and route playback per provider', async () => {
  const originalCheckCache = debrid.checkCache;
  const originalResolveStream = debrid.resolveStream;
  const resolvedCalls = [];

  const allHashes = [HASH_1080, HASH_720, HASH_1080_WEB, HASH_INTERSTELLAR];
  cache.store.delete(debridFlagsCacheKey('torbox', allHashes));
  cache.store.delete(debridFlagsCacheKey('realdebrid', allHashes));

  debrid.checkCache = async (provider) => {
    if (provider === 'realdebrid') return new Set([HASH_1080]);
    if (provider === 'torbox') return new Set([HASH_1080, HASH_720]);
    return new Set();
  };
  debrid.resolveStream = async (provider, apiKey, infoHash) => {
    resolvedCalls.push({ provider, apiKey, infoHash });
    return `https://cdn.example/${provider}/${infoHash}.mp4`;
  };

  try {
    const config = encodeConfig({
      debridProviders: ['realdebrid', 'torbox'],
      debridApiKeys: { realdebrid: 'rd-secret', torbox: 'tb-secret' },
      showP2PFallback: false,
      maxStreamsPerResolution: 10
    });

    const manifestRes = await getJson(`/${config}/manifest.json`);
    assert.equal(manifestRes.status, 200);
    assert.ok(manifestRes.body.name.includes('[Real-Debrid + TorBox]'), manifestRes.body.name);

    const { body } = await getJson(`/${config}/stream/movie/tt1375666.json`);
    const rdCached = body.streams.find(s => s.name === '[REALDEBRID+] [1337x] 1080p');
    const tbCached1080 = body.streams.find(s => s.name === '[TORBOX+] [1337x] 1080p');
    const tbCached720 = body.streams.find(s => s.name === '[TORBOX+] [1337x] 720p');
    const rdUncachedWeb = body.streams.find(s => s.name === '[REALDEBRID download] [ThePirateBay] 1080p');
    const tbUncachedWeb = body.streams.find(s => s.name === '[TORBOX download] [ThePirateBay] 1080p');

    assert.ok(rdCached, 'expected Real-Debrid cached 1080p stream');
    assert.ok(tbCached1080, 'expected TorBox cached 1080p stream');
    assert.ok(tbCached720, 'expected TorBox cached 720p stream');
    assert.ok(rdUncachedWeb, 'expected Real-Debrid uncached download option when P2P is off');
    assert.ok(tbUncachedWeb, 'expected TorBox uncached download option when P2P is off');

    assert.match(rdCached.url, new RegExp(`/playback/.+/realdebrid/${HASH_1080}$`));
    assert.match(tbCached1080.url, new RegExp(`/playback/.+/torbox/${HASH_1080}$`));

    const rdPlayback = await fetch(rdCached.url, { redirect: 'manual' });
    assert.equal(rdPlayback.status, 302);
    assert.equal(rdPlayback.headers.get('location'), `https://cdn.example/realdebrid/${HASH_1080}.mp4`);

    const tbPlayback = await fetch(tbCached720.url, { redirect: 'manual' });
    assert.equal(tbPlayback.status, 302);
    assert.equal(tbPlayback.headers.get('location'), `https://cdn.example/torbox/${HASH_720}.mp4`);

    const unconfiguredPlayback = await fetch(`${baseUrl}/playback/${config}/alldebrid/${HASH_1080}`);
    assert.equal(unconfiguredPlayback.status, 400);

    assert.deepEqual(resolvedCalls, [
      { provider: 'realdebrid', apiKey: 'rd-secret', infoHash: HASH_1080 },
      { provider: 'torbox', apiKey: 'tb-secret', infoHash: HASH_720 }
    ]);
  } finally {
    debrid.checkCache = originalCheckCache;
    debrid.resolveStream = originalResolveStream;
  }
});

test('OnlyPorn per-site torrent and TubeHub catalogs support Home browse and direct site search', async () => {
  const originalScrape = scrapers.searchAll;
  const originalTubeSite = tubehub.searchSite;
  const originalTubeStreams = tubehub.getTubeStreams;
  const seenTorrentCalls = [];
  const seenTubeCalls = [];

  scrapers.searchAll = async (query, providers) => {
    seenTorrentCalls.push({ query, providers });
    return [{
      rawTitle: 'Tushy.26.11.20.Alice.Wild.2160p.MP4',
      infoHash: '1111222233334444555566667777888899990000',
      sizeBytes: 3 * 1024 * 1024 * 1024,
      seeders: 120,
      source: 'PornoLab'
    }];
  };
  tubehub.searchSite = async (siteId, query, skip) => {
    seenTubeCalls.push({ siteId, query, skip });
    return [{
      id: 'tube:pornhub:https%3A%2F%2Fpornhub.com%2Fview%3Fkey%3D123',
      type: 'movie',
      name: 'Alice Wild Official Video',
      poster: 'https://cdn.example.com/thumb.jpg'
    }];
  };
  tubehub.getTubeStreams = async () => ([
    { name: 'Pornhub (HD) (proxy)', url: 'https://tubehub-addon.onrender.com/proxy?url=abc' }
  ]);

  const config = encodeConfig({ providers: ['pornolab', 'tpb'], tubeSites: ['pornhub'] });
  try {
    const torrentHome = await getJson(`/${config}/catalog/movie/onlyporn_torrent_pornolab.json`);
    assert.equal(torrentHome.status, 200);
    assert.equal(torrentHome.body.metas.length, 1);
    assert.deepEqual(seenTorrentCalls[0].providers, ['pornolab']);

    const torrentSearch = await getJson(`/${config}/catalog/movie/onlyporn_torrent_pornolab/search=alice%20wild.json`);
    assert.equal(torrentSearch.status, 200);
    assert.equal(seenTorrentCalls[1].query, 'alice wild');
    assert.deepEqual(seenTorrentCalls[1].providers, ['pornolab']);

    const tubeHome = await getJson(`/${config}/tube/catalog/movie/onlyporn_tube_pornhub.json`);
    assert.equal(tubeHome.status, 200);
    assert.equal(tubeHome.body.metas[0].poster, 'https://cdn.example.com/thumb.jpg');
    assert.deepEqual(seenTubeCalls[0], { siteId: 'pornhub', query: '', skip: 0 });

    const tubeSearch = await getJson(`/${config}/tube/catalog/movie/onlyporn_tube_pornhub/search=alice.json`);
    assert.equal(tubeSearch.status, 200);
    assert.deepEqual(seenTubeCalls[1], { siteId: 'pornhub', query: 'alice', skip: 0 });

    const tubeStream = await getJson(`/${config}/tube/stream/movie/${encodeURIComponent(tubeHome.body.metas[0].id)}.json`);
    assert.equal(tubeStream.status, 200);
    assert.equal(tubeStream.body.streams[0].name, 'Pornhub (HD) (proxy)');
  } finally {
    scrapers.searchAll = originalScrape;
    tubehub.searchSite = originalTubeSite;
    tubehub.getTubeStreams = originalTubeStreams;
  }
});
