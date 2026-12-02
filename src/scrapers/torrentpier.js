const cheerio = require('cheerio');
const { client, requestHtml } = require('../utils/http');
const { extractInfoHash, parseSizeToBytes } = require('../utils/parser');

const MAX_RESULTS = 6;
const SESSION_TTL_MS = 30 * 60 * 1000;
const cp1251Decoder = new TextDecoder('windows-1251');

function decodeHtml(data) {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data) || data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    return cp1251Decoder.decode(data);
  }
  return '';
}

function parseCookiePairs(setCookieHeader) {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : (setCookieHeader ? [setCookieHeader] : []);
  const pairs = [];
  for (const entry of list) {
    const first = String(entry).split(';')[0].trim();
    if (first && first.includes('=')) pairs.push(first);
  }
  return pairs.join('; ');
}

function parseTorrentPierSize(row, $) {
  const sizeCell = row.find('td.tor-size');
  const rawBytes = parseInt(sizeCell.find('u').first().text().trim(), 10);
  if (Number.isFinite(rawBytes) && rawBytes > 0) return rawBytes;

  const text = (sizeCell.find('a.tr-dl').text() || sizeCell.text() || '')
    .replace(/\u00a0/g, ' ')
    .replace(/ТБ/gi, 'TB')
    .replace(/ГБ/gi, 'GB')
    .replace(/МБ/gi, 'MB')
    .replace(/КБ/gi, 'KB')
    .replace(/Б/gi, 'B')
    .trim();
  return parseSizeToBytes(text);
}

function parseSearchRows(html) {
  const $ = cheerio.load(html);
  const items = [];

  $('#tor-tbl tbody tr, table.forumline tbody tr').each((_, el) => {
    if (items.length >= MAX_RESULTS) return false;
    const row = $(el);
    const titleLink = row.find('a.tLink, a.med.tLink').first();
    const rawTitle = titleLink.text().replace(/\s+/g, ' ').trim();
    const href = titleLink.attr('href');
    if (!rawTitle || !href) return;

    const seedersText = row.find('b.seedmed, td.seedmed').first().text().trim();
    const seeders = parseInt(seedersText, 10) || 0;
    const sizeBytes = parseTorrentPierSize(row, $);

    items.push({ rawTitle, href, seeders, sizeBytes });
  });

  return items;
}

function extractMagnetHash(html) {
  if (!html) return null;
  const $ = cheerio.load(html);
  const href = $('a.magnet-link, a[href^="magnet:?xt=urn:btih:"]').first().attr('href');
  const match = href || html.match(/magnet:\?xt=urn:btih:[a-zA-Z0-9]{32,40}/i)?.[0];
  return extractInfoHash(match);
}

function resolveDetailUrl(baseUrl, href) {
  if (/^https?:\/\//i.test(href)) return href;
  const cleanHref = href.replace(/^\/+/, '');
  if (cleanHref.startsWith('forum/')) {
    return `${baseUrl}/${cleanHref}`;
  }
  return `${baseUrl}/forum/${cleanHref}`;
}

/**
 * Create a TorrentPier (phpBB2-based) tracker scraper for RuTracker / PornoLab.
 * Authentication uses `<PREFIX>_COOKIE` or `<PREFIX>_USER` + `<PREFIX>_PASS`.
 */
function createTorrentPierScraper({ id, name, baseUrl, cookieEnv, userEnv, passEnv }) {
  let cachedCookie = '';
  let cachedAt = 0;

  async function getCookieHeader() {
    const envCookie = (process.env[cookieEnv] || '').trim();
    if (envCookie) return envCookie;

    if (cachedCookie && Date.now() - cachedAt < SESSION_TTL_MS) {
      return cachedCookie;
    }

    const username = (process.env[userEnv] || '').trim();
    const password = (process.env[passEnv] || '').trim();
    if (!username || !password) return '';

    const body = new URLSearchParams({
      login_username: username,
      login_password: password,
      login: 'Вход',
      redirect: 'tracker.php'
    }).toString();

    const res = await client.post(`${baseUrl}/forum/login.php`, body, {
      timeout: 8000,
      maxRedirects: 0,
      validateStatus: status => status >= 200 && status < 400,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Referer': `${baseUrl}/forum/login.php`
      }
    });

    const cookie = parseCookiePairs(res.headers?.['set-cookie']);
    if (cookie) {
      cachedCookie = cookie;
      cachedAt = Date.now();
    }
    return cookie;
  }

  async function search(query) {
    const cookie = await getCookieHeader();
    if (!cookie) return [];

    const searchUrl = `${baseUrl}/forum/tracker.php?nm=${encodeURIComponent(query)}`;
    const headers = {
      Cookie: cookie,
      Referer: `${baseUrl}/forum/tracker.php`
    };

    const res = await requestHtml(searchUrl, {
      timeout: 8000,
      responseType: 'arraybuffer',
      maxRedirects: 0,
      validateStatus: status => status >= 200 && status < 400,
      headers
    });

    if (res.status >= 300 && res.status < 400) {
      // Session expired and redirected to login.php
      cachedCookie = '';
      return [];
    }

    const html = decodeHtml(res.data);
    const topRows = parseSearchRows(html);
    if (topRows.length === 0) return [];

    const results = [];
    await Promise.allSettled(
      topRows.map(async (item) => {
        try {
          const detailRes = await requestHtml(resolveDetailUrl(baseUrl, item.href), {
            timeout: 6000,
            responseType: 'arraybuffer',
            headers
          });
          const detailHtml = decodeHtml(detailRes.data);
          const infoHash = extractMagnetHash(detailHtml);
          if (infoHash) {
            results.push({
              rawTitle: item.rawTitle,
              infoHash,
              sizeBytes: item.sizeBytes,
              seeders: item.seeders,
              source: name
            });
          }
        } catch (err) {
          // Skip failed topic pages without failing the whole provider
        }
      })
    );

    return results;
  }

  return { id, name, search };
}

module.exports = {
  createTorrentPierScraper,
  parseSearchRows,
  extractMagnetHash,
  decodeHtml
};
