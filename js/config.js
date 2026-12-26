// config.js - where the app reads its data. No secrets belong here.
//
// The sync job force-pushes two files to the `data` branch:
//   nights.json  encrypted sleep history (needs the key saved on the phone)
//   widget.json  the few headline numbers the Home Screen widget shows
// To host the data elsewhere, change DATA_URL and nothing else.

const local = ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname);

export const DATA_URL = local
  ? './_data/'
  : 'https://raw.githubusercontent.com/thisconnor/sleeptracker-/data/';

export const REPO_URL = 'https://github.com/thisconnor/sleeptracker-';
