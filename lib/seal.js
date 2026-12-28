// Sealing, shared by the command line (Node) and the viewer (browser). Standard Web Crypto only:
// a fresh P-256 key per file, ECDH with the reader's public key, HKDF-SHA-256, AES-256-GCM.
// Writers hold only the public key, so a stolen laptop config can't open past logs.
const C = globalThis.crypto, EC = { name: 'ECDH', namedCurve: 'P-256' }, MAGIC = new TextEncoder().encode('LBK1');
export const SIZE = 8192;                                  // every file, busy or empty
const HEAD = 4 + 8 + 65, IV = 12, TAG = 16, ROOM = SIZE - HEAD - IV - TAG;
export const CAPACITY = ROOM - 4;                          // bytes of JSON one file can hold
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const raw = async k => new Uint8Array(await C.subtle.exportKey('raw', k));
const publicOnly = ({ kty, crv, x, y }) => ({ kty, crv, x, y });
const importPublic = jwk => C.subtle.importKey('jwk', publicOnly(jwk), EC, true, []);
const keyId = async pub => new Uint8Array(await C.subtle.digest('SHA-256', pub)).slice(0, 8);

async function derive(priv, pub, epk, rpk, use) {
  const bits = await C.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
  const k = await C.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return C.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: cat(epk, rpk), info: MAGIC }, k, { name: 'AES-GCM', length: 256 }, false, use);
}
export async function keygen() {
  const { privateKey, publicKey } = await C.subtle.generateKey(EC, true, ['deriveBits']);
  const { kty, crv, x, y, d } = await C.subtle.exportKey('jwk', privateKey);
  return { publicKey: publicOnly(await C.subtle.exportKey('jwk', publicKey)), readKey: { kty, crv, x, y, d } };
}
/** Turns the read key into one this browser can use but no script can copy out. */
export async function openKey(jwk) {
  if (!jwk?.d) throw Error('That is not a read key.');
  const rpk = await raw(await importPublic(jwk));
  return { priv: await C.subtle.importKey('jwk', { ...publicOnly(jwk), d: jwk.d }, EC, false, ['deriveBits']), rpk, id: await keyId(rpk) };
}
export async function seal(obj, recipient) {
  const body = new TextEncoder().encode(JSON.stringify(obj));
  if (body.length > CAPACITY) throw Error('too big for one file');
  const plain = new Uint8Array(ROOM); new DataView(plain.buffer).setUint32(0, body.length); plain.set(body, 4);
  const to = await importPublic(recipient), rpk = await raw(to), eph = await C.subtle.generateKey(EC, true, ['deriveBits']), epk = await raw(eph.publicKey);
  const head = cat(MAGIC, await keyId(rpk), epk), iv = C.getRandomValues(new Uint8Array(IV));
  const ct = await C.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, await derive(eph.privateKey, to, epk, rpk, ['encrypt']), plain);
  return cat(head, iv, new Uint8Array(ct));
}
export const looksSealed = b => b.length === SIZE && MAGIC.every((x, i) => b[i] === x);
/** Null if it was sealed for a different key. Throws if it was altered. */
export async function open(bytes, key) {
  if (!looksSealed(bytes)) throw Error('not a sealed file');
  if (!key.id.every((x, i) => bytes[4 + i] === x)) return null;
  const head = bytes.slice(0, HEAD), epk = head.slice(12), iv = bytes.slice(HEAD, HEAD + IV);
  const pub = await C.subtle.importKey('raw', epk, EC, true, []);
  const plain = new Uint8Array(await C.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: head }, await derive(key.priv, pub, epk, key.rpk, ['decrypt']), bytes.slice(HEAD + IV)));
  return JSON.parse(new TextDecoder().decode(plain.slice(4, 4 + new DataView(plain.buffer).getUint32(0))));
}
