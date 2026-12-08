#!/usr/bin/env node
/**
 * Runs the real apps-script/Code.gs + Meals.gs inside headless Chromium with mocked Google services
 * (CalendarApp, UrlFetchApp, CacheService, XmlService via DOMParser, ...), and checks the behaviour
 * that matters: week selection, keeping the last good data when Google/OneDrive fail, the secret check,
 * and calendar day bucketing.
 *
 *   python3 tests/make_sample.py && node tests/gas_mock.js
 * Requires: npm i playwright (and `npx playwright install chromium` once)
 * Writes tests/out/*.js: the exact render(...) payloads the Seeedash pages would receive.
 */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SCEN = n => JSON.parse(fs.readFileSync(path.join(__dirname, 'sample', `scenario-${n}.json`), 'utf8'));
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

(async () => {
  const cfgFile = fs.existsSync(path.join(ROOT, 'apps-script/Config.gs')) ? 'apps-script/Config.gs' : 'apps-script/Config.example.gs';
  const gas = read(cfgFile) + '\n' + read('apps-script/Code.gs') + '\n' + read('apps-script/Meals.gs');
  const scenarios = { a: SCEN('current-first'), b: SCEN('next-first'), c: SCEN('week-after-next') };
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const res = await page.evaluate(({ gas, scenarios }) => {
    const results = []; const outputs = {};
    const ok = (name, cond, detail) => results.push({ name, pass: !!cond, detail: detail || '' });

    function wrap(el) { return {
      getChild: (n, ns) => { const c = [...el.children].find(x => x.localName === n && x.namespaceURI === ns.uri); return c ? wrap(c) : null; },
      getChildren: (n, ns) => [...el.children].filter(x => x.localName === n && x.namespaceURI === ns.uri).map(wrap),
      getAttribute: (n, ns) => { const v = ns ? el.getAttributeNS(ns.uri, n) : el.getAttribute(n); return v == null ? null : { getValue: () => v }; },
      getText: () => el.textContent }; }
    function fmt(d, tz, f) {
      const o = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'long' })
        .formatToParts(d).reduce((a, x) => (a[x.type] = x.value, a), {});
      const mon = new Intl.DateTimeFormat('en-GB', { timeZone: tz, month: 'short' }).format(d);
      const map = { yyyy: o.year, 'yyyy-MM-dd': `${o.year}-${o.month}-${o.day}`, 'HH:mm': `${o.hour}:${o.minute}`, EEEE: o.weekday,
        EEE: o.weekday.slice(0, 3), d: String(+o.day), MMM: mon, XXX: '+08:00', 'EEE d MMM': `${o.weekday.slice(0, 3)} ${+o.day} ${mon}`,
        'd MMMM yyyy': `${+o.day} ${new Intl.DateTimeFormat('en-GB', { timeZone: tz, month: 'long' }).format(d)} ${o.year}` };
      return map[f] !== undefined ? map[f] : 'X';
    }

    function makeEnv(parts, opts) {
      const st = { cache: {}, props: {}, fetches: 0, failFetch: false, failCal: false, logs: [] };
      const day = (n, h) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
      const ev = (t, s, e, all) => ({ getTitle: () => t, getStartTime: () => new Date(s), getEndTime: () => new Date(e), isAllDayEvent: () => all });
      const todayHK = fmt(new Date(), 'Asia/Hong_Kong', 'yyyy-MM-dd');
      const at = (n, h) => new Date(new Date(todayHK + 'T00:00:00+08:00').getTime() + n * 864e5 + h * 36e5).toISOString();
      const events = [ev('Morning class', at(0, 9), at(0, 12), false), ev('Overnight trip', at(1, 20), at(2, 10), false), ev('Book week', at(0, 0), at(3, 0), true)];
      const env = {
        XmlService: { getNamespace: (a, b) => ({ uri: b === undefined ? a : b }), parse: s => ({ getRootElement: () => wrap(new DOMParser().parseFromString(s, 'application/xml').documentElement) }) },
        Utilities: { base64EncodeWebSafe: s => btoa(s), formatDate: fmt, sleep: () => {}, getUuid: () => 'u',
          unzip: () => Object.entries(parts).map(([n, c]) => ({ getName: () => n, getDataAsString: () => c })) },
        UrlFetchApp: { fetch: u => { st.fetches++; if (st.failFetch) throw new Error('Address unavailable');
          return { getResponseCode: () => 200, getAllHeaders: () => ({}), getContent: () => [0x50, 0x4B, 3, 4, 0], getBlob: () => ({ setContentType() { return this; } }) }; } },
        CacheService: { getScriptCache: () => ({ get: k => st.cache[k] || null, put: (k, v) => { st.cache[k] = v; } }) },
        PropertiesService: { getScriptProperties: () => ({ getProperty: k => st.props[k] || null, setProperty: (k, v) => { st.props[k] = v; } }) },
        LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
        ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json', JAVASCRIPT: 'js' } },
        Logger: { log: x => st.logs.push(String(x)) },
        CalendarApp: { getCalendarsByName: () => { if (st.failCal) throw new Error('Service error: Calendar'); return [{ getEvents: (a, b) => events.filter(e => e.getStartTime() < b && e.getEndTime() > a) }]; } },
        ScriptApp: { getProjectTriggers: () => [], deleteTrigger: () => {}, newTrigger: n => ({ timeBased: () => ({ everyMinutes: m => ({ create: () => st.logs.push(`TRIGGER ${n} ${m}`) }) }) }) },
        HtmlService: {},
      };
      const src = gas.replace(/shareUrl: '[^']*'/, "shareUrl: 'https://1drv.ms/x/c/test/abc?e=1'").replace(/secret: '[^']*'/, "secret: 'k'");
      const api = new Function(...Object.keys(env), src + ';return {doGet, setupAutoRefresh, refreshMeals, refreshCalendar, healthReport};')(...Object.values(env));
      const get = q => api.doGet({ parameter: Object.assign({ key: 'k' }, q) }).t;
      return { api, st, get, json: q => JSON.parse(get(Object.assign({ format: 'json' }, q))) };
    }

    // --- A: leftmost tab is this week, nothing planned ahead
    let E = makeEnv(scenarios.a.parts); E.api.setupAutoRefresh();
    let t = E.json({ view: 'meals', week: 'this' }), n = E.json({ view: 'meals', week: 'next' });
    ok('A this week = leftmost tab, today highlighted', t.tables && t.tables[0].tab === scenarios.a.tabs[0] && t.highlightToday);
    ok('A next week = "not planned yet" message', n.message === 'Next week not planned yet', n.hint);
    ok('two background jobs created', E.st.logs.some(l => /TRIGGER refreshCalendar/.test(l)) && E.st.logs.some(l => /TRIGGER refreshMeals/.test(l)));
    E.st.fetches = 0; E.api.refreshMeals();
    ok('second meal refresh uses the saved download address (1 fetch)', E.st.fetches === 1, 'fetches=' + E.st.fetches);
    outputs['meals-this'] = E.get({ view: 'meals', week: 'this', format: 'js' });
    outputs['meals-next-not-planned'] = E.get({ view: 'meals', week: 'next', format: 'js' });
    outputs['calendar'] = E.get({ format: 'js' });

    // calendar bucketing
    const cal = E.json({});
    ok('calendar has CONFIG.days days', Array.isArray(cal.days) && cal.days.length > 0, cal.days && cal.days.length + ' days');
    ok('overnight event shows on both days', cal.days[1].timed.some(e => e.title === 'Overnight trip' && e.end === '') && cal.days[2].timed.some(e => e.title === 'Overnight trip' && e.start === 'cont.'));
    ok('multi-day all-day event on each day it covers', [0, 1, 2].every(i => cal.days[i].allDay.some(a => a.title === 'Book week')) && !cal.days.slice(3).some(d => d.allDay.length));

    // failures keep last good data
    const goodMeals = E.st.cache.meals_data_v2, goodCal = E.st.cache.calendar_data_v2;
    E.st.failFetch = true; E.api.refreshMeals();
    ok('OneDrive outage keeps last good meal plan', E.st.cache.meals_data_v2 === goodMeals);
    E.st.failCal = true; E.api.refreshCalendar();
    ok('Calendar outage keeps last good calendar', E.st.cache.calendar_data_v2 === goodCal);
    delete E.st.cache.meals_data_v2; delete E.st.cache.calendar_data_v2;
    const t2 = E.json({ view: 'meals', week: 'this' }), c2 = E.json({});
    ok('expired cache during outage falls back to the saved backup', t2.tables && t2.tables.length === 1 && c2.days && c2.days.length > 0);
    E.api.healthReport();
    ok('healthReport records the failures', E.st.logs.some(l => /MEALS:.*failed 1/.test(l)) && E.st.logs.some(l => /CALENDAR:.*failed 1/.test(l)));

    // secret check
    ok('wrong key -> Not authorised', E.api.doGet({ parameter: { key: 'nope', format: 'json' } }).t === 'Not authorised');
    ok('wrong key (js) -> visible message', /Not authorised/.test(E.api.doGet({ parameter: { format: 'js' } }).t));

    // --- B: next week planned ahead in the leftmost tab
    E = makeEnv(scenarios.b.parts); E.api.setupAutoRefresh();
    t = E.json({ view: 'meals', week: 'this' }); n = E.json({ view: 'meals', week: 'next' });
    ok('B this week = second tab', t.tables && t.tables[0].tab === scenarios.b.tabs[1] && t.highlightToday);
    ok('B next week = leftmost tab', n.tables && n.tables[0].tab === scenarios.b.tabs[0] && n.label === 'Next week' && !n.highlightToday);
    ok('B cells limited to range A1:H7', n.tables[0].rows.length === 7 && n.tables[0].rows.every(r => r.length === 8));
    outputs['meals-next'] = E.get({ view: 'meals', week: 'next', format: 'js' });

    // --- C: next week missing but the week after next exists
    E = makeEnv(scenarios.c.parts); E.api.setupAutoRefresh();
    n = E.json({ view: 'meals', week: 'next' });
    ok('C week after next is NOT shown as next week', n.message === 'Next week not planned yet');

    return { results, outputs };
  }, { gas, scenarios });
  await browser.close();

  for (const [k, v] of Object.entries(res.outputs)) fs.writeFileSync(path.join(__dirname, 'out', k + '.js'), v);
  let fail = 0;
  for (const r of res.results) { if (!r.pass) fail++; console.log((r.pass ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  (' + r.detail + ')' : '')); }
  console.log(`\n${res.results.length - fail}/${res.results.length} passed; payloads in tests/out/`);
  process.exit(fail ? 1 : 0);
})();
