/**
 * reTerminal E1003 calendar feed
 * ------------------------------------------------------------
 * Runs free inside YOUR Google account (script.google.com).
 * Reads the calendars listed below and serves:
 *   <web app URL>?key=SECRET               -> the finished page (high-contrast, e-paper friendly)
 *   <web app URL>?key=SECRET&format=json   -> the same data as JSON
 *   <web app URL>?key=SECRET&format=js     -> a script for calendar-upload.html (Seeedash HTML upload)
 *   ...&view=meals&format=js               -> the meal plan (see Meals.gs)
 * Requests without the right key get "Not authorised" and no calendar data.
 *
 * Seeedash gives a page only ~3 seconds to load, so the calendar and meal plan are prepared in the
 * background and served instantly from a cache. If a background run fails, the last good copy stays.
 * One-time setup: run setupAutoRefresh() from the editor (choose it in the function menu, click Run).
 * Check on it any time: run healthReport() and read the log.
 *
 * After editing: Save, then Deploy > Manage deployments > Edit > Version: New version > Deploy.
 */

// Settings live in Config.gs (copy Config.example.gs to start).

const CACHE_KEY = 'calendar_data_v2';

function doGet(e) {
  const params = (e && e.parameter) || {};
  if (!CONFIG.secret || CONFIG.secret === 'PASTE_SECRET_HERE' || params.key !== CONFIG.secret) {
    if (params.format === 'js') {
      return ContentService
        .createTextOutput('document.body.innerHTML = "<h1 style=\\"font:800 90px Arial;padding:60px\\">Not authorised: check the key</h1>";')
        .setMimeType(ContentService.MimeType.JAVASCRIPT);
    }
    return ContentService.createTextOutput('Not authorised');
  }

  if (params.view === 'meals') return mealsResponse_(params); // see Meals.gs

  const json = getDataJson_();

  if (params.format === 'js') {
    // Loaded with a plain <script src> tag so the page is complete before Seeedash takes its snapshot.
    return ContentService
      .createTextOutput('render(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  if (params.format === 'json') {
    return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
  }

  const tpl = HtmlService.createTemplateFromFile('Page');
  tpl.dataJson = json;
  return tpl.evaluate()
    .setTitle('Calendar')
    .addMetaTag('viewport', 'width=1872, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** Fast path: cached copy, then the last good copy kept in script properties, then build now (slow). */
function getDataJson_() {
  const cached = CacheService.getScriptCache().get(CACHE_KEY);
  if (cached) return cached;
  const backup = PropertiesService.getScriptProperties().getProperty(CACHE_KEY);
  if (backup) return backup;
  try { return JSON.stringify(buildData_()); } // first ever request: build now (slower)
  catch (e) { return JSON.stringify({ updated: '--:--', todayLong: '', todayDate: 'Calendar loading…', calendars: [], missing: [], days: [] }); }
}

/**
 * Background refresh of the calendar (runs every CONFIG.refreshMinutes).
 * If Google Calendar has a hiccup, the last good copy stays on screen and the error is only logged,
 * so a failed run never blanks the display.
 */
function refreshCalendar() {
  return runGuarded_('calendar', function () {
    const json = JSON.stringify(withRetry_(buildData_));
    CacheService.getScriptCache().put(CACHE_KEY, json, 21600); // kept up to 6 hours
    if (json.length < 9000) PropertiesService.getScriptProperties().setProperty(CACHE_KEY, json); // long-term backup
    return json;
  });
}

/** Refreshes everything now (calendar and meal plan). Handy to run by hand after changing settings. */
function refreshCache() {
  const json = refreshCalendar();
  if (typeof refreshMeals === 'function') refreshMeals();
  return json;
}

/** Run ONCE from the editor: starts the background refreshes and fills the caches. */
function setupAutoRefresh() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['refreshCache', 'refreshCalendar', 'refreshMeals'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('refreshCalendar').timeBased().everyMinutes(CONFIG.refreshMinutes).create();
  if (typeof refreshMeals === 'function') {
    ScriptApp.newTrigger('refreshMeals').timeBased().everyMinutes(MEALS_CONFIG.refreshMinutes || 15).create();
  }
  refreshCache();
  Logger.log('Background refresh is on: calendar every ' + CONFIG.refreshMinutes + ' min' +
    (typeof refreshMeals === 'function' ? ', meal plan every ' + (MEALS_CONFIG.refreshMinutes || 15) + ' min.' : '.'));
}

/* ---------- Reliability helpers (shared with Meals.gs) ---------- */

/**
 * Runs one refresh job: skips if the same job is already running, records how long it took and
 * any error in script properties (see healthReport), and never throws, so a temporary Google or
 * OneDrive problem doesn't show up as a failed run or replace good data on screen.
 */
function runGuarded_(name, fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) { Logger.log(name + ': another refresh is still running, skipped'); return null; }
  const props = PropertiesService.getScriptProperties();
  const key = 'status_' + name;
  let st = {};
  try { st = JSON.parse(props.getProperty(key) || '{}'); } catch (e) { st = {}; }
  const t0 = Date.now();
  try {
    const out = fn();
    st.lastOk = new Date().toISOString();
    st.lastMs = Date.now() - t0;
    st.failsInARow = 0;
    st.okCount = (st.okCount || 0) + 1;
    return out;
  } catch (err) {
    st.lastError = String(err && err.message || err).slice(0, 300);
    st.lastErrorAt = new Date().toISOString();
    st.lastMs = Date.now() - t0;
    st.failsInARow = (st.failsInARow || 0) + 1;
    st.failCount = (st.failCount || 0) + 1;
    Logger.log(name + ' refresh failed (kept the last good copy): ' + st.lastError);
    return null;
  } finally {
    props.setProperty(key, JSON.stringify(st));
    lock.releaseLock();
  }
}

/** Calls fn, and once more after a short pause if Google returns a temporary error. */
function withRetry_(fn) {
  try { return fn(); } catch (e) {
    Utilities.sleep(3000);
    return fn();
  }
}

/** Run from the editor: shows when each refresh last worked and the last error, if any. */
function healthReport() {
  const props = PropertiesService.getScriptProperties();
  ['calendar', 'meals'].forEach(function (name) {
    const st = JSON.parse(props.getProperty('status_' + name) || '{}');
    Logger.log(name.toUpperCase() + ': last OK ' + (st.lastOk || 'never') + ' (took ' + (st.lastMs != null ? st.lastMs : '?') + ' ms)' +
      ' | OK ' + (st.okCount || 0) + ', failed ' + (st.failCount || 0) + ', failing now: ' + (st.failsInARow || 0) +
      (st.lastError ? ' | last error ' + st.lastErrorAt + ': ' + st.lastError : ''));
  });
}

function buildData_() {
  const tz = CONFIG.timeZone;
  const now = new Date();
  const offset = Utilities.formatDate(now, tz, 'XXX'); // e.g. +08:00
  const todayStr = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const todayStart = new Date(todayStr + 'T00:00:00' + offset);
  const rangeEnd = new Date(todayStart.getTime() + CONFIG.days * 86400000);

  // Day buckets.
  const days = [];
  for (let d = 0; d < CONFIG.days; d++) {
    const start = new Date(todayStart.getTime() + d * 86400000);
    days.push({ start: start, end: new Date(start.getTime() + 86400000), allDay: [], timed: [], seen: {} });
  }

  // One request per calendar for the whole range.
  const found = [];
  CONFIG.calendars.forEach(function (c) {
    const cals = CalendarApp.getCalendarsByName(c.name);
    if (!cals.length) return;
    found.push({ name: c.name, label: c.label || c.name, style: c.style || 'plain' });
    const style = c.style || 'plain';

    cals[0].getEvents(todayStart, rangeEnd).forEach(function (ev) {
      const s = ev.getStartTime();
      const en = ev.getEndTime();
      const title = ev.getTitle();
      const allDayEv = ev.isAllDayEvent();

      days.forEach(function (day) {
        if (!(s < day.end && en > day.start)) return; // not on this day
        const key = title + '|' + s.getTime();
        if (day.seen[key]) return;                   // same event on two calendars
        day.seen[key] = true;

        if (allDayEv) {
          day.allDay.push({ title: title, style: style });
        } else {
          day.timed.push({
            sort: Math.max(s.getTime(), day.start.getTime()),
            start: s < day.start ? 'cont.' : Utilities.formatDate(s, tz, 'HH:mm'),
            end: en > day.end ? '' : Utilities.formatDate(en, tz, 'HH:mm'),
            title: title,
            style: style,
          });
        }
      });
    });
  });

  const outDays = days.map(function (day, d) {
    day.timed.sort(function (a, b) { return a.sort - b.sort; });
    const timed = day.timed.map(function (t) {
      return { start: t.start, end: t.end, title: t.title, style: t.style };
    });
    return {
      label: d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : Utilities.formatDate(day.start, tz, 'EEEE'),
      weekday: Utilities.formatDate(day.start, tz, 'EEE'),
      day: Utilities.formatDate(day.start, tz, 'd'),
      month: Utilities.formatDate(day.start, tz, 'MMM'),
      allDay: day.allDay,
      timed: timed.slice(0, CONFIG.maxEventsPerDay),
      more: Math.max(0, timed.length - CONFIG.maxEventsPerDay),
    };
  });

  return {
    updated: Utilities.formatDate(now, tz, 'HH:mm'),
    todayLong: Utilities.formatDate(now, tz, 'EEEE'),
    todayDate: Utilities.formatDate(now, tz, 'd MMMM yyyy'),
    calendars: found.map(function (c) { return { label: c.label, style: c.style }; }),
    missing: CONFIG.calendars
      .filter(function (c) { return !found.some(function (x) { return x.name === c.name; }); })
      .map(function (c) { return c.name; }),
    days: outDays,
  };
}

/** Run this once from the editor to see your exact calendar names in the log. */
function listMyCalendars() {
  CalendarApp.getAllCalendars().forEach(function (c) { Logger.log(c.getName()); });
}

/** Run once from the editor: logs a random secret to paste into CONFIG.secret. */
function makeSecret() {
  Logger.log(Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
}
