/**
 * Meal plan page for the reTerminal E1003.
 * ------------------------------------------------------------
 * Downloads your Excel workbook from a OneDrive "Anyone with the link can view" share link,
 * finds the week that contains today from each tab's date (cell A1, or the tab name, e.g. "Dec 6-12"),
 * and serves it as a big, high-contrast table.
 *
 *   <web app URL>?key=SECRET&view=meals&week=this&format=js   -> the week containing today (today highlighted)
 *   <web app URL>?key=SECRET&view=meals&week=next&format=js   -> next week, or "Next week not planned yet"
 *   ...&week=last / &week=other                               -> last week / next week if planned, else last week
 *   ...&tab=2                                                 -> a fixed tab by position (1 = leftmost)
 *   ...&format=json                                           -> the same data as JSON
 *
 * Test it: choose testMealPlan in the function menu and click Run, then read the log.
 */

// Settings (MEALS_CONFIG) live in Config.gs.

const MEALS_CACHE_KEY = 'meals_data_v2';

/** Called from doGet in Code.gs. */
function mealsResponse_(params) {
  let json = CacheService.getScriptCache().get(MEALS_CACHE_KEY) ||
    PropertiesService.getScriptProperties().getProperty(MEALS_CACHE_KEY);
  if (!json) {
    try { json = refreshMealsCache_(); }
    catch (err) { json = JSON.stringify({ error: String(err.message || err), updated: Utilities.formatDate(new Date(), CONFIG.timeZone, 'HH:mm') }); }
  }

  const data = JSON.parse(json);
  if (data.tables) {
    const now = new Date();
    const pick = pickWeek_(data.tables, params, Utilities.formatDate(now, CONFIG.timeZone, 'yyyy-MM-dd'));
    if (pick.error) {
      data.error = pick.error;
      data.tables = [];
    } else if (pick.message) {
      data.message = pick.message;
      data.hint = pick.hint || '';
      data.label = pick.label;
      data.tables = [];
    } else {
      data.tables = [data.tables[pick.index]];
      data.label = pick.label;
      data.highlightToday = pick.current;
    }
    data.today = Utilities.formatDate(now, CONFIG.timeZone, 'EEEE');
    data.todayStyle = MEALS_CONFIG.todayStyle || 'invert';
  }
  json = JSON.stringify(data);

  if (params.format === 'json') {
    return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
  }
  return ContentService
    .createTextOutput('render(' + json + ');')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

/**
 * Background refresh of the meal plan (runs every MEALS_CONFIG.refreshMinutes).
 * If OneDrive is slow or fails, the last good meal plan stays on screen and the error is only logged.
 */
function refreshMeals() {
  return runGuarded_('meals', function () {
    try {
      return refreshMealsCache_();
    } catch (err) {
      const cache = CacheService.getScriptCache();
      const old = cache.get(MEALS_CACHE_KEY);
      if (old) cache.put(MEALS_CACHE_KEY, old, 21600); // keep showing the last good copy
      throw err;
    }
  });
}

/** Downloads and parses the workbook now, and stores the result. Throws on failure. */
function refreshMealsCache_() {
  const json = JSON.stringify(buildMealsData_());
  CacheService.getScriptCache().put(MEALS_CACHE_KEY, json, 21600);
  if (json.length < 9000) PropertiesService.getScriptProperties().setProperty(MEALS_CACHE_KEY, json); // long-term backup
  return json;
}

function buildMealsData_() {
  if (!MEALS_CONFIG.shareUrl || MEALS_CONFIG.shareUrl.indexOf('PASTE_') === 0) {
    throw new Error('Add your OneDrive share link to MEALS_CONFIG.shareUrl');
  }
  const book = readWorkbook_(downloadWorkbook_(MEALS_CONFIG.shareUrl), MEALS_CONFIG.tabs);
  const range = parseRange_(MEALS_CONFIG.range);
  return {
    tables: book.sheets.slice(0, MEALS_CONFIG.tabs).map(function (sh) {
      const rows = sliceRange_(sh.rows, range);
      const start = parseWeekStart_((rows[0] || [])[0]) || parseWeekStart_(sh.name);
      return { tab: sh.name, start: start, rows: rows };
    }),
    subRows: MEALS_CONFIG.subRowLabels || [],
    today: Utilities.formatDate(new Date(), CONFIG.timeZone, 'EEEE'),
    updated: Utilities.formatDate(new Date(), CONFIG.timeZone, 'HH:mm'),
  };
}

/* ---------- Which week is which ---------- */

const MONTHS_ = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** "Dec 6-12", "Nov 29-Dec5", "Sept 27 - Oct 3" -> "2026-12-06" (year = whichever is closest to today). */
function parseWeekStart_(text) {
  const m = String(text || '').match(/([A-Za-z]{3,9})\.?\s*(\d{1,2})/);
  if (!m) return null;
  const mon = MONTHS_[m[1].slice(0, 3).toLowerCase()];
  if (mon === undefined) return null;
  const now = new Date();
  const y = Number(Utilities.formatDate(now, CONFIG.timeZone, 'yyyy'));
  let best = null;
  [y - 1, y, y + 1].forEach(function (yr) {
    const d = new Date(Date.UTC(yr, mon, Number(m[2])));
    if (!best || Math.abs(d - now) < Math.abs(best - now)) best = d;
  });
  return Utilities.formatDate(best, 'UTC', 'yyyy-MM-dd');
}

/** Chooses which tab a page shows. Returns {index, label, current} or {error}. */
function pickWeek_(tables, params, todayStr) {
  const DAY = 86400000;
  const ms = function (iso) { return new Date(iso + 'T00:00:00Z').getTime(); };
  const today = ms(todayStr);

  if (params.tab) { // fixed position
    const i = Number(params.tab) - 1;
    if (!tables[i]) return { error: 'There is no tab ' + params.tab };
    const t = tables[i];
    return { index: i, label: '', current: !!t.start && today >= ms(t.start) && today < ms(t.start) + 7 * DAY };
  }

  const dated = tables.map(function (t, i) { return { i: i, s: t.start ? ms(t.start) : null }; })
    .filter(function (x) { return x.s !== null; });
  const week = (params.week || 'this').toLowerCase();

  // No readable dates: fall back to positions (leftmost = this week).
  if (!dated.length) {
    if (week === 'this') return { index: 0, label: '', current: true };
    return tables[1] ? { index: 1, label: '', current: false } : { error: 'Only one tab found' };
  }

  const cur = dated.filter(function (x) { return today >= x.s && today < x.s + 7 * DAY; })[0];
  const pivot = cur ? cur.s : today;
  const future = dated.filter(function (x) { return x.s > pivot; }).sort(function (a, b) { return a.s - b.s; });
  const past = dated.filter(function (x) { return x.s < pivot; }).sort(function (a, b) { return b.s - a.s; });

  const nice = function (t) { return Utilities.formatDate(new Date(t), 'UTC', 'EEE d MMM'); };

  if (week === 'this') {
    if (cur) return { index: cur.i, label: 'This week', current: true };
    return { message: 'No menu for this week yet', label: 'This week',
      hint: 'Checked the ' + tables.length + ' most recent tabs: ' + tables.map(function (t) { return t.tab; }).join(', ') };
  }
  if (week === 'next') {
    // Next week = the tab whose week contains the date exactly 7 days from today.
    const target = today + 7 * DAY;
    const nxt = dated.filter(function (x) { return target >= x.s && target < x.s + 7 * DAY; })[0];
    if (nxt) return { index: nxt.i, label: 'Next week', current: false };
    return { message: 'Next week not planned yet', label: 'Next week',
      hint: cur ? 'Add a tab for the week starting ' + nice(cur.s + 7 * DAY) + ' on the far left' : '' };
  }
  if (week === 'last') return past[0] ? { index: past[0].i, label: 'Last week', current: false } : { error: 'No tab for last week' };
  // 'other': next week if it's ready, otherwise last week
  if (future[0]) return { index: future[0].i, label: 'Next week', current: false };
  if (past[0]) return { index: past[0].i, label: 'Last week', current: false };
  return { error: 'No other week found' };
}

/* ---------- Download from OneDrive ---------- */

function downloadWorkbook_(shareUrl) {
  const withParam = function (u, p) { return u + (u.indexOf('?') >= 0 ? '&' : '?') + p; };
  const notes = [];

  // Fast path: the address that worked last time.
  const known = PropertiesService.getScriptProperties().getProperty('meals_download_url');
  if (known) {
    try {
      const r = fetchFollowingRedirects_(known);
      const b = r.resp.getContent();
      if (r.resp.getResponseCode() === 200 && b.length > 4 && b[0] === 0x50 && b[1] === 0x4B) {
        return r.resp.getBlob().setContentType('application/zip');
      }
      notes.push('saved address: ' + r.trail.join(' > '));
    } catch (e) {
      notes.push('saved address: ' + e.message);
    }
  }

  const candidates = [withParam(shareUrl, 'download=1')];

  // Newer OneDrive links redirect to onedrive.live.com/:x:/g/personal/...; ask that page for the file.
  try {
    const first = UrlFetchApp.fetch(shareUrl, { followRedirects: false, muteHttpExceptions: true });
    const loc = headerValue_(first.getAllHeaders(), 'Location');
    if (loc) {
      const m = shareUrl.match(/[?&]e=([^&]+)/);
      const clean = loc.split('?')[0];
      if (m) candidates.push(clean + '?e=' + m[1] + '&download=1');
      candidates.push(withParam(loc, 'download=1'));
    }
  } catch (e) {
    notes.push('resolve: ' + e.message);
  }
  candidates.push('https://api.onedrive.com/v1.0/shares/u!' +
    Utilities.base64EncodeWebSafe(shareUrl).replace(/=+$/, '') + '/root/content');

  const props = PropertiesService.getScriptProperties();
  const started = Date.now();
  for (let i = 0; i < candidates.length; i++) {
    if (Date.now() - started > 90000) { notes.push('gave up after 90 s'); break; } // stay far below the 6-minute limit
    try {
      const r = fetchFollowingRedirects_(candidates[i]);
      const bytes = r.resp.getContent();
      if (r.resp.getResponseCode() === 200 && bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4B) {
        if (candidates[i] !== known) props.setProperty('meals_download_url', candidates[i]);
        return r.resp.getBlob().setContentType('application/zip'); // .xlsx files are zip archives
      }
      notes.push('try ' + (i + 1) + ': ' + r.trail.join(' > ') + ' (not a workbook)');
    } catch (e) {
      notes.push('try ' + (i + 1) + ': ' + e.message);
    }
  }
  throw new Error('Could not download the workbook. ' + notes.join(' | '));
}

/** Follows redirects one hop at a time, carrying cookies between hops (OneDrive needs this). */
function fetchFollowingRedirects_(url) {
  const cookies = {};
  const trail = [];
  for (let hop = 0; hop < 10; hop++) {
    const headers = {};
    const jar = Object.keys(cookies).map(function (k) { return k + '=' + cookies[k]; }).join('; ');
    if (jar) headers.Cookie = jar;
    const resp = UrlFetchApp.fetch(url, { followRedirects: false, muteHttpExceptions: true, headers: headers });
    const code = resp.getResponseCode();
    const all = resp.getAllHeaders();
    trail.push(url.split('/')[2] + ' ' + code);
    [].concat(headerValue_(all, 'Set-Cookie') || []).forEach(function (c) {
      const kv = String(c).split(';')[0];
      const i = kv.indexOf('=');
      if (i > 0) cookies[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
    });
    const loc = headerValue_(all, 'Location');
    if (code >= 300 && code < 400 && loc) {
      url = /^https?:/i.test(loc) ? loc : url.split('/').slice(0, 3).join('/') + (loc.charAt(0) === '/' ? '' : '/') + loc;
      continue;
    }
    return { resp: resp, trail: trail };
  }
  throw new Error('Too many redirects: ' + trail.join(' > '));
}

function headerValue_(headers, name) {
  const key = Object.keys(headers).filter(function (k) { return k.toLowerCase() === name.toLowerCase(); })[0];
  return key ? headers[key] : null;
}

/* ---------- Read the .xlsx ---------- */

const NS_MAIN = XmlService.getNamespace('http://schemas.openxmlformats.org/spreadsheetml/2006/main');
const NS_REL = XmlService.getNamespace('r', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships');
const NS_PKG = XmlService.getNamespace('http://schemas.openxmlformats.org/package/2006/relationships');

function readWorkbook_(zipBlob, count) {
  const files = {};
  Utilities.unzip(zipBlob).forEach(function (b) { files[b.getName().replace(/^\//, '')] = b; });
  const xml = function (name) {
    const f = files[name];
    return f ? XmlService.parse(f.getDataAsString('UTF-8')).getRootElement() : null;
  };

  // Relationship id -> worksheet path
  const rels = {};
  const relRoot = xml('xl/_rels/workbook.xml.rels');
  relRoot.getChildren('Relationship', NS_PKG).forEach(function (r) {
    let target = r.getAttribute('Target').getValue();
    target = target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target;
    rels[r.getAttribute('Id').getValue()] = target;
  });

  const shared = readSharedStrings_(xml('xl/sharedStrings.xml'));
  const dateStyles = readDateStyles_(xml('xl/styles.xml'));

  // Sheets in tab order (workbook.xml lists them left to right); skip hidden tabs.
  const sheets = [];
  xml('xl/workbook.xml').getChild('sheets', NS_MAIN).getChildren('sheet', NS_MAIN).forEach(function (s) {
    const state = s.getAttribute('state');
    if (state && state.getValue() !== 'visible') return;
    const path = rels[s.getAttribute('id', NS_REL).getValue()];
    sheets.push({ name: s.getAttribute('name').getValue(), path: path });
  });
  if (!sheets.length) throw new Error('No visible tabs found in the workbook');

  // Read only the leftmost tabs that will be shown; keep all names for testMealPlan().
  sheets.slice(0, count || 1).forEach(function (sh) { sh.rows = readSheet_(xml(sh.path), shared, dateStyles); });
  return { sheets: sheets };
}

function readSharedStrings_(root) {
  if (!root) return [];
  return root.getChildren('si', NS_MAIN).map(function (si) {
    const t = si.getChild('t', NS_MAIN);
    if (t) return t.getText();
    return si.getChildren('r', NS_MAIN).map(function (r) {
      const rt = r.getChild('t', NS_MAIN);
      return rt ? rt.getText() : '';
    }).join('');
  });
}

/** Returns a set of style indexes that format numbers as dates. */
function readDateStyles_(root) {
  const dates = {};
  if (!root) return dates;
  const custom = {};
  const numFmts = root.getChild('numFmts', NS_MAIN);
  if (numFmts) {
    numFmts.getChildren('numFmt', NS_MAIN).forEach(function (f) {
      const code = f.getAttribute('formatCode').getValue().replace(/"[^"]*"|\[[^\]]*\]/g, '');
      custom[f.getAttribute('numFmtId').getValue()] = /[dy]/i.test(code) || /m{3,}/i.test(code);
    });
  }
  const xfs = root.getChild('cellXfs', NS_MAIN);
  if (xfs) {
    xfs.getChildren('xf', NS_MAIN).forEach(function (xf, i) {
      const id = Number(xf.getAttribute('numFmtId') ? xf.getAttribute('numFmtId').getValue() : 0);
      if ((id >= 14 && id <= 17) || id === 22 || custom[String(id)]) dates[i] = true;
    });
  }
  return dates;
}

function readSheet_(root, shared, dateStyles) {
  const grid = [];
  const data = root.getChild('sheetData', NS_MAIN);
  if (!data) return grid;
  data.getChildren('row', NS_MAIN).forEach(function (row) {
    const rIdx = Number(row.getAttribute('r').getValue()) - 1;
    row.getChildren('c', NS_MAIN).forEach(function (c) {
      const ref = c.getAttribute('r').getValue();
      const col = colIndex_(ref.replace(/\d+/g, ''));
      const type = c.getAttribute('t') ? c.getAttribute('t').getValue() : 'n';
      const style = c.getAttribute('s') ? Number(c.getAttribute('s').getValue()) : 0;
      const v = c.getChild('v', NS_MAIN);
      let text = '';
      if (type === 's' && v) text = shared[Number(v.getText())] || '';
      else if (type === 'inlineStr') {
        const is = c.getChild('is', NS_MAIN);
        text = is ? is.getChildren('t', NS_MAIN).map(function (t) { return t.getText(); }).join('') : '';
      } else if (type === 'b' && v) text = v.getText() === '1' ? 'TRUE' : 'FALSE';
      else if (v) {
        text = v.getText();
        if (type === 'n' && dateStyles[style] && !isNaN(Number(text))) {
          const d = new Date(Math.round((Number(text) - 25569) * 86400000));
          text = Utilities.formatDate(d, 'UTC', 'EEE d MMM');
        } else if (type === 'n' && !isNaN(Number(text))) {
          text = String(Math.round(Number(text) * 100) / 100);
        }
      }
      if (!grid[rIdx]) grid[rIdx] = [];
      grid[rIdx][col] = text;
    });
  });
  return grid;
}

function colIndex_(letters) {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}

/** 'A1:H7' -> {r0:0, r1:6, c0:0, c1:7} */
function parseRange_(a1) {
  const m = String(a1).toUpperCase().match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
  if (!m) throw new Error('MEALS_CONFIG.range should look like A1:H7');
  return { r0: Number(m[2]) - 1, r1: Number(m[4]) - 1, c0: colIndex_(m[1]), c1: colIndex_(m[3]) };
}

/** Cuts the range out of a sheet, keeping blank cells so the grid stays aligned. */
function sliceRange_(grid, rg) {
  const out = [];
  for (let r = rg.r0; r <= rg.r1; r++) {
    const row = grid[r] || [];
    const vals = [];
    for (let c = rg.c0; c <= rg.c1; c++) vals.push(row[c] == null ? '' : String(row[c]).trim());
    out.push(vals);
  }
  return out;
}

/** Run from the editor to check the download and see what will be shown. */
function testMealPlan() {
  const book = readWorkbook_(downloadWorkbook_(MEALS_CONFIG.shareUrl), MEALS_CONFIG.tabs);
  const range = parseRange_(MEALS_CONFIG.range);
  Logger.log('Tabs (left to right): ' + book.sheets.map(function (s) { return s.name; }).join(' | '));
  book.sheets.slice(0, MEALS_CONFIG.tabs).forEach(function (sh) {
    const rows = sliceRange_(sh.rows, range);
    const start = parseWeekStart_((rows[0] || [])[0]) || parseWeekStart_(sh.name);
    Logger.log('--- Tab: ' + sh.name + '  (week starting ' + (start || 'unknown') + ')');
    rows.slice(0, 2).forEach(function (r) { Logger.log(r.join(' | ').replace(/\n/g, ' / ')); });
  });
  const data = JSON.parse(refreshMealsCache_());
  const todayStr = Utilities.formatDate(new Date(), CONFIG.timeZone, 'yyyy-MM-dd');
  ['this', 'next'].forEach(function (w) {
    const p = pickWeek_(data.tables, { week: w }, todayStr);
    Logger.log('Page "' + w + '" shows: ' + (p.error ? 'ERROR ' + p.error : p.message ? '"' + p.message + '"' : data.tables[p.index].tab + ' (' + p.label + ')'));
  });
  Logger.log('Meal plan cached and ready.');
}
