// vault.js - AES-256-GCM for the sleep history. Same code in the browser
// and in the sync job (both have WebCrypto). The key is 32 random bytes,
// written as 43 base64url characters.

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const makeKey = () =>
  b64(crypto.getRandomValues(new Uint8Array(32)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const looksLikeKey = (s) => /^[A-Za-z0-9_-]{43}$/.test(String(s ?? '').trim());

async function importKey(text) {
  if (!looksLikeKey(text)) throw new Error('That is not a valid sleep key.');
  const raw = unb64(`${text.trim().replace(/-/g, '+').replace(/_/g, '/')}=`);
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(value, keyText) {
  const key = await importKey(keyText);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  let bin = '';
  for (let i = 0; i < ct.length; i += 8192) bin += String.fromCharCode(...ct.subarray(i, i + 8192));
  return { v: 1, iv: b64(iv), ct: btoa(bin) };
}

export async function open(box, keyText) {
  const key = await importKey(keyText);
  if (box?.v !== 1) throw new Error('Unknown data format.');
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
  } catch {
    throw new Error('This key does not open your sleep data.');
  }
  return JSON.parse(new TextDecoder().decode(plain));
}
