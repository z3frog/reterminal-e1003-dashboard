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
 * Seeedash gives a page only ~3 seconds to load, so the calendar is prepared in the
 * background every 10 minutes and served instantly from a cache.
 * One-time setup: run setupAutoRefresh() from the editor (choose it in the function menu, click Run).
 *
 * After editing: Save, then Deploy > Manage deployments > Edit > Version: New version > Deploy.
 */

const CONFIG = {
  // name  = calendar name exactly as in Google Calendar's left sidebar
  // label = what the screen shows
  // style = shading for that calendar's events:
  //         'gray'   light gray fill
  //         'hatch'  diagonal hatching
  //         'dots'   dotted texture
  //         'bar'    white with a thick black bar on the left
  //         'plain'  white, no shading
  calendars: [
    { name: 'My Calendar',            label: 'Me',        style: 'gray'  },
    { name: 'Family',                 label: 'Family',    style: 'plain' },
  ],

  // How many days to show, starting today.
  days: 5,

  // Your time zone.
  timeZone: 'Asia/Hong_Kong',

  // Max timed events listed per day before "+N more".
  maxEventsPerDay: 6,

  // How often the background refresh runs (minutes: 1, 5, 10, 15 or 30).
  refreshMinutes: 10,

  // Secret key. The page only loads when the URL ends with ?key=<this value>.
  // Change it (and redeploy) at any time to cut off old links.
  secret: 'PASTE_SECRET_HERE',
};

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

/** Fast path: cached copy if available, otherwise build now (slower) and cache it. */
function getDataJson_() {
  const cached = CacheService.getScriptCache().get(CACHE_KEY);
  if (cached) return cached;
  return refreshCache();
}

/** Builds the calendar data and stores it. Runs automatically every few minutes. */
function refreshCache() {
  const json = JSON.stringify(buildData_());
  CacheService.getScriptCache().put(CACHE_KEY, json, 21600); // kept up to 6 hours
  if (typeof refreshMealsCache_ === 'function') refreshMealsCache_(); // meal plan (Meals.gs)
  return json;
}

/** Run ONCE from the editor: starts the background refresh and fills the cache. */
function setupAutoRefresh() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'refreshCache') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('refreshCache').timeBased().everyMinutes(CONFIG.refreshMinutes).create();
  refreshCache();
  Logger.log('Background refresh every ' + CONFIG.refreshMinutes + ' minutes is on.');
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
