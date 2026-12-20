const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_CONFIG } = require('../../src/config');
const { createManifest, createTubeHubManifest, createTubeSiteManifest, ADDON_VERSION } = require('../../src/manifest');

test('default manifest is valid and uses the shared version constant', () => {
  const manifest = createManifest(DEFAULT_CONFIG);

  assert.equal(manifest.version, ADDON_VERSION);
  assert.equal(manifest.id, 'community.torrentz.addon');
  assert.equal(manifest.name, 'OnlyPorn Torrentz');
  assert.deepEqual(manifest.resources, ['catalog', 'meta', 'stream']);
  assert.deepEqual(manifest.types, ['movie']);
  assert.deepEqual(manifest.catalogs.map(c => c.id), [
    'onlyporn_torrent_tpb',
    'onlyporn_torrent_1337x',
    'onlyporn_torrent_limetorrents',
    'onlyporn_torrent_rargb'
  ]);
  assert.equal(manifest.behaviorHints.configurable, true);
});

test('porn-only manifest exposes a distinct catalog for each enabled keyed source', () => {
  const manifest = createManifest({
    ...DEFAULT_CONFIG,
    metadataSources: ['tpdb', 'stashdb', 'javstash', 'pmvstash', 'fansdb'],
    tubeSites: ['xhamster', 'xhamster_4k'],
    metadataApiKeys: {
      tpdb: 'tpdb-token',
      stashdb: 'stashdb-token',
      javstash: 'javstash-token',
      pmvstash: 'pmvstash-token',
      fansdb: 'fansdb-token'
    }
  });

  assert.deepEqual(manifest.catalogs.slice(0, 5).map(catalog => catalog.name), [
    'OnlyPorn: PornDB',
    'OnlyPorn: StashDB',
    'OnlyPorn: JAVStash',
    'OnlyPorn: PMV Stash',
    'OnlyPorn: FansDB'
  ]);
  assert.equal(new Set(manifest.catalogs.map(catalog => catalog.id)).size, 9);
  assert.ok(manifest.idPrefixes.includes('tpdb-scene:'));
});

test('selected direct video sites share one TubeHub stream addon manifest', () => {
  const config = { ...DEFAULT_CONFIG, tubeSites: ['xhamster', 'xhamster_4k'] };
  const tubeHub = createTubeHubManifest(config);
  const hd = createTubeSiteManifest(config, 'xhamster');
  const uhd = createTubeSiteManifest(config, 'xhamster_4k');

  assert.equal(tubeHub.name, 'OnlyPorn TubeHubs');
  assert.equal(tubeHub.id, 'community.torrentz.tubehub');
  assert.deepEqual(tubeHub.resources, ['catalog', 'meta', 'stream']);
  assert.deepEqual(tubeHub.catalogs.map(c => c.name), [
    'OnlyPorn TubeHubs: xHamster (HD)',
    'OnlyPorn TubeHubs: xHamster (4K)'
  ]);
  assert.ok(tubeHub.idPrefixes.includes('tube:'));
  assert.ok(tubeHub.idPrefixes.includes('stashdb-scene:'));
  assert.equal(hd.name, 'xHamster (HD)');
  assert.equal(uhd.name, 'xHamster (4K)');
  assert.notEqual(hd.id, uhd.id);
  assert.equal(createTubeSiteManifest(config, 'redtube'), null);
  assert.equal(createTubeHubManifest({ ...config, tubeSites: [] }), null);
});

test('manifest name includes the Debrid provider name', () => {
  const manifest = createManifest({ ...DEFAULT_CONFIG, debridProvider: 'torbox' });

  assert.ok(manifest.name.endsWith('[TorBox]'), manifest.name);
});

test('manifest name joins multiple configured Debrid provider names', () => {
  const manifest = createManifest({
    ...DEFAULT_CONFIG,
    debridProviders: ['realdebrid', 'torbox'],
    debridApiKeys: { realdebrid: 'rd-token', torbox: 'tb-token' }
  });

  assert.ok(manifest.name.endsWith('[Real-Debrid + TorBox]'), manifest.name);
});

test('selected studios generate separate OnlyPorn Home catalogs', () => {
  const manifest = createManifest({
    ...DEFAULT_CONFIG,
    studios: ['Tushy', 'Babes', 'Pure Mature']
  });
  const studioCats = manifest.catalogs.filter(c => c.id.startsWith('onlyporn_studio_'));
  assert.deepEqual(studioCats.map(c => ({ id: c.id, name: c.name })), [
    { id: 'onlyporn_studio_tushy', name: 'OnlyPorn: Tushy' },
    { id: 'onlyporn_studio_babes', name: 'OnlyPorn: Babes' },
    { id: 'onlyporn_studio_pure_mature', name: 'OnlyPorn: Pure Mature' }
  ]);
});
