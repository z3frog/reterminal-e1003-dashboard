/**
 * Example settings. Copy this file to Config.gs (which git ignores) and fill in your own values:
 * calendar names, your secret (run makeSecret), and your OneDrive share link.
 * Only Config.gs is pushed to Apps Script; this example is skipped (see .claspignore).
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

const MEALS_CONFIG = {
  // OneDrive: right-click the file > Share > "Anyone with the link can view" > Copy link.
  shareUrl: 'PASTE_ONEDRIVE_SHARE_LINK_HERE',

  // How many of the most recent tabs (from the left) to look through for this / next week.
  tabs: 3,

  // Cells to show from each tab.
  range: 'A1:H7',

  // Rows whose first cell matches one of these are drawn as lighter sub-rows.
  subRowLabels: ['Kids'],

  // How today's column stands out:
  //   'invert'  black column with white text, and wider (strongest)
  //   'outline' thick black frame, bigger text, and wider
  //   'dim'     other days drawn in gray, today in black, and wider
  todayStyle: 'invert',

  // How often the meal plan is re-downloaded from OneDrive (minutes: 5, 10, 15 or 30).
  refreshMinutes: 15,
};
