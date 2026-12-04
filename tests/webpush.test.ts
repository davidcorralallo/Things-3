import { describe, expect, it } from 'vitest';
import { b64u, encrypt, vapidAuth } from '../server/src/webpush';
import { decryptPush, makeSubscriber } from './push-helpers';

describe('Web Push', () => {
  it('cifra en aes128gcm y el receptor lo descifra (RFC 8291)', async () => {
    const ua = await makeSubscriber('https://push.example/abc');
    const msg = JSON.stringify({ title: 'Llamar a Ana', body: 'Recordatorio ñ ✓' });
    const body = await encrypt(new TextEncoder().encode(msg), ua.sub);
    expect(await decryptPush(body, ua)).toBe(msg);
  });

  it('firma VAPID verificable con la clave pública', async () => {
    const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = b64u.encode(await crypto.subtle.exportKey('raw', k.publicKey));
    const d = (await crypto.subtle.exportKey('jwk', k.privateKey)).d!;
    const header = await vapidAuth('https://web.push.apple.com/xyz', { publicKey: pub, privateKey: d, subject: 'mailto:test@example.com' });
    const [, jwt, key] = header.match(/^vapid t=([^,]+), k=(.+)$/)!;
    expect(key).toBe(pub);
    const [h, p, s] = jwt.split('.');
    const payload = JSON.parse(new TextDecoder().decode(b64u.decode(p)));
    expect(payload.aud).toBe('https://web.push.apple.com');
    expect(payload.exp).toBeGreaterThan(Date.now() / 1000);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k.publicKey, b64u.decode(s), new TextEncoder().encode(`${h}.${p}`));
    expect(ok).toBe(true);
  });
});
