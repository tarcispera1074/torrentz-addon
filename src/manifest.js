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

const METADATA_CATALOGS = [
  { source: 'tpdb', label: 'PornDB', hasStudioDirectory: true },
  { source: 'stashdb', label: 'StashDB', hasStudioDirectory: true },
  { source: 'javstash', label: 'JAVStash', hasStudioDirectory: false },
  { source: 'pmvstash', label: 'PMV Stash', hasStudioDirectory: false },
  { source: 'fansdb', label: 'FansDB', hasStudioDirectory: false }
];

/**
 * Build the adult-only manifest, exposing one independently searchable catalog
 * for each Stash-Box source configured with a key.
 */
function createManifest(config = DEFAULT_CONFIG) {
  const sources = new Set(config.metadataSources || []);
  const catalogs = METADATA_CATALOGS
    .filter(({ source }) => sources.has(source) && config.metadataApiKeys?.[source])
    .map(({ source, label, hasStudioDirectory }) => ({
      type: 'movie',
      id: `torrentz_${source}`,
      name: `Torrentz: ${label}`,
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

  const id = 'community.torrentz.addon';
  let name = 'Torrentz';
  const description = 'Adult scene metadata with torrent results from enabled providers';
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

/** A single TubeHub stream addon aggregating the selected direct video sites. */
function createTubeHubManifest(config = DEFAULT_CONFIG) {
  if (!Array.isArray(config.tubeSites) || config.tubeSites.length === 0) return null;

  return {
    id: 'community.torrentz.tubehub',
    version: ADDON_VERSION,
    name: 'TubeHub',
    description: 'Direct video streams from selected TubeHub websites',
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
  createManifest,
  createTubeHubManifest,
  createTubeSiteManifest
};
