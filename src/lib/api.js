/* ============ Central API client — talks to Hostinger backend ============ */

/* moved from shared hosting to the VPS — the old address forwards here too */
export const API_BASE = "https://salesforce.eurobond.co.in/crm-api";
if (typeof window !== "undefined") { try { window.__EB_API_BASE__ = API_BASE; } catch {} }

const TOKEN_KEY = "eb_token";
const USER_KEY = "eb_user";

export const auth = {
  get token() { return localStorage.getItem(TOKEN_KEY) || ""; },
  get user() { try { return JSON.parse(localStorage.getItem(USER_KEY) || "null"); } catch { return null; } },
  set user(u) { try { localStorage.setItem(USER_KEY, JSON.stringify(u || {})); } catch {} },
  set(token, user) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    try { clearApiCache(); } catch {}
  },
  clear() { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); try { clearApiCache(); } catch {} },
  /* built-in owner account (no server round-trip) — full access to every module */
  setOwner(user) {
    localStorage.setItem(TOKEN_KEY, "OWNER-LOCAL");
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  get isOwner() { const u = this.user; return !!(u && u.owner); },
  get isLoggedIn() { return !!this.token; },
};

/* "Saving…" while a write is on its way.

   Every screen used to decide for itself whether to say anything, so some said
   "Saving…", some went quiet and some looked as though nothing had happened
   until the row appeared. The request layer is the one place that knows a write
   is in flight, so it is counted here and anything listening can show it.

   Background writes are left out: the phone posts its position every few
   minutes and registers for notifications on its own, and announcing those
   would put "Saving…" on the screen while nobody was saving anything. */
const QUIET_WRITES = [
  "/attendance.php?action=points",
  "/attendance.php?action=gpsstatus",
  "/attendance.php?action=save_address",
  "push",
  "whatsapp",
  "indiamart.php",
  "mail.php",
  /* logging in and talking to EUVA are POST requests, but they are not a
     "save" — each has its own loader (the login button, the chat "…"), so the
     full-screen "Saving…" badge must not cover the screen for them. */
  "/auth.php?action=login",
  "/auth.php?action=admin_login",
  "/auth.php?action=send_otp",
  "/auth.php?action=verify_otp",
  "gemini.php",
  /* opening a screen quietly records which screen was visited — that is not a
     save, so it must not flash "Saving…" over a page that is only loading. */
  "/activity.php?action=log",
];
let writesInFlight = 0;
let writeWord = "Saving";
const saveWatchers = new Set();
function tellSaveWatchers() {
  const busy = writesInFlight > 0;
  saveWatchers.forEach((fn) => { try { fn(busy, writeWord); } catch {} });
}
export function onSaving(fn) {
  saveWatchers.add(fn);
  try { fn(writesInFlight > 0, writeWord); } catch {}
  return () => saveWatchers.delete(fn);
}

async function req(path, { method = "GET", body, isForm = false, timeout } = {}) {
  const isWrite = method !== "GET" && !QUIET_WRITES.some((q) => path.includes(q));
  if (isWrite) {
    /* changing something that is already there reads as "Updating…", a new row
       as "Saving…" — the same spinner, the right word */
    if (writesInFlight === 0) writeWord = (method === "PUT" || path.includes("action=update")) ? "Updating" : "Saving";
    writesInFlight++;
    tellSaveWatchers();
  }
  try {
    return await reqRaw(path, { method, body, isForm, timeout });
  } finally {
    if (isWrite) { writesInFlight = Math.max(0, writesInFlight - 1); tellSaveWatchers(); }
  }
}

