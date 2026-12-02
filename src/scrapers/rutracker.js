const { createTorrentPierScraper } = require('./torrentpier');

module.exports = createTorrentPierScraper({
  id: 'rutracker',
  name: 'RuTracker',
  baseUrl: 'https://rutracker.org',
  cookieEnv: 'RUTRACKER_COOKIE',
  userEnv: 'RUTRACKER_USER',
  passEnv: 'RUTRACKER_PASS'
});
