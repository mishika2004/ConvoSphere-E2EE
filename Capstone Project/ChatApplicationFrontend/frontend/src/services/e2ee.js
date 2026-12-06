// e2ee.js - client-side end-to-end encryption for ConvoSphere.
// Browser-native only (window.crypto.subtle): ECDH P-256 -> HKDF-SHA256 -> AES-256-GCM.
//
// Design
//  * Each user has ONE long-term ECDH key pair per browser. The private key is created
//    non-extractable and kept in IndexedDB, so old chat history stays readable after reload.
//  * The public key is published to the server (POST /keys). The server only stores/relays it.
//  * For a pair (A, B) both sides derive the same AES-256-GCM key:
//        Z = ECDH(myPrivate, peerPublic)  ->  HKDF-SHA256(salt = H(sorted pubkeys), info = label|userA|userB)
//  * Every message uses a fresh random 96-bit IV. AAD binds the sender and receiver names,
//    so the server cannot re-address a ciphertext to someone else.
//  * Stored/transmitted string:  "e2ee1:" + base64( IV(12) || ciphertext || GCM tag(16) )
//  * Messages without the "e2ee1:" prefix (old history) are shown as plain text.

export const PREFIX = "e2ee1:";
const LABEL = "bt0251-e2ee-v1";
const CURVE = { name: "ECDH", namedCurve: "P-256" };
const te = new TextEncoder();
const td = new TextDecoder();

export const toB64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const cmp = (a, b) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
const concat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a, 0); o.set(b, a.length); return o; };

export class E2EEError extends Error {
  constructor(code, message) { super(message); this.name = "E2EEError"; this.code = code; }
}

/**
 * @param {object}   deps
 * @param {{get(name):Promise<any>, put(name,value):Promise<void>}} deps.storage  private-key store (IndexedDB in the app)
 * @param {(username:string, publicKeyB64:string)=>Promise<void>}   deps.publishKey
 * @param {(username:string)=>Promise<string|null>}                 deps.fetchPeerKey   returns base64 public key or null
 * @param {{getItem(k):string|null, setItem(k,v):void}} [deps.kv]   trust-on-first-use memory (localStorage)
 * @param {(peer:string)=>void} [deps.onPeerKeyChanged]
 */
export function createE2EE({ storage, publishKey, fetchPeerKey, kv, onPeerKeyChanged }) {
  const identities = new Map();   // username -> Promise<{privateKey, publicRaw}>
  const sessions = new Map();     // "me|peer" -> Promise<{key, fingerprint}>
  const seenIvs = new Map();      // iv(b64) -> message id   (duplicate / replay detection)

  function ensureIdentity(username) {
    if (!identities.has(username)) {
      const p = (async () => {
        const stored = await storage.get(username);
        if (stored?.privateKey && stored?.publicRaw) {
          return { privateKey: stored.privateKey, publicRaw: new Uint8Array(stored.publicRaw) };
        }
        const kp = await crypto.subtle.generateKey(CURVE, false, ["deriveBits"]); // private key non-extractable
        const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)); // 65 bytes
        await storage.put(username, { privateKey: kp.privateKey, publicRaw: Array.from(publicRaw) });
        await publishKey(username, toB64(publicRaw));
        return { privateKey: kp.privateKey, publicRaw };
      })();
      p.catch(() => identities.delete(username));
      identities.set(username, p);
    }
    return identities.get(username);
  }

  function getSession(me, peer) {
    const id = `${me}|${peer}`;
    if (!sessions.has(id)) {
      const p = (async () => {
        const mine = await ensureIdentity(me);
        const peerB64 = await fetchPeerKey(peer);
        if (!peerB64) throw new E2EEError("PEER_NO_KEY", `${peer} has not enabled encryption yet. Ask them to log in once.`);
        const peerRaw = fromB64(peerB64);
        if (cmp(mine.publicRaw, peerRaw) === 0) throw new E2EEError("SAME_KEY", "Peer public key equals own key");

        // importKey rejects any point that is not on P-256 (invalid-curve protection)
        const peerKey = await crypto.subtle.importKey("raw", peerRaw, CURVE, false, []);
        const Z = await crypto.subtle.deriveBits({ name: "ECDH", public: peerKey }, mine.privateKey, 256);

        const [lo, hi] = cmp(mine.publicRaw, peerRaw) < 0 ? [mine.publicRaw, peerRaw] : [peerRaw, mine.publicRaw];
        const salt = await sha256(concat(lo, hi));
        const [u1, u2] = [me, peer].sort();
        const hkdfKey = await crypto.subtle.importKey("raw", Z, "HKDF", false, ["deriveKey"]);
        const key = await crypto.subtle.deriveKey(
          { name: "HKDF", hash: "SHA-256", salt, info: te.encode(`${LABEL}|${u1}|${u2}`) },
          hkdfKey, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);

        const digest = await sha256(concat(salt, te.encode(`${u1}|${u2}`)));
        const hex = Array.from(digest.subarray(0, 8), (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
        const fingerprint = hex.match(/.{4}/g).join("-");

        // Trust-on-first-use: warn if the peer's key changed since we last saw it.
        if (kv) {
          const k = `e2ee_fp_${me}_${peer}`;
          const old = kv.getItem(k);
          if (old && old !== fingerprint && onPeerKeyChanged) onPeerKeyChanged(peer);
          kv.setItem(k, fingerprint);
        }
        return { key, fingerprint };
      })();
      p.catch(() => sessions.delete(id));
      sessions.set(id, p);
    }
    return sessions.get(id);
  }

  const aad = (sender, receiver) => te.encode(`e2ee1|${sender}|${receiver}`);

  async function encryptMessage(me, peer, text) {
    const { key } = await getSession(me, peer);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad(me, peer), tagLength: 128 }, key, te.encode(text)));
    return PREFIX + toB64(concat(iv, ct));
  }

  /** record = {_id, sender, receiver, message}. Returns plaintext (or the raw text for legacy messages). */
  async function decryptMessage(me, record) {
    const text = record.message;
    if (typeof text !== "string" || !text.startsWith(PREFIX)) return text;      // legacy plaintext
    const peer = record.sender === me ? record.receiver : record.sender;
    const { key } = await getSession(me, peer);
    const frame = fromB64(text.slice(PREFIX.length));
    if (frame.length < 12 + 16) throw new E2EEError("BAD_FRAME", "Frame too short");
    const ivB64 = toB64(frame.subarray(0, 12));
    const prev = seenIvs.get(ivB64);
    if (prev !== undefined && prev !== record._id) throw new E2EEError("REPLAY", "Duplicate IV: possible replay");
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: frame.subarray(0, 12), additionalData: aad(record.sender, record.receiver), tagLength: 128 },
      key, frame.subarray(12));                                                  // throws if tag check fails
    seenIvs.set(ivB64, record._id);
    return td.decode(pt);
  }

  async function getFingerprint(me, peer) { return (await getSession(me, peer)).fingerprint; }

  return { ensureIdentity, getSession, encryptMessage, decryptMessage, getFingerprint };
}
