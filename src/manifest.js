const { DEFAULT_CONFIG, getActiveDebridConfigs } = require('./config');
const debrid = require('./debrid');
const { TUBE_SITES } = require('./streaming/tube-sites');

const ADDON_VERSION = '1.4.7';

const STUDIO_DIRECTORY = [
  'Tushy',
  'Tushy Raw',
  'Babes',
  'Pure Mature',
  'Vixen',
  'Blacked',
  'Blacked Raw',
  'Deeper',
  'Slayed',
  'Brazzers',
  'Naughty America',
  'Reality Kings',
  'BangBros',
  'Mofos',
  'TeamSkeet',
  'Twistys',
  'Digital Playground',
  'DorcelClub',
  'Evil Angel',
  'Jules Jordan',
  'Adult Time',
  'Nubile Films',
  'Bellesa Films',
  'Wicked',
  'MILFY',
  'MyLF',
  'Cherry Pimps',
  'Rocco Siffredi',
  'LegalPorno',
  'LetsDoeIt',
  'Private',
  '21Sextury',
  'Fake Taxi',
  'SexArt',
  'X-Art',
  'MET-Art',
  'Swallowed',
  'True Anal',
  'Bang',
  'Kink'
];

const TORRENT_PROVIDER_LABELS = {
  tpb: 'ThePirateBay',
  '1337x': '1337x',
  limetorrents: 'LimeTorrents',
  rargb: 'RARBG',
  torlock: 'TorLock',
  pussytorrents: 'PussyTorrents',
  yourbittorrent2: 'YourBittorrent2',
  bootytape: 'BootyTape',
  mypornclub: 'MyPornClub',
  lovetorrent: 'LoveTorrent',
  xxxclub: 'XXXClub',
  pornrips: 'PornRips',
  sukebei: 'Sukebei Nyaa',
  tokyotosho: 'Tokyo Toshokan',
  ffjav: 'FFJAV',
  rutracker: 'RuTracker',
  pornolab: 'PornoLab'
};

const METADATA_CATALOGS = [
  { source: 'tpdb', label: 'PornDB', hasStudioDirectory: true },
  { source: 'stashdb', label: 'StashDB', hasStudioDirectory: true },
  { source: 'javstash', label: 'JAVStash', hasStudioDirectory: false },
  { source: 'pmvstash', label: 'PMV Stash', hasStudioDirectory: false },
  { source: 'fansdb', label: 'FansDB', hasStudioDirectory: false }
];

function studioSlug(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Build the OnlyPorn Torrentz manifest, exposing:
 *   1. Independent browsable/searchable catalogs for each configured Stash-Box source
 *   2. Dedicated Home catalogs for each selected Channel / Studio (e.g. OnlyPorn: Tushy)
 *   3. One browsable/searchable Home catalog per enabled torrent provider
 */
function createManifest(config = DEFAULT_CONFIG) {
  const sources = new Set(config.metadataSources || []);
  const metadataCatalogs = METADATA_CATALOGS
    .filter(({ source }) => sources.has(source) && config.metadataApiKeys?.[source])
    .map(({ source, label, hasStudioDirectory }) => ({
      type: 'movie',
      id: `torrentz_${source}`,
      name: `OnlyPorn: ${label}`,
      extra: hasStudioDirectory
        ? [
            { name: 'search', isRequired: false },
            { name: 'genre', isRequired: false, options: STUDIO_DIRECTORY },
            { name: 'skip', isRequired: false }
          ]
        : [
            { name: 'search', isRequired: false },
            { name: 'skip', isRequired: false }
          ]
    }));

  const selectedStudios = Array.isArray(config.studios) ? config.studios : [];
  const studioCatalogs = selectedStudios
    .map(studioName => {
      const slug = studioSlug(studioName);
      if (!slug) return null;
      return {
        type: 'movie',
        id: `onlyporn_studio_${slug}`,
        name: `OnlyPorn: ${studioName}`,
        extra: [
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false }
        ]
      };
    })
    .filter(Boolean);

  const enabledProviders = Array.isArray(config.providers) && config.providers.length > 0
    ? config.providers
    : DEFAULT_CONFIG.providers;
  const torrentCatalogs = enabledProviders
    .filter(providerId => Boolean(TORRENT_PROVIDER_LABELS[providerId]))
    .map(providerId => ({
      type: 'movie',
      id: `onlyporn_torrent_${providerId}`,
      name: `OnlyPorn Torrentz: ${TORRENT_PROVIDER_LABELS[providerId]}`,
      extra: [
        { name: 'search', isRequired: false },
        { name: 'skip', isRequired: false }
      ]
    }));

  const catalogs = [...metadataCatalogs, ...studioCatalogs, ...torrentCatalogs];

  const id = 'community.torrentz.addon';
  let name = 'OnlyPorn Torrentz';
  const description = 'OnlyPorn Torrentz — per-site torrent catalogs, scene metadata, and multi-Debrid streams';
  const types = ['movie'];

  const activeDebridIds = getActiveDebridConfigs(config).map(item => item.provider);
  const debridProviderIds = activeDebridIds.length > 0
    ? activeDebridIds
    : (Array.isArray(config.debridProviders) && config.debridProviders.length > 0
      ? config.debridProviders
      : (config.debridProvider ? [config.debridProvider] : []));

  if (debridProviderIds.length > 0) {
    const labels = debridProviderIds.map(providerId => {
      const prov = debrid.getProvider(providerId);
      return prov ? prov.name : String(providerId).toUpperCase();
    });
    name += ` [${labels.join(' + ')}]`;
  }

  return {
    id,
    version: ADDON_VERSION,
    name,
    description,
    resources: ['catalog', 'meta', 'stream'],
    types,
    idPrefixes: [
      'tt',
      'torrentz:',
      'torrentz-group:',
      'tpdb-scene:',
      'stashdb-scene:',
      'javstash-scene:',
      'pmvstash-scene:',
      'fansdb-scene:',
      'porndb:',
      'stash:',
      'javstash:',
      'jstrm:'
    ],
    catalogs,
    behaviorHints: {
      configurable: true,
      configurationRequired: false
    }
  };
}

