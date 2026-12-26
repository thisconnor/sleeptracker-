// auth.mjs - run once on your Mac: node sync/auth.mjs
// Asks Google for read-only access to your sleep, then stores what the sync
// job needs as GitHub repository secrets. It never prints a secret.

import { createServer } from 'node:http';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { makeKey } from '../js/vault.js';
import { SCOPE } from './google.mjs';

const REPO = 'thisconnor/sleeptracker-';
const REDIRECT = 'http://127.0.0.1:8765/callback';
const url64 = (b) => b.toString('base64url');
const gh = (args, input) => execFileSync('gh', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const hasGh = (() => { try { gh(['auth', 'status']); return true; } catch { return false; } })();
const NEW_SECRET = `https://github.com/${REPO}/settings/secrets/actions/new`;

// With the GitHub command line tool, secrets go straight in. Without it, each
// one is put on the clipboard for the GitHub page, and never shown here.
async function setSecret(name, value) {
  if (hasGh) { gh(['secret', 'set', name, '--repo', REPO], value); console.log(`  saved ${name}`); return; }
  execFileSync('pbcopy', { input: value });
  execFileSync('open', [NEW_SECRET]);
  await ask(`  ${name}: copied. On the GitHub page, type that name, paste into Secret, press "Add secret". Then press Return here. `);
}

async function ask(question, { hidden = false } = {}) {
  // For a hidden answer, readline draws to a stream that goes nowhere.
  const output = hidden ? new Writable({ write(_chunk, _enc, done) { done(); } }) : process.stdout;
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  if (hidden) process.stdout.write(question);
  const answer = (await rl.question(hidden ? '' : question)).trim();
  rl.close();
  if (hidden) console.log('');
  return answer;
}

console.log(`In Google Cloud, your "Web application" client needs this redirect address:\n  ${REDIRECT}\n`);
const clientId = await ask('Client ID: ');
const clientSecret = await ask('Client secret (hidden): ', { hidden: true });

const verifier = url64(randomBytes(48));
const state = url64(randomBytes(16));
const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
  client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', scope: SCOPE,
  access_type: 'offline', prompt: 'consent', state,
  code_challenge: url64(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
})}`;

const code = await new Promise((resolve, reject) => {
  const server = createServer((req, res) => {
    const u = new URL(req.url, REDIRECT);
    if (u.pathname !== '/callback') { res.writeHead(404).end(); return; }
    const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
    res.writeHead(200, { 'Content-Type': 'text/plain' })
      .end(ok ? 'Done. You can close this tab.' : 'That did not work. Check the terminal.');
    server.close();
    if (ok) resolve(ok); else reject(new Error(u.searchParams.get('error') ?? 'Google sent no code.'));
  }).listen(8765, '127.0.0.1');
  console.log('\nOpening Google. Pick the account your Fitbit Air uses.');
  try { execFileSync('open', [authUrl]); } catch { console.log(authUrl); }
});

const res = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  body: new URLSearchParams({
    client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier,
    redirect_uri: REDIRECT, grant_type: 'authorization_code',
  }),
});
const body = await res.json();
if (!body.refresh_token) {
  console.error(`Google gave no lasting access (${body.error ?? 'no refresh token'}).`);
  process.exit(1);
}

console.log('\nSaving to GitHub:');
await setSecret('GOOGLE_CLIENT_ID', clientId);
await setSecret('GOOGLE_CLIENT_SECRET', clientSecret);
await setSecret('GOOGLE_REFRESH_TOKEN', body.refresh_token);

// Keep an existing key: a new one could not open the data already saved.
const haveKey = hasGh
  ? /^SLEEP_KEY\b/m.test(gh(['secret', 'list', '--repo', REPO]))
  : /^y/i.test(await ask('Have you already saved a SLEEP_KEY from an earlier run? (y/N) '));
if (haveKey) {
  console.log('  kept your existing SLEEP_KEY');
} else {
  const key = makeKey();
  await setSecret('SLEEP_KEY', key);
  try {
    execFileSync('pbcopy', { input: key });
    console.log('\nYour sleep key is on the clipboard. Paste it into your password manager now.\nThe app asks for it once on your phone, and GitHub will not show it again.');
  } catch { console.log(`\nSave this sleep key in your password manager:\n${key}`); }
}
console.log('\nLast step: GitHub > Actions > Sleep sync > Run workflow.');
