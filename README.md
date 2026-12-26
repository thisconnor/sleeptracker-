# Sleep

My sleep debt, energy and plan for tonight, from a Fitbit Air. One user, no server, no accounts.

```
Fitbit Air > Google Health app > Google Health API > GitHub Actions > data branch > web app and widget
```

- `.github/workflows/sync.yml` runs `sync/run.mjs` every 30 minutes. It reads the last 14 days of sleep (120 on the first run), works out the numbers and force-pushes one commit to the `data` branch.
- `nights.json` on that branch is the full history, encrypted with AES-256-GCM. `widget.json` is readable by anyone and holds only: sleep debt, last night's date and total, tonight's bedtime, sleep need, when the last sleep ended, and whether the sync is healthy.
- The web app is static files. It downloads both, and opens the history with a key pasted once per device.
- `js/compute.js` does the maths for both the app and the widget, so they cannot disagree.
- `config.json` holds the settings (sleep need, wake target, caffeine gap, repayment, time zone).

## Set up

1. **Google Cloud**: enable the *Google Health API*. On the consent screen, set the app to **In production** (in Testing, access expires after 7 days). Create an OAuth client of type **Web application** with the redirect address `http://127.0.0.1:8765/callback`.
2. **Mac**: run `node sync/auth.mjs`. (With [`gh`](https://cli.github.com) signed in it saves the secrets for you; without it, it walks you through pasting them.) Approve with the Google account the Fitbit uses. The script stores the secrets in GitHub and puts your sleep key on the clipboard. Save the key in a password manager.
3. **Optional, RISE nights**: add a repository secret `SEED_NIGHTS`, one night per line as `wake-date bed-wake [asleep] [+naps]`, for example `2026-12-24 01:30-09:05 7:10 +0:45`. They only fill days without Fitbit data.
4. **GitHub**: Actions > Sleep sync > Run workflow.
5. **iPhone**: open the site in Safari, Share > Add to Home Screen, open it from there and paste the key.

Keep Bluetooth and Background App Refresh on for Google Health, and don't swipe it closed.

## The maths

- **Sleep debt**: need minus sleep over 14 nights. Last night counts in full (about 15% of the total weight) and older nights fade, so a steady one-hour shortfall settles near 6.5 hours. Naps and long nights pay it down. RISE describes the same window and weight but does not publish its formula, so expect close, not identical.
- **Missing nights** are treated as unknown, not as perfect. With 7 or more recorded nights they are assumed to be like the rest. Below that the app says it is a rough guess.
- **Tonight**: wake target minus need minus repayment (a fifth of the debt, at most 60 minutes). Still up after midnight, "tonight" is the night you are in.
- **Corrections**: Google is the source of truth. A night that first arrives half finished is replaced, and an edit or deletion in Google Health carries over.

## Good to know

- The key is kept in the browser's storage for `thisconnor.github.io`, which every site under that address shares. Don't host other people's scripts there.
- GitHub's timer is best effort and can run late.
- The job fails, and GitHub emails, once per new problem rather than every half hour.

## Develop

```sh
npm test                          # maths and sync, no network
python3 -m http.server 8000       # then open http://localhost:8000/#demo
```
