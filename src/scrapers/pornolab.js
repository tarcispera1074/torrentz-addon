const { createTorrentPierScraper } = require('./torrentpier');

module.exports = createTorrentPierScraper({
  id: 'pornolab',
  name: 'PornoLab',
  baseUrl: 'https://pornolab.net',
  cookieEnv: 'PORNOLAB_COOKIE',
  userEnv: 'PORNOLAB_USER',
  passEnv: 'PORNOLAB_PASS'
});