async function reqRaw(path, { method = "GET", body, isForm = false, timeout } = {}) {
  const headers = {};
  if (auth.token) headers.Authorization = "Bearer " + auth.token;
  let payload;
  if (isForm) {
    payload = body; // FormData
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let res, data;
  /* Reaching the server and understanding its reply are two different failures,
     and they used to be reported as one.

     The reply was read as JSON inside the same guard as the request, so a
     server that answered perfectly well — with a PHP warning, an nginx error
     page, an upload refused for being too large — came out as "Network error,
     check internet". People then checked their internet, which was fine, and
     the actual message from the server was never seen by anybody. Now only a
     request that never arrived says that, and a reply that is not JSON is
     repeated back with its status code, so the real reason is on screen. */
  try {
    /* abort after 25s so the UI never hangs forever (e.g. slow SMTP on OTP send) */
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout || 25000);
    try {
      res = await fetch(API_BASE + path, { method, headers, body: payload, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    if (e.name === "AbortError") throw new Error("Server is taking too long. Please try again.");
    throw new Error("Network error — check internet or try again");
  }
  /* The reply is read with .json() first, and only a reply that is not JSON is
     read again as text to quote it back.

     Order matters on the phone. CapacitorHttp replaces fetch with a native
     bridge there, and its Response is not the browser's: .json() is the method
     it is built around, while .text() and .clone() cannot be relied on. Reading
     as text first would have worked in every browser and could have left four
     hundred phones unable to reach the server at all. So the proven path runs
     first, and the nicer message is best effort — a reply whose body cannot be
     read a second time still reports its status code, which is the part that
     says what went wrong. */
  try {
    data = await res.json();
  } catch {
    let raw = "";
    try { raw = await res.text(); } catch { /* body already read, or no text() */ }
    /* tags stripped and squeezed onto one line, so an error page reads as a
       sentence rather than filling the screen with markup */
    const hint = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    /* an empty body on a reply that otherwise succeeded is not a failure */
    if (res.ok && !hint) data = {};
    else throw new Error(`Server error ${res.status}${hint ? " — " + hint : ""}`);
  }
  if (!data || typeof data !== "object") data = {};
  if (!res.ok) {
    /* remember this BEFORE any clear() below, otherwise the check further down
       always sees an empty token */
    let hadToken = false;
    try { hadToken = !!auth.token; } catch {}
    /* Only force-logout when the auth check itself fails (auth.php?action=me),
       not on transient 401s from background/data requests — those shouldn't log the user out. */
    if (res.status === 401 && /auth\.php\?action=me/.test(path)) { auth.clear(); }
    /* One account = one phone. The server keeps a single token per user, so when
       the same login is used on another phone this one's token stops working.
       Sign out here instead of leaving a half-working session behind. */
    if (res.status === 401 && /invalid token|session expired|not logged in/i.test(String(data?.error || ""))) {
      /* Only when this phone actually HELD a token. A fresh install has none, and
         treating that as "signed out elsewhere" showed the warning to someone who
         had not even typed their number yet. */
      if (hadToken) {
        try {
          /* fire a real notification on THIS phone too, so the person is told
             even if the server-side push did not reach them (FCM off, etc.) */
          const Cap = typeof window !== "undefined" ? window.Capacitor : null;
          const LN = Cap && Cap.Plugins && Cap.Plugins.LocalNotifications;
          if (LN) LN.schedule({ notifications: [{ id: 77011, title: "Signed out", body: "Your account was opened on another device, so you were signed out here.", channelId: "eurobond_reminder", smallIcon: "ic_stat_notify", schedule: { at: new Date(Date.now() + 300), allowWhileIdle: true } }] }).catch(() => {});
        } catch {}
        try {
          auth.clear();
          localStorage.setItem("eb_kicked", "1");
          if (typeof window !== "undefined") window.location.replace("/app");
        } catch {}
      }
    }
    throw new Error(data?.error || "Request failed");
  }
  return data;
}

/* ---------- Auth ---------- */
/* short-lived in-memory cache for data that rarely changes (users, products).
   Cuts repeat network calls when many screens ask for the same list. */
const _memo = new Map();
function memo(key, ttlMs, fn) {
  const hit = _memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.p;
  const p = fn().catch((e) => { _memo.delete(key); throw e; });
  _memo.set(key, { at: Date.now(), p });
  return p;
}
export function clearApiCache() { _memo.clear(); }

export const api = {
  async login(username, password) {
    /* send this device's own push token so the "signed in on another device"
       alert the server fires skips THIS phone and only hits the old ones */
    let device_token = ""; try { device_token = localStorage.getItem("eb_fcm_token") || ""; } catch {}
    const d = await req("/auth.php?action=login", { method: "POST", body: { username, password, device_token } });
    auth.set(d.token, d.user);
    return d.user;
  },
  async adminLogin(username, password) {
    const d = await req("/auth.php?action=admin_login", { method: "POST", body: { username, password } });
    auth.set(d.token, d.user);
    try { import("./perms.js").then((m) => m.resetPerms()); } catch {}   // fresh permission grid for the new login
    return d.user;
  },
  async adminMe() { return (await req("/auth.php?action=admin_me")).user; },
  async sendOtp(username) {
    return req("/auth.php?action=send_otp", { method: "POST", body: { username } });
  },
  async verifyOtp(username, otp, panel = false) {
    /* panel: true keeps the phone's session alive when signing in to the backend */
    const d = await req("/auth.php?action=verify_otp", { method: "POST", body: { username, otp, panel } });
    auth.set(d.token, d.user);
    try { import("./perms.js").then((m) => m.resetPerms()); } catch {}   // fresh permission grid for the new login
    return d.user;
  },
  async me() { return (await req("/auth.php?action=me")).user; },
  async changePassword(old_password, new_password) {
    return req("/auth.php?action=change_pass", { method: "POST", body: { old_password, new_password } });
  },
  logout() {
    auth.clear();
    try { import("./perms.js").then((m) => m.resetPerms()); } catch {}
  },

  /* ---------- Users ---------- */
  listUsers: () => memo("users", 60000, () => req("/users.php")),
  /* #7/#8 — the phone reports its build; the app asks for the minimum allowed build */
  setAppVersion: (version, code) => req("/users.php?action=setVersion", { method: "POST", body: { version, code } }),
  appInfo: () => req("/users.php?action=appInfo"),
  setAppConfig: (cfg) => { const r = req("/users.php?action=setAppConfig", { method: "POST", body: cfg }); clearApiCache(); return r; },
  createUser: async (u) => { const r = await req("/users.php", { method: "POST", body: u }); clearApiCache(); return r; },
  updateUser: async (id, u) => { const r = await req("/users.php?id=" + id + "&action=update", { method: "POST", body: u }); clearApiCache(); return r; },
  deleteUser: async (id) => { const r = await req("/users.php?id=" + id + "&action=delete", { method: "POST" }); clearApiCache(); return r; },
  deleteUserHard: async (id) => { const r = await req("/users.php?id=" + id + "&hard=1&action=delete", { method: "POST" }); clearApiCache(); return r; },
  setUserStatus: async (id, status) => { const r = await req("/users.php?id=" + id + "&action=update", { method: "POST", body: { status } }); clearApiCache(); return r; },
  resetUserPass: (id, new_password) => req("/users.php?action=reset_pass", { method: "POST", body: { id, new_password } }),

  /* ---------- Generic records (all modules) ---------- */
  list: (module, mine = false, opts = {}) => {
    const p = new URLSearchParams({ module });
    if (mine) p.set("mine", "1");
    /* only the rows this person is named on — the server picks them out, rather
       than the phone downloading the whole module and keeping a handful */
    if (opts.involved) p.set("involved", "1");
    /* only the projects forwarded to this person — a narrow scan the phone
       merges into its own (created_by) list so forwarded projects show up */
    if (opts.forwarded) p.set("forwarded", "1");
    /* this person plus their team, for a HOD or Sub HOD; just this person for
       everyone else — the server works the team out from the users table */
    if (opts.team) p.set("team", "1");
    /* list-sized rows: attachments, the follow-up trail and the chat thread
       are left out and only their counts come back. The panel's tables show
       none of them, and sending them made the heaviest module slow to open. */
    if (opts.slim) p.set("slim", "1");
    if (opts.limit) p.set("limit", opts.limit);
    if (opts.offset) p.set("offset", opts.offset);
    if (opts.from) p.set("from", opts.from);
    if (opts.to) p.set("to", opts.to);
    /* lists (esp. heavy ones like Project Projection) can take longer than the
       25s default to build on the server — give them 60s so a slow-but-working
       list isn't aborted as "taking too long" */
    return req(`/records.php?${p.toString()}`, { timeout: opts.timeout || 60000 });
  },
  /* pull every page of a module (used by admin lists that need the full set) */
  listAll: async (module, mine = false, opts = {}) => {
    const pageSize = opts.limit || 1000;
    let offset = 0, all = [], total = 0;
    for (let i = 0; i < 20; i++) {              // hard stop at 20k rows
      const p = new URLSearchParams({ module, limit: pageSize, offset });
      if (mine) p.set("mine", "1");
      if (opts.slim) p.set("slim", "1");
      if (opts.from) p.set("from", opts.from);
      if (opts.to) p.set("to", opts.to);
      const d = await req(`/records.php?${p.toString()}`);
      all = all.concat(d.records || []);
      total = d.total || all.length;
      if (!d.hasMore) break;
      offset += pageSize;
    }
    return { records: all, total };
  },
  /* one-shot text-only list (base64 photos never leave the DB) — used by the
     phone's Project Projection screen so it opens instantly like Customers */
  slimAll: (module) => req(`/records.php?action=slimall&module=${module}`, { timeout: 60000 }),
  get: (module, id) => req(`/records.php?module=${module}&id=${id}`),
  create: (module, data) => req(`/records.php?module=${module}`, { method: "POST", body: { data: stampSender(module, data) } }),
  update: (module, id, data) => req(`/records.php?module=${module}&id=${id}&action=update`, { method: "POST", body: { data } }),
  remove: (module, id) => req(`/records.php?module=${module}&id=${id}&action=delete`, { method: "POST" }),

  /* ---------- Attendance ---------- */
  attStart: (visit) => req("/attendance.php?action=start", { method: "POST", body: visit || {} }),
  /* GPS points upload via NATIVE HTTP (CapacitorHttp) so it works even when the app is
     backgrounded — WebView fetch() gets throttled/suspended after ~5 min in the background. */
  attGpsStatus: (session_id, gps_on, reason) => req("/attendance.php?action=gpsstatus", { method: "POST", body: { session_id, gps_on, reason } }),
  attSaveAddress: (rows) => req("/attendance.php?action=save_address", { method: "POST", body: { rows } }),
  attPoints: async (session_id, points) => {
    const url = API_BASE + "/attendance.php?action=points";
    const token = auth.token;
    const Cap = typeof window !== "undefined" ? window.Capacitor : null;
    const Http = Cap && Cap.Plugins && Cap.Plugins.CapacitorHttp;
    if (Http && Cap.isNativePlatform && Cap.isNativePlatform()) {
      try {
        return await Http.post({
          url,
          headers: { "Content-Type": "application/json", Authorization: token ? "Bearer " + token : "" },
          data: { session_id, points },
        });
      } catch (e) { /* fall through to fetch */ }
    }
    return req("/attendance.php?action=points", { method: "POST", body: { session_id, points } });
  },
  attPointsList: (session_id) => req("/attendance.php?action=pointsList&session_id=" + session_id),
  attStop: (session_id, extra) => req("/attendance.php?action=stop", { method: "POST", body: { session_id, ...(extra || {}) } }),
  attToday: () => req("/attendance.php?action=today"),
  /* #19 — whether the admin has unlocked late attendance for me today */
  attLockStatus: () => req("/attendance.php?action=lockStatus"),
  /* #19 — admin unlocks a user so they can still mark attendance after the cut-off */
  attUnlock: (name, date) => req("/attendance.php?action=unlock", { method: "POST", body: { name, date, by: (auth.user?.name || auth.user?.username || "Admin") } }),
  /* Sales Review (Power BI) dataset — stored compact, replaced on each upload */
  pbLoad: (scope = "") => req(scope === "export" ? "/exportbi.php" : "/powerbi.php"),
  pbSave: (db, scope = "") => req(scope === "export" ? "/exportbi.php" : "/powerbi.php", { method: "POST", body: db }),
  pbDelete: (scope = "") => req((scope === "export" ? "/exportbi.php" : "/powerbi.php") + "?action=delete", { method: "POST", body: {} }),
  attList: (from, to) => req(`/attendance.php?action=list&from=${from}&to=${to || from}`),
  areasAll: () => req("/areas.php?action=all"),
  areaStates: () => req("/areas.php?action=states"),
  areaCount: () => req("/areas.php?action=count"),
  areaDelete: (state, name) => req("/areas.php?action=delete", { method: "POST", body: { state, name } }),
  areaDeleteState: (state) => req("/areas.php?action=deleteState", { method: "POST", body: { state } }),
  areasByState: (state) => req("/areas.php?action=byState&state=" + encodeURIComponent(state)),
  areaSearch: (state, q) => req("/areas.php?action=search&state=" + encodeURIComponent(state || "") + "&q=" + encodeURIComponent(q)),
  areaAdd: (state, name, tier) => req("/areas.php?action=add", { method: "POST", body: { state, name, tier } }),
  areaImport: (rows) => req("/areas.php?action=import", { method: "POST", body: { rows } }),
  attMine: (from, to) => req("/attendance.php?action=mine&from=" + from + "&to=" + to),
  attUpdateVisit: (session_id, type, name, transport, reading) => req("/attendance.php?action=updateVisit", { method: "POST", body: { session_id, type, name, transport, reading } }),
  attMarkAbsent: (session_id, remark) => req("/attendance.php?action=markAbsent", { method: "POST", body: { session_id, remark } }),
  attUnmarkAbsent: (session_id) => req("/attendance.php?action=unmarkAbsent", { method: "POST", body: { session_id } }),
  attTrack: (session_id) => req("/attendance.php?action=track&session_id=" + session_id),
  attGeocode: (session_id) => req("/attendance.php?action=geocode&session_id=" + session_id),
  attImportTours: (rows) => req("/attendance.php?action=importTours", { method: "POST", body: { rows } }),
  settingsList: () => req("/settings.php?action=list"),
  settingsDelete: (key) => req("/settings.php?action=delete", { method: "POST", body: { key } }),
  settingsSave: (key, value, label) => req("/settings.php?action=save", { method: "POST", body: { key, value, label } }),
  healthCheck: () => req("/health.php?action=check"),
  scanCard: (image) => req("/scan_card.php", { method: "POST", body: { image } }),
  savePushToken: (token) => req("/push.php?action=save_token", { method: "POST", body: { token, platform: "android" } }),
  activityLog: (module, screen, source) => req("/activity.php?action=log", { method: "POST", body: { module, screen, source: source || "app" } }),
  loginHistory: (q) => req("/activity.php?action=logins&" + new URLSearchParams(q || {}).toString()),
  loginDelete: (id) => req("/activity.php?action=login_delete", { method: "POST", body: { id } }),
  loginDeleteMany: (ids) => req("/activity.php?action=login_delete", { method: "POST", body: { ids } }),
  activityList: (q) => req("/activity.php?action=list&" + new URLSearchParams(q || {}).toString()),
  activityDelete: (id) => req("/activity.php?action=delete", { method: "POST", body: { id } }),
  activityDeleteMany: (ids) => req("/activity.php?action=delete", { method: "POST", body: { ids } }),
  activityClear: (from, to) => req("/activity.php?action=delete", { method: "POST", body: { all: true, from, to } }),
  activitySummary: (q) => req("/activity.php?action=summary&" + new URLSearchParams(q || {}).toString()),
  waTest: (to, name) => req("/whatsapp.php?action=test", { method: "POST", body: { to, name } }),
  waLog: () => req("/whatsapp.php?action=log"),
  pushTest: (name) => req("/push.php?action=test", { method: "POST", body: { to: name, title: "Eurobond CRM", body: "Test push — if you see this, push is working." } }),
  crmKeysList: () => req("/crm_api.php?action=keys"),
  crmKeyIssue: (label, module) => req("/crm_api.php?action=issue", { method: "POST", body: { label, module } }),
  crmKeyRevoke: (id) => req("/crm_api.php?action=revoke", { method: "POST", body: { id } }),
  crmKeyDelete: (id) => req("/crm_api.php?action=remove", { method: "POST", body: { id } }),

  /* ---------- Locations (India villages/cities strict search) ---------- */
  locationSearch: (q) => req("/locations.php?action=search&q=" + encodeURIComponent(q)),

  /* ---------- Customers (from follow-ups) ---------- */
  sendMail: (payload) => req("/mail.php", { method: "POST", body: payload }),
  /* AI assistant — the Gemini key stays on the server (gemini.php); we only
     send the conversation and get back a reply (+ an optional create proposal) */
  aiChat: (messages, chatId) => req("/gemini.php", { method: "POST", body: { messages, chatId: String(chatId || "") }, timeout: 60000 }),
  /* the logged-in user's own last-week report as a visual HTML card (for Chitra) */
  myWeek: () => req("/reports.php?action=my_week"),
  euvaDeleteChat: (chatId) => req("/gemini.php?action=delete_chat", { method: "POST", body: { chatId: String(chatId || "") } }),
  euvaMyChats: () => req("/gemini.php?action=my_chats"),
  /* which mailbox the server actually sends from — the screen used to name one
     in its own text, which then said the wrong address the moment the server's
     mail settings changed */
  mailFrom: (sender = "") => memo("mailFrom:" + sender, 300000,
    () => req("/mail.php?action=from" + (sender ? "&sender=" + encodeURIComponent(sender) : ""))),
  productNames: () => memo("productNames", 300000, () => req("/products.php?action=names")),
  productsByName: (name) => req("/products.php?action=byName&name=" + encodeURIComponent(name)),
  productSearch: (q) => req("/products.php?action=search&q=" + encodeURIComponent(q)),
  productsAll: () => req("/products.php?action=all"),
  productsCount: () => req("/products.php?action=count"),
  indiamartSync: () => req("/indiamart.php?action=sync"),
  holidaysAll: (state) => req("/holidays.php?action=all" + (state ? "&state=" + encodeURIComponent(state) : "")),
  holidaysStates: () => req("/holidays.php?action=states"),
  holidaysImport: (rows, mode) => req("/holidays.php?action=import", { method: "POST", body: { rows, mode: mode || "replace" } }),
  holidayAdd: (row) => req("/holidays.php?action=addRow", { method: "POST", body: row }),
  holidayRowDelete: (index) => req("/holidays.php?action=deleteRow", { method: "POST", body: { index } }),
  holidayRemind: () => req("/holidays.php?action=remind"),
  productAdd: (row) => req("/products.php?action=addRow", { method: "POST", body: row }),
  productDelete: (name) => req("/products.php?action=deleteProduct", { method: "POST", body: { name } }),
  productRowDelete: (name, code, colour) => req("/products.php?action=deleteRow", { method: "POST", body: { name, code, colour } }),
  productsImport: (rows) => req("/products.php?action=import", { method: "POST", body: { rows } }),
  leaveReminders: () => req("/leave_reminder.php"),
  forwardCustomers: (mobiles, names, toUserId) => req("/customers.php?action=forward", { method: "POST", body: { mobiles, names, toUserId } }),
  deleteCustomer: (mobile, name) => req("/customers.php?action=delete", { method: "POST", body: { mobile, name } }),
  /* a whole selection in one request — see the note in customers.php */
  deleteCustomers: (customers) => req("/customers.php?action=delete", { method: "POST", body: { customers } }),
  sapStatus: () => req("/sap_push.php?action=status"),
  sapPush: (id) => req("/sap_push.php?action=push", { method: "POST", body: { id } }),
  sapPushBulk: (ids) => req("/sap_push.php?action=push_bulk", { method: "POST", body: { ids } }),
  visitWhatsApp: (mobile, id) => req("/records.php?module=followup&action=visit_whatsapp", { method: "POST", body: { mobile, id } }),
  /* the enquiry introduction — sent by the server, from the company's own
     WhatsApp number, and refused there if it has already gone once */
  enquiryIntro: (id) => req("/records.php?module=enquiry&action=enquiry_intro", { method: "POST", body: { id } }),
  customersImport: (rows) => req("/customers.php?action=import", { method: "POST", body: { rows } }),
  customers: (q = "", mine = false, team = false) => req(`/customers.php?action=list${q ? "&q=" + encodeURIComponent(q) : ""}${mine ? "&mine=1" : ""}${team ? "&team=1" : ""}`),

  /* ---------- Notifications ---------- */
  notify: (data) => req("/records.php?module=notification", { method: "POST", body: { data: stampSender("notification", data) } }),
  /* name, photo and birthday for everyone — small enough to load on every start */
  directory: () => memo("directory", 10 * 60000, () => req("/users.php?action=directory")),
  myNotifications: () => req("/records.php?module=notification"),

  /* ---------- Photo upload (auto-compressed: disk/inode save on Hostinger) ---------- */
  async uploadCompressed(file, module = "general", record_id = 0) {
    const small = await compressImage(file).catch(() => file);
    return api.uploadPhoto(small, module, record_id);
  },

  async uploadPhoto(file, module = "general", record_id = 0) {
    const fd = new FormData();
    fd.append("photo", file);
    fd.append("module", module);
    fd.append("record_id", record_id);
    return req("/upload.php", { method: "POST", body: fd, isForm: true });
  },
};


/* Every state this person covers: their own, plus any extra ones an admin
   gave them. A HOD over two or three states had only the single "state"
   field, so the areas and the people on offer came from one of them and the
   rest of their patch was invisible. */
export function myStates(user) {
  const u = user || (auth && auth.user) || {};
  const main = String(u.state || "").trim();
  const extra = String(u.states || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const all = [main, ...extra].filter(Boolean);
  /* the same state typed twice, or in a different case, is one state */
  const seen = new Set();
  return all.filter((x) => { const k = x.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

/* The areas under all of them, in one list, asked for together. */
export async function areasForMyStates(user) {
  const states = myStates(user);
  if (!states.length) return [];
  const parts = await Promise.all(states.map((st) => api.areasByState(st).then((d) => d.areas || []).catch(() => [])));
  const out = [];
  const seen = new Set();
  parts.flat().forEach((a) => { const k = String(a).trim().toLowerCase(); if (a && !seen.has(k)) { seen.add(k); out.push(a); } });
  return out.sort();
}

/* Who sent a notification.

   Every screen that raises one wrote the sender's name into the message text
   and nowhere else, so nothing could tell a notice sent by a person from one
   the system put out — which is what decides whether a face or the company
   logo belongs beside it. Stamping it here covers all of them at once, and
   leaves alone any that already names a sender. */
function stampSender(module, data) {
  if (module !== "notification" || !data || typeof data !== "object") return data;
  if (data.from) return data;
  const me = (auth && auth.user) || {};
  const name = String(me.name || "").trim();
  if (!name) return data;
  return { ...data, from: name };
}

/* Resize + JPEG-compress a photo in the browser before upload.
   2-4 MB camera photo -> ~150-300 KB. Hostinger disk + inode limit safe. */
export function compressImage(file, maxSide = 1280, quality = 0.72) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type || !file.type.startsWith("image/")) return resolve(file);
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxSide || height > maxSide) {
        const k = maxSide / Math.max(width, height);
        width = Math.round(width * k); height = Math.round(height * k);
      }
      const c = document.createElement("canvas");
      c.width = width; c.height = height;
      c.getContext("2d").drawImage(img, 0, 0, width, height);
      c.toBlob((blob) => {
        if (!blob) return resolve(file);
        resolve(new File([blob], (file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" }));
      }, "image/jpeg", quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}
