const crypto = require('crypto');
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
  let sizeCell = row.find('td.tor-size').first();
  if (!sizeCell.length) {
    sizeCell = row.find('td').filter((_, el) => {
      const td = $(el);
      return td.find('a.tr-dl').length > 0 || (td.find('u').length > 0 && /GB|MB|KB|TB|ГБ|МБ|КБ|ТБ/i.test(td.text()));
    }).first();
  }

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

function skipBencodeValue(buf, offset) {
  if (offset >= buf.length) return -1;
  const ch = buf[offset];
  if (ch === 0x69) { // 'i'
    const end = buf.indexOf(0x65, offset + 1); // 'e'
    return end === -1 ? -1 : end + 1;
  }
  if (ch === 0x6c || ch === 0x64) { // 'l' or 'd'
    let pos = offset + 1;
    while (pos < buf.length && buf[pos] !== 0x65) {
      if (ch === 0x64) {
        pos = skipBencodeValue(buf, pos); // key
        if (pos === -1) return -1;
      }
      pos = skipBencodeValue(buf, pos); // value
      if (pos === -1) return -1;
    }
    return pos < buf.length && buf[pos] === 0x65 ? pos + 1 : -1;
  }
  if (ch >= 0x30 && ch <= 0x39) { // string '<len>:<data>'
    const colon = buf.indexOf(0x3a, offset);
    if (colon === -1) return -1;
    const len = parseInt(buf.subarray(offset, colon).toString('ascii'), 10);
    if (!Number.isFinite(len) || len < 0) return -1;
    const next = colon + 1 + len;
    return next <= buf.length ? next : -1;
  }
  return -1;
}

function extractTorrentInfoHash(data) {
  const buf = Buffer.isBuffer(data)
    ? data
    : (data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? Buffer.from(data) : null);
  if (!buf || buf.length < 10 || buf[0] !== 0x64) return null; // must start with 'd'

  let pos = 1;
  while (pos < buf.length && buf[pos] !== 0x65) {
    const colon = buf.indexOf(0x3a, pos);
    if (colon === -1) return null;
    const keyLen = parseInt(buf.subarray(pos, colon).toString('ascii'), 10);
    if (!Number.isFinite(keyLen) || keyLen < 0) return null;
    const keyStart = colon + 1;
    const keyEnd = keyStart + keyLen;
    if (keyEnd > buf.length) return null;

    const key = buf.subarray(keyStart, keyEnd).toString('utf8');
    const valStart = keyEnd;
    const valEnd = skipBencodeValue(buf, valStart);
    if (valEnd === -1) return null;

    if (key === 'info') {
      return crypto.createHash('sha1').update(buf.subarray(valStart, valEnd)).digest('hex');
    }
    pos = valEnd;
  }
  return null;
}

function extractTopicId(href) {
  const match = String(href || '').match(/[?&]t=(\d+)/);
  return match ? match[1] : null;
}

function resolveDetailUrl(baseUrl, href) {
  if (/^https?:\/\//i.test(href)) return href;
  const cleanHref = href.replace(/^\.\//, '').replace(/^\/+/, '');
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
          let infoHash = null;
          const topicId = extractTopicId(item.href);

          if (topicId) {
            try {
              const dlRes = await client.get(`${baseUrl}/forum/dl.php?t=${topicId}`, {
                timeout: 6000,
                responseType: 'arraybuffer',
                headers: {
                  Cookie: cookie,
                  Referer: resolveDetailUrl(baseUrl, item.href)
                }
              });
              infoHash = extractTorrentInfoHash(dlRes.data);
            } catch (dlErr) {
              // Fall back to topic page magnet extraction
            }
          }

          if (!infoHash) {
            const detailRes = await requestHtml(resolveDetailUrl(baseUrl, item.href), {
              timeout: 6000,
              responseType: 'arraybuffer',
              headers
            });
            const detailHtml = decodeHtml(detailRes.data);
            infoHash = extractMagnetHash(detailHtml);
          }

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
  extractTorrentInfoHash,
  decodeHtml
};
