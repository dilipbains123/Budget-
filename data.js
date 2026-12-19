// Data layer: one store, two backends.
//  - Demo backend: saves to this device (localStorage). Used until Firebase is configured.
//  - Cloud backend: Firebase Auth (email/password) + Firestore, synced across devices, offline-capable.
import { firebaseConfig } from "./firebase-config.js";

const FB_VERSION = "11.0.2";
const FB = (m) => `https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-${m}.js`;
const COLLECTIONS = ["sections", "items", "income"];
const DEMO_KEY = "budget-app-demo-v1";

export const cloudEnabled = !!firebaseConfig.apiKey && firebaseConfig.apiKey !== "PASTE_ME";

export const state = {
  ready: false,
  user: null, // cloud mode only
  sections: [],
  items: [],
  income: [],
  settings: { currency: "$" },
};

const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { listeners.forEach((fn) => fn(state)); }

export const newId = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

const today = () => new Date().toISOString().slice(0, 10);

export function starterSections() {
  return [
    { name: "Bills & Rent", icon: "🏠", color: "#5b7cfa", type: "spending", order: 0, monthlyLimit: null },
    { name: "Groceries", icon: "🛒", color: "#22a06b", type: "spending", order: 1, monthlyLimit: null },
    { name: "Subscriptions", icon: "📺", color: "#c26bf5", type: "subscription", order: 2, monthlyLimit: null },
    { name: "Fun & Eating Out", icon: "🎉", color: "#f5a524", type: "spending", order: 3, monthlyLimit: null },
    { name: "Emergency Fund", icon: "🛟", color: "#14b8a6", type: "savings", order: 4, goal: null, currentValue: null },
    { name: "Investments", icon: "📈", color: "#0ea5e9", type: "savings", order: 5, goal: null, currentValue: null },
  ].map((s) => ({ id: newId(), ...s }));
}

// ---------------- Demo backend ----------------
const demo = {
  load() {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        COLLECTIONS.forEach((c) => (state[c] = d[c] || []));
        state.settings = { ...state.settings, ...(d.settings || {}) };
      } else {
        state.sections = starterSections();
        demo.save();
      }
    } catch (e) {
      console.error("Could not read saved data", e);
    }
    state.ready = true;
    emit();
  },
  save() {
    const { sections, items, income, settings } = state;
    localStorage.setItem(DEMO_KEY, JSON.stringify({ sections, items, income, settings }));
  },
  async put(col, obj) {
    const list = state[col];
    const i = list.findIndex((x) => x.id === obj.id);
    if (i >= 0) list[i] = obj; else list.push(obj);
    demo.save(); emit();
  },
  async del(col, id) {
    state[col] = state[col].filter((x) => x.id !== id);
    demo.save(); emit();
  },
  async putSettings(s) { state.settings = s; demo.save(); emit(); },
};

// ---------------- Cloud backend ----------------
let fb = null; // { auth, db, fns }
let unsubs = [];

async function loadFirebase() {
  if (fb) return fb;
  // Prefer copies bundled inside the app (works offline, used by the iPhone app); fall back to Google's CDN.
  const load = (src) => Promise.all(["app", "auth", "firestore"].map((m) => import(src(m))));
  let mods;
  try { mods = await load((m) => `./vendor/firebase-${m}.js`); } catch { mods = await load(FB); }
  const [appM, authM, fsM] = mods;
  const app = appM.initializeApp(firebaseConfig);
  const auth = authM.getAuth(app);
  let db;
  try {
    db = fsM.initializeFirestore(app, {
      localCache: fsM.persistentLocalCache({ tabManager: fsM.persistentMultipleTabManager() }),
    });
  } catch {
    db = fsM.getFirestore(app);
  }
  fb = { auth, db, authM, fsM };
  return fb;
}

function userRef(...path) {
  return fb.fsM.doc(fb.db, "users", state.user.uid, ...path);
}
function userCol(col) {
  return fb.fsM.collection(fb.db, "users", state.user.uid, col);
}

