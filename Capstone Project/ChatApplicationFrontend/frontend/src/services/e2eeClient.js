// e2eeClient.js - wires the E2EE service to the real app (IndexedDB, backend API, toasts).
import toast from "react-hot-toast";
import api from "./api";
import { createE2EE } from "./e2ee";

// Set VITE_E2EE=false in .env to run the old plain-text mode (used as the benchmark baseline).
export const E2EE_ENABLED = import.meta.env.VITE_E2EE !== "false";

const DB = "convosphere-e2ee";
const STORE = "keys";
const openDb = () =>
  new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const storage = {
  async get(name) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const r = db.transaction(STORE).objectStore(STORE).get(name);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  },
  async put(name, value) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(value, name);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};

export const e2ee = createE2EE({
  storage,
  publishKey: async (username, publicKey) => {
    await api.post("/keys", { username, publicKey });
  },
  fetchPeerKey: async (username) => {
    try {
      const res = await api.get(`/keys/${encodeURIComponent(username)}`);
      return res.data.publicKey || null;
    } catch (err) {
      if (err.response?.status === 404) return null;
      throw err;
    }
  },
  kv: window.localStorage,
  onPeerKeyChanged: (peer) =>
    toast.error(`Security code for ${peer} changed. Verify it with them before sharing anything sensitive.`, { duration: 8000 }),
});
