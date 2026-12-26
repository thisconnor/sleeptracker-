// config.js - where the app reads its data. No secrets belong here.
//
// The sync job force-pushes two files to the `data` branch:
//   nights.json  encrypted sleep history (needs the key saved on the phone)
//   widget.json  the few headline numbers the Home Screen widget shows
// To host the data elsewhere, change dataUrls and nothing else.

const REPO = 'thisconnor/sleeptracker-';
const local = ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname);

// Tried in order. The first is GitHub's file server; when a nearby server of
// theirs is overloaded, the second (GitHub's API) still answers.
export const dataUrls = (file) => (local ? [`./_data/${file}`] : [
  `https://raw.githubusercontent.com/${REPO}/data/${file}`,
  `https://api.github.com/repos/${REPO}/contents/${file}?ref=data`,
]);

export const REPO_URL = `https://github.com/${REPO}`;