function startCloudListeners() {
  stopCloudListeners();
  const { fsM } = fb;
  const pending = new Set([...COLLECTIONS, "settings"]);
  const confirmed = new Set(); // loaded from the server, not just the offline cache
  const markLoaded = (k, fromCache) => {
    pending.delete(k);
    if (!fromCache) confirmed.add(k);
    if (!pending.size) state.ready = true;
    if (confirmed.has("sections") && confirmed.has("settings")) maybeSeed();
    emit();
  };
  COLLECTIONS.forEach((col) => {
    unsubs.push(fsM.onSnapshot(userCol(col), (snap) => {
      state[col] = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      markLoaded(col, snap.metadata.fromCache);
    }, (err) => console.error(col, err)));
  });
  unsubs.push(fsM.onSnapshot(userRef("meta", "settings"), (snap) => {
    state.settings = { currency: "$", ...(snap.exists() ? snap.data() : {}) };
    markLoaded("settings", snap.metadata.fromCache);
  }, (err) => console.error("settings", err)));
}

function stopCloudListeners() { unsubs.forEach((u) => u()); unsubs = []; }

let seeding = false;
async function maybeSeed() {
  if (seeding || state.sections.length || state.settings.seeded) return;
  seeding = true;
  // Fixed ids so two devices seeding at once can't create duplicates
  for (const [i, s] of starterSections().entries()) await cloud.put("sections", { ...s, id: "starter-" + i });
  await cloud.putSettings({ ...state.settings, seeded: true });
}

const cloud = {
  async put(col, obj) {
    const { id, ...rest } = obj;
    // Firestore rejects undefined values
    Object.keys(rest).forEach((k) => rest[k] === undefined && delete rest[k]);
    await fb.fsM.setDoc(fb.fsM.doc(userCol(col), id), rest);
  },
  async del(col, id) { await fb.fsM.deleteDoc(fb.fsM.doc(userCol(col), id)); },
  async putSettings(s) { await fb.fsM.setDoc(userRef("meta", "settings"), s); },
};

// ---------------- Public API ----------------
const backend = () => (cloudEnabled ? cloud : demo);

export async function init() {
  if (!cloudEnabled) {
    // Ask the browser to keep this data permanently instead of clearing it when space runs low
    navigator.storage?.persist?.().catch(() => {});
    demo.load();
    return;
  }
  try {
    await loadFirebase();
  } catch (e) {
    console.error(e);
    state.loadError = "Couldn't reach the sync service. Check your internet connection and reopen the app.";
    state.ready = true; emit();
    return;
  }
  fb.authM.onAuthStateChanged(fb.auth, (user) => {
    state.user = user;
    state.ready = false;
    COLLECTIONS.forEach((c) => (state[c] = []));
    if (user) startCloudListeners();
    else { stopCloudListeners(); state.ready = true; }
    emit();
  });
}

export async function signIn(email, password) {
  await fb.authM.signInWithEmailAndPassword(fb.auth, email, password);
}
export async function signUp(email, password) {
  await fb.authM.createUserWithEmailAndPassword(fb.auth, email, password);
}
export async function resetPassword(email) {
  await fb.authM.sendPasswordResetEmail(fb.auth, email);
}
export async function signOut() {
  stopCloudListeners();
  await fb.authM.signOut(fb.auth);
}

export const save = (col, obj) => backend().put(col, { ...obj, id: obj.id || newId() });
export const remove = (col, id) => backend().del(col, id);
export const saveSettings = (patch) => backend().putSettings({ ...state.settings, ...patch });

export async function removeSection(id) {
  const items = state.items.filter((i) => i.sectionId === id);
  for (const it of items) await remove("items", it.id);
  await remove("sections", id);
}

export function exportData() {
  const { sections, items, income, settings } = state;
  return { app: "budget-app", version: 1, exportedAt: new Date().toISOString(), sections, items, income, settings };
}

export async function importData(data, { replace }) {
  if (!data || !Array.isArray(data.sections)) throw new Error("This doesn't look like a budget backup file.");
  if (replace) {
    for (const c of COLLECTIONS) for (const x of [...state[c]]) await remove(c, x.id);
  }
  for (const c of COLLECTIONS) for (const x of data[c] || []) await save(c, x);
  if (data.settings) await saveSettings({ currency: data.settings.currency || state.settings.currency });
}

export { today };
