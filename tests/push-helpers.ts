// Simula el lado del navegador en Web Push: crea una suscripción y descifra mensajes.
import { b64u } from '../server/src/webpush';
import type { Bytes } from '../server/src/webpush';

const te = new TextEncoder();

export interface Subscriber {
  sub: { endpoint: string; p256dh: string; auth: string };
  keys: CryptoKeyPair;
  auth: Bytes;
  pub: Bytes;
}

export async function makeSubscriber(endpoint: string): Promise<Subscriber> {
  const keys = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { sub: { endpoint, p256dh: b64u.encode(pub), auth: b64u.encode(auth) }, keys, auth, pub };
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, n: number) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, n * 8));
}

export async function decryptPush(body: Bytes, s: Subscriber): Promise<string> {
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPub = body.slice(21, 21 + idlen);
  const cipher = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey } as any, s.keys.privateKey, 256));
  const info = new Uint8Array([...te.encode('WebPush: info\0'), ...s.pub, ...asPub]);
  const ikm = await hkdf(s.auth, shared, info, 32);
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher));
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  if (plain[end] !== 2) throw new Error('Delimitador de relleno incorrecto');
  return new TextDecoder().decode(plain.slice(0, end));
}
