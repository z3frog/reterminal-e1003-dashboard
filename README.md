# reTerminal E1003 family dashboard

Glanceable pages for a [Seeed reTerminal E1003](https://wiki.seeedstudio.com/getting_started_with_reterminal_e1003/)
(10.3" 16-level grayscale e-paper, 1872 × 1404) running Seeed's **SenseCraft Seeedash** firmware:

1. **Calendar**: the next few days from several Google Calendars, in big, high-contrast text, with each calendar shaded differently.
2. **Meal plan, this week**: the week that contains today, read from an Excel workbook on OneDrive, with today's column inverted (black).
3. **Meal plan, next week**: next week's tab, or "Next week not planned yet".

Everything runs for free inside your own Google account (Google Apps Script), so there's no server to host.

## How it works

```
Google Calendar ─┐
                 ├─> Apps Script web app (refreshes a cache every 10 min) ─> <script src> ─> Seeedash HTML widget ─> E1003
OneDrive .xlsx ──┘
```

* Seeedash's HTML widget waits only about **3 seconds** for a page to load before taking its snapshot, so the script pre-builds everything on a
  10-minute timer and answers from a cache. Each page loads its data with a plain `<script src>` tag so the
  data is in place before the snapshot is taken.
* The meal plan downloads the workbook from a OneDrive "Anyone with the link can view" share link, unzips the `.xlsx`
  and reads cells `A1:H7` from the 3 leftmost tabs. Each tab's week comes from the date in A1 (or the tab name), e.g. `Dec 6-12`.
* Pages size their text to the largest size that fits without splitting a word.

## Files

| Path | What it is |
|---|---|
| `apps-script/Config.example.gs` | All settings. Copy to `Config.gs` (git-ignored) and fill in |
| `apps-script/Code.gs` | Calendar feed, web app entry point (`doGet`), background refresh, secret-key check |
| `apps-script/Meals.gs` | Meal plan: OneDrive download, `.xlsx` reader, this/next week selection |
| `apps-script/Page.html` | Calendar page served directly by the web app (optional) |
| `seeedash/calendar-upload.html` | Upload to a Seeedash HTML widget for the calendar |
| `seeedash/meals-this-week-upload.html` | Upload for the "this week" meal page |
| `seeedash/meals-next-week-upload.html` | Upload for the "next week" meal page |
| `apps-script/appsscript.json`, `.claspignore` | Apps Script manifest and clasp settings (for deploying from the command line) |
| `source/` | Page templates, embedded Inter font (OFL) and `build.py`, which regenerates the files above |
| `tests/` | `npm test` runs the real script against mocked Google services. `npm run render` draws the pages to PNG |
| `CLAUDE.md` | Project notes for Claude Code (architecture, constraints, commands) |

## Setup

### 1. Google Apps Script

1. Go to [script.google.com](https://script.google.com) → **New project**.
2. Paste `Code.gs` into the Code file. Add an HTML file named **Page** (`Page.html`), and script files named **Meals** (`Meals.gs`) and **Config**
   (the contents of `Config.example.gs`). Or use clasp, below.
3. In `Config.gs`, edit `CONFIG.calendars` to list your calendar names (exactly as shown in Google Calendar's sidebar), the labels to show, and a
   shading style for each (`gray`, `hatch`, `dots`, `bar`, `plain`). Set `timeZone`.
4. Run `makeSecret` and paste the logged value into `CONFIG.secret`.
5. In `Config.gs`, set `MEALS_CONFIG.shareUrl` to your OneDrive share link ("Anyone with the link can view"), and adjust `range` and `subRowLabels`.
6. Run `setupAutoRefresh` once and allow the permissions it asks for. Then run `testMealPlan` to check the OneDrive download.
7. **Deploy → New deployment → Web app**, with *Execute as: Me* and *Who has access: Anyone*. Copy the `/exec` web address,
   removing any `/u/1/` from it.

After any later change, deploy a new version of the same deployment (**Deploy → Manage deployments → Edit → New version**) so the address stays the same.

### 1b. Or deploy from the command line with clasp

```bash
cp apps-script/Config.example.gs apps-script/Config.gs      # then edit it
npm i -g @google/clasp && clasp login                        # enable the Apps Script API at script.google.com/home/usersettings first
echo '{"scriptId":"<your script id>","rootDir":"apps-script"}' > .clasp.json
clasp push                                                   # uploads Config.gs, Code.gs, Meals.gs, Page.html, appsscript.json
clasp deploy -i <deployment id> -d "update"                  # updates the existing web app; the address stays the same
```

The deployment ID is the `AKfyc…` part of your `/exec` address. `clasp push` replaces all project files with your local ones.

### 2. Seeedash

1. In each file in `seeedash/`, replace `PASTE_WEB_APP_URL_HERE` and `PASTE_SECRET_HERE`.
2. In [SenseCraft Seeedash](https://sensecraft.seeed.cc/hmi), create one reTerminal E1003 design per page, then add **Data → HTML → File Upload** with
   preview size **1872 × 1404**. Apply each design and add it to the device playlist.
3. Use the white buttons on the device to switch between pages.

Web app endpoints (all need `?key=SECRET`):

| Query | Returns |
|---|---|
| `&format=js` / `&format=json` | calendar |
| `&view=meals&week=this&format=js` | this week's meal plan |
| `&view=meals&week=next&format=js` | next week's meal plan, or "not planned yet" |

## Maintenance guide

### Everyday use

* **New week:** add a new tab at the far left of the workbook, with its date in A1 (e.g. `Dec 13-19`). The meal pages pick it up within about 10 minutes.
  Only the 3 leftmost tabs are searched.
* **Updated time:** each page shows `Updated HH:MM` in the top right. If it's hours old, refreshes are failing or have stopped: run `healthReport`, then `setupAutoRefresh` if needed.
* **Refresh now:** press the green button on the device. For fresher data, run `refreshCache` in the script editor first.
* **Health check:** run `healthReport` in the editor. It shows when the calendar and meal-plan refreshes last worked, how long they took, how many have failed, and the last error.
* **Background refreshes:** two timed jobs, `refreshCalendar` (every `CONFIG.refreshMinutes`) and `refreshMeals` (every `MEALS_CONFIG.refreshMinutes`).
  A failed run keeps the last good data on screen, and the failure is only recorded (see `healthReport`). So a few failures in the
  Executions list are harmless. The last good copy is also kept in script properties, so the pages still work if the 6-hour cache expires during a long outage.

### Common changes

| Change | Where | Then |
|---|---|---|
| Add/remove a calendar, rename a label, change shading | `Config.gs` → `CONFIG.calendars` | deploy new version, run `refreshCache` |
| Number of days shown / events per day | `Config.gs` → `days`, `maxEventsPerDay` | deploy new version, run `refreshCache` |
| Time zone | `Config.gs` → `timeZone` | deploy new version |
| Which cells of each tab are shown | `Config.gs` → `MEALS_CONFIG.range` (e.g. `A1:H7`) | deploy new version, run `testMealPlan` |
| Rows drawn as gray sub-rows | `Config.gs` → `MEALS_CONFIG.subRowLabels` | deploy new version |
| How today stands out (`invert` / `outline` / `dim`) | `Config.gs` → `MEALS_CONFIG.todayStyle` | deploy new version |
| How many leftmost tabs are searched | `Config.gs` → `MEALS_CONFIG.tabs` | deploy new version |
| How often each refresh runs | `CONFIG.refreshMinutes`, `MEALS_CONFIG.refreshMinutes` (1, 5, 10, 15 or 30) | run `setupAutoRefresh` |
| Page layout, fonts, colours | `source/*.html` → `python3 build.py` | re-upload the `seeedash/*.html` files (no redeploy needed) |
| Rotate the secret | `Config.gs` → `CONFIG.secret` | deploy new version, re-fill and re-upload all 3 Seeedash files |

**"Deploy new version"** means `clasp push` then `clasp deploy -i <deployment id>`, or in the editor **Deploy → Manage deployments → pencil → Version: New version → Deploy**.
Never use *New deployment* for updates, because that creates a new web address.

### Troubleshooting

| Shown on the device | Cause | Fix |
|---|---|---|
| `Not authorised: check the key` | key in the Seeedash file doesn't match `CONFIG.secret` | re-copy the full secret into the file and re-upload |
| `Calendar unavailable` / `Meal plan unavailable` (no detail) | the script returned an error page: usually new permissions not granted, or a deployment problem | run `setupAutoRefresh` in the editor, allow permissions, deploy a new version |
| `Meal plan unavailable` + `Could not download the workbook…` | OneDrive link not shared as "Anyone with the link can view", or OneDrive changed its links | re-share, update `shareUrl`, run `testMealPlan` |
| `No menu for this week yet` | none of the 3 leftmost tabs has a date in A1/tab name covering today | check the date text in A1 (e.g. `Dec 6-12`) |
| `Next week not planned yet` | normal: next week's tab hasn't been added | add the tab on the far left |
| `can't open this page` | Seeedash's ~3 s load limit was exceeded (usually a slow Google start-up) | it normally fixes itself at the next refresh. If it keeps happening, check `setupAutoRefresh` is running |
| `Not found: <calendar>` (calendar page) | calendar name doesn't match | run `listMyCalendars` and copy the exact name |
| Browser shows "Sorry, unable to open the file" | `/u/1/` in the address (signed into several Google accounts) | remove `/u/1` or test in an Incognito window |

**Quick health check:** open `<web app address>?key=<secret>&format=json` in an Incognito window. Calendar data (`{"updated":…`) means the script works.

### Quotas (free Google account)

The background jobs make about 240 runs a day (calendar every 10 min, meal plan every 15 min) plus each device page load, a few seconds each: the 10-minute refresh plus each device page load. That's well within the free Apps Script limits
(6 min per run, 90 min of timed runs per day, 20,000 outside fetches per day). Nothing is ever billed.

## Keep these private

The secret, the web app address and the OneDrive share link are **not** in this repo. They live in `apps-script/Config.gs`, `.clasp.json` and `private/`,
which are all git-ignored. Run `npm test` before pushing changes.
To revoke access, change `CONFIG.secret` and deploy a new version.

## Rebuilding the pages

```
cd source && python3 build.py
```

This regenerates `apps-script/Page.html` and the three `seeedash/*.html` files from the templates, with the fonts embedded.