/** A single OnlyPorn TubeHubs addon exposing per-site Home/search catalogs and direct video streams. */
function createTubeHubManifest(config = DEFAULT_CONFIG) {
  if (!Array.isArray(config.tubeSites) || config.tubeSites.length === 0) return null;

  const catalogs = config.tubeSites
    .filter(siteId => Boolean(TUBE_SITES[siteId]))
    .map(siteId => ({
      type: 'movie',
      id: `onlyporn_tube_${siteId}`,
      name: `OnlyPorn TubeHubs: ${TUBE_SITES[siteId]}`,
      extra: [
        { name: 'search', isRequired: false },
        { name: 'skip', isRequired: false }
      ]
    }));

  return {
    id: 'community.torrentz.tubehub',
    version: ADDON_VERSION,
    name: 'OnlyPorn TubeHubs',
    description: 'OnlyPorn TubeHubs — browsable Home catalogs and direct video streams from selected tube websites',
    resources: ['catalog', 'meta', 'stream'],
    types: ['movie'],
    idPrefixes: [
      'tube:',
      'tpdb-scene:',
      'stashdb-scene:',
      'javstash-scene:',
      'pmvstash-scene:',
      'fansdb-scene:',
      'porndb:',
      'stash:',
      'javstash:',
      'jstrm:'
    ],
    catalogs,
    behaviorHints: { configurable: true, configurationRequired: false }
  };
}

/** Legacy per-site manifests remain available for existing installs. */
function createTubeSiteManifest(config = DEFAULT_CONFIG, siteId) {
  const siteName = TUBE_SITES[siteId];
  if (!siteName || !(config.tubeSites || []).includes(siteId)) return null;

  return {
    id: `community.torrentz.tube.${siteId}`,
    version: ADDON_VERSION,
    name: siteName,
    description: `Direct video streams from ${siteName}`,
    resources: ['stream'],
    types: ['movie'],
    idPrefixes: [
      'tpdb-scene:',
      'stashdb-scene:',
      'javstash-scene:',
      'pmvstash-scene:',
      'fansdb-scene:',
      'porndb:',
      'stash:',
      'javstash:',
      'jstrm:'
    ],
    behaviorHints: { configurable: true, configurationRequired: false }
  };
}

module.exports = {
  ADDON_VERSION,
  METADATA_CATALOGS,
  STUDIO_DIRECTORY,
  TORRENT_PROVIDER_LABELS,
  studioSlug,
  createManifest,
  createTubeHubManifest,
  createTubeSiteManifest
};
