// Genera un par de claves VAPID (P-256). Uso: node gen-vapid.mjs  → imprime JSON {publicKey, privateKey}
const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const raw = new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey));
const jwk = await crypto.subtle.exportKey('jwk', k.privateKey);
const b64u = (b) => Buffer.from(b).toString('base64url');
console.log(JSON.stringify({ publicKey: b64u(raw), privateKey: jwk.d }));
