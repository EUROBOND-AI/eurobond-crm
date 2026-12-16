import logoImg from "../assets/logo.jpg";
import hexLogo from "../assets/hexlogo.png";
import { useEffect, useMemo, useRef, useState } from "react";
import { Routes, Route, Link, NavLink, useNavigate, Navigate, useParams, useLocation } from "react-router-dom";
import {
  Home, CalendarCheck, Target, User, Users, Plus, Menu, Bell, ChevronRight, ChevronLeft,
  MapPin, Clock, Wallet, ClipboardList, LogOut, Phone, Mail, Building2, X,
  PlaneTakeoff, FileText, CalendarDays, Briefcase, ListChecks, Map as MapIcon,
  Play, Square, Navigation, Smartphone, CheckCircle2, AlertCircle, Eye, EyeOff, Camera, Search, Filter, Pencil, RefreshCw,
  LifeBuoy, Send, WifiOff,
} from "lucide-react";

/* #offline — Instagram-style bottom banner shown across the whole app whenever
   the phone has no network, so users know it's a connection issue (not that
   their customers/data are gone or that they must log in again). */
function OfflineBanner({ bottomOffset }) {
  const [online, setOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  if (online) return null;
  return (
    <div style={{ position: "fixed", left: 0, right: 0, bottom: bottomOffset || "calc(var(--f-nav-total) + 8px)", zIndex: 9000, display: "flex", justifyContent: "center", padding: "0 12px", pointerEvents: "none" }}>
      <div style={{ background: "#1a1a1a", color: "#fff", borderRadius: 11, padding: "11px 16px", fontSize: 13, fontWeight: 700, boxShadow: "0 8px 24px rgba(0,0,0,.35)", display: "flex", alignItems: "center", gap: 9, maxWidth: 460, width: "100%", justifyContent: "center" }}>
        <WifiOff size={16} /> No Internet Connection
      </div>
      <style>{`@keyframes ebslideup{from{transform:translateY(120%);opacity:0}to{transform:translateY(0);opacity:1}}`}</style>
    </div>
  );
}
import RefreshBtn, { startRefresh } from "../components/RefreshBtn.jsx";
import { ebFlushQueue, ebQueueSize, watchLocation, startTracker, stopTracker, setTrackerHandler, setTrackerSession, isTrackerActive, showTrackingNotification, hideTrackingNotification, totalDistanceKm, haversineKm, fmtKm, fmtDuration } from "../lib/geo.js";
import { api, auth, API_BASE, clearApiCache, myStates, areasForMyStates } from "../lib/api.js";
import { Avatar, fileUrl } from "../lib/avatar.jsx";
import BeatPlan, { BeatPlanConfirm } from "./BeatPlan.jsx";
import { SpecsHubScreen, SalesHubScreen } from "./SpecsHub.jsx";
import ErrorBoundary from "../components/ErrorBoundary.jsx";
import ChatAssistant from "../components/ChatAssistant.jsx";
import PhotoZoom from "../components/PhotoZoom.jsx";
import MeetingCalendar from "./MeetingCalendar.jsx";
import BiltraxList from "./BiltraxList.jsx";
import PriceList from "./PriceList.jsx";
import { PRODUCT_CATS, catCascade } from "../lib/productCats.js";
import { buildExpensePdf } from "../lib/expensePdf.js";
import { snapToRoads } from "../lib/roadline.js";
import { useVisiblePoll } from "../lib/poll.js";
import { MultiPeople, MultiFiles } from "../components/FormBits.jsx";
import ScreenHead, { parentOf } from "../components/ScreenHead.jsx";
import { Spinner, SkeletonList } from "../components/Loaders.jsx";
import { MODULES } from "../admin/moduleConfigs.jsx";
import { FieldOffDayWork, FieldOffDayWorkNew, FieldOffDayApproval } from "./OffDayWork.jsx";

/* logged-in field user (from auth) with safe fallbacks */
const CU = () => auth.user || {};
const rawTimeApp = (dt) => {
  if (!dt) return null;
  const m = String(dt).match(/(\d{2}):(\d{2})/);
  if (!m) return null;
  let h = +m[1]; const min = m[2]; const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${min} ${ap}`;
};

/* app role -> visibility key */
const roleKey = () => {
  const r = `${CU().role || ""}`.toLowerCase();
  const d = `${CU().designation || ""}`.toLowerCase();
  if (r.includes("admin")) return "admin";
  if (r.includes("hod")) return (r.includes("spec") || d.includes("spec")) ? "hod-spec" : "hod-sales";
  if (r.includes("spec") || d.includes("spec")) return "spec";
  return "sales";
};
const roleCanSee = (allowed) => !allowed || allowed.includes(roleKey());

/* Map this login to one of the exact role labels the admin's App Team-Access
   grid uses ("HOD (Sales)", "Sub HOD (Specs)", "Sales Person", …). Role and
   designation are both read, because an HOD is often stored as role "HOD" with
   the vertical ("Sales"/"Specs") only in the designation — matching on the raw
   role string alone then found no row and the tick did nothing. */
const accessLabel = () => {
  const r = `${CU().role || ""}`.toLowerCase();
  const t = `${r} ${CU().designation || ""}`.toLowerCase();
  const vert = /export/.test(t) ? "Export" : /spec/.test(t) ? "Specs" : /collection/.test(t) ? "Collection" : "Sales";
  if (vert === "Collection") return "Sales Collection";
  if (/sub\s*hod/.test(r)) return `Sub HOD (${vert})`;
  if (/hod/.test(r)) return `HOD (${vert})`;
  return `${vert} Person`;
};

/* ---------------- NOTIFICATION READ STORE (per user) ---------------- */
const NOTIF_READ_KEY = () => `eb_notif_read_${CU().code || CU().mobile || "u"}`;
const getReadIds = () => {
  try { return new Set(JSON.parse(localStorage.getItem(NOTIF_READ_KEY()) || "[]")); }
  catch { return new Set(); }
};
const markRead = (ids) => {
  const s = getReadIds();
  (Array.isArray(ids) ? ids : [ids]).forEach((i) => s.add(String(i)));
  localStorage.setItem(NOTIF_READ_KEY(), JSON.stringify([...s].slice(-500)));
  window.dispatchEvent(new Event("eb-notif-read"));
};
const QUOTE_PREFILL = { data: null };
const QUOTE_EDIT = { data: null };
const FOLLOWUP_PREFILL = { data: null };
const FOLLOWUP_QUICK = { data: null };
/* in-app photo/PDF zoom viewer (CRM lo open, verey link kaadu) */
const openAppPhoto = (url) => { if (url) window.dispatchEvent(new CustomEvent("app-photo", { detail: url })); };
const CUST_EDIT = { data: null };
const EXP_EDIT = { data: null };
const isMine = (n, me) => {
  /* audience-based (Holiday/Announcement): All / Zone / City / Users */
  if (n.audienceType) {
    const t = n.audienceType, v = String(n.audienceValue || "").toLowerCase();
    if (t === "All") return true;
    if (t === "Zone") return v.split(",").map((x) => x.trim()).includes((me.zone || "").toLowerCase());
    /* a person's own state, or any of the extra ones they cover */
    if (t === "State") {
      const want = v.split(",").map((x) => x.trim()).filter(Boolean);
      return [me.state, ...String(me.states || "").split(",")]
        .some((x) => want.includes(String(x || "").trim().toLowerCase()));
    }
    if (t === "City") return v.split(",").map((x) => x.trim()).includes((me.city || "").toLowerCase());
    if (t === "Users") return v.split(",").map((x) => x.trim()).includes((me.name || "").toLowerCase());
    return false;
  }
  if (n.to === "ADMIN") return false;
  /* admin/HOD-role broadcasts must NOT reach a field user's inbox */
  if (n.forRole) {
    const fr = String(n.forRole).toLowerCase();
    const myRole = String(me.role || "").toLowerCase();
    if (fr === "admin") return myRole === "admin";
    return fr === myRole;
  }
  /* Holiday reminders are written one row per user with "forUser" (an id) and no
     "to". Without this check every user matched every row, which is why one
     holiday arrived as many copies — one for each person in that state. */
  if (n.forUser !== undefined && n.forUser !== null && n.forUser !== "") {
    /* addressed by id — also accept the name, in case the id was not saved */
    if (String(n.forUser) === String(me.id)) return true;
    if (n.to) {
      const eq = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
      return eq(n.to, me.name) || eq(n.to, me.code) || eq(n.to, me.mobile);
    }
    return false;
  }
  /* A message that starts with "Your ..." is personal. If it carries no target at
     all it used to reach everyone, which is how one person's quotation approval
     landed on another login. Treat it as not mine rather than broadcasting it. */
  if (!n.to) {
    const txt = `${n.title || ""} ${n.message || ""}`.toLowerCase();
    if (/\byour\b/.test(txt)) return false;
    return true;
  }
  /* names are typed in several places, so compare without case or spare spaces */
  const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
  return same(n.to, me.name) || same(n.to, me.code) || same(n.to, me.mobile);
};

/* ---------------- GPS / OFFICE-HOURS CONFIG (server-load control) ----------------
   Points are recorded ONLY when the person actually moved 1 km,
   or once every 5 min while idle. Outside office hours nothing is sent.
   Admin can override these from Masters -> App Settings.                        */
const GPS_CFG = {
  /* Record continuously — every ~30 seconds, and on every 10 m of movement.
     Dense points are what make the distance match the road; both the app and the
     admin still show one stop every five minutes so the list stays readable. */
  intervalSec: 30,
  minDistanceKm: 0,
  idleMaxMs: 10 * 1000,
  officeStart: "00:00",
  officeEnd: "23:55",
  officeHoursOnly: false,
};
const loadGpsCfg = () => {
  try {
    const saved = JSON.parse(localStorage.getItem("eb_gps_cfg") || "{}");
    const cfg = { ...GPS_CFG, ...saved };
    /* Phones that were tracking before still carry the old 15-minute interval in
       their saved settings, which quietly overrode the new one and kept the
       distance wrong. Anything that slow is dropped in favour of the default. */
    if (!cfg.intervalSec || Number(cfg.intervalSec) > 120) {
      cfg.intervalSec = GPS_CFG.intervalSec;
      try {
        if (saved.intervalSec && Number(saved.intervalSec) > 120) {
          delete saved.intervalSec;
          localStorage.setItem("eb_gps_cfg", JSON.stringify(saved));
        }
      } catch {}
    }
    return cfg;
  } catch { return GPS_CFG; }
};
const withinOfficeHours = (cfg) => {
  if (!cfg.officeHoursOnly) return true;
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = String(cfg.officeStart || "00:00").split(":").map(Number);
  const [eh, em] = String(cfg.officeEnd || "23:55").split(":").map(Number);
  return mins >= sh * 60 + sm && mins <= eh * 60 + em;
};
/* pull admin settings once per login and cache */
const syncGpsCfg = () => {
  api.list("appSettings", false)
    .then((d) => {
      const r = (d.records || [])[0];
      if (r && r.data) localStorage.setItem("eb_gps_cfg", JSON.stringify({ ...GPS_CFG, ...r.data }));
    })
    .catch(() => {});
};

/* live unread count — badge on the bell */
function useUnreadCount() {
  const [count, setCount] = useState(0);
  const refresh = () => {
    api.myNotifications().then((d) => {
      const me = CU();
      const read = getReadIds();
      let dis = new Set();
      try { dis = new Set(JSON.parse(localStorage.getItem("eb_notif_dismissed") || "[]")); } catch {}
      const mine = (d.records || []).map((r) => ({ id: String(r.id), ...r.data }))
        .filter((n) => isMine(n, me))
        .filter((n) => !dis.has(String(n.id)))
        .filter((n) => !(Array.isArray(n.dismissedBy) && n.dismissedBy.includes(me.name)));
      let n = mine.filter((x) => !read.has(String(x.id))).length;
      /* Today's birthdays are worked out on the phone rather than stored as
         records, so they were missing from this count and the bell showed
         nothing at all for them. They are counted the same way: until the
         greeting has been opened or cleared. */
      try {
        ebBirthdaysForMe(EB_PEOPLE, me.name).forEach((p) => {
          const id = ebBdayId(p.name);
          if (!dis.has(id) && !read.has(id)) n++;
        });
        /* work anniversaries are worked out the same way and count the same */
        ebAnnivsForMe(EB_PEOPLE, me.name).forEach((p) => {
          const id = ebAnnivId(p.name);
          if (!dis.has(id) && !read.has(id)) n++;
        });
      } catch {}
      setCount(n);
    }).catch(() => {});
  };
  /* every minute while the app is open and being looked at */
  useVisiblePoll(refresh, 60000);
  useEffect(() => {
    const onRead = () => refresh();
    window.addEventListener("eb-notif-read", onRead);
    return () => window.removeEventListener("eb-notif-read", onRead);
  }, []);
  return count;
}

/* bell with unread badge */
function BellWithBadge({ onClick }) {
  const n = useUnreadCount();
  return (
    /* Exactly the same box as the Refresh button beside it: same padding, same
       centring, and no line box under the icon. The bell used to be a plain
       div, so its icon sat on a text baseline with a sliver of space beneath
       it, and it rode a couple of pixels higher than the button next to it. */
    <div onClick={onClick} title="Notifications" aria-label="Notifications"
      style={{ position: "relative", cursor: "pointer", padding: 4, display: "grid", placeItems: "center", lineHeight: 0 }}>
      <Bell size={20} style={{ opacity: 0.9, display: "block" }} />
      {n > 0 && (
        <span style={{
          /* measured from the padded box, so it still sits on the bell's corner */
          position: "absolute", top: -2, right: -3, minWidth: 17, height: 17, padding: "0 4px",
          borderRadius: 9, background: "#e5484d", color: "#fff", fontSize: 10.5, fontWeight: 800,
          display: "grid", placeItems: "center", boxShadow: "0 0 0 2px rgba(255,255,255,.85)",
          fontFamily: "Bricolage Grotesque", lineHeight: 1,
        }}>{n > 99 ? "99+" : n}</span>
      )}
    </div>
  );
}

/* Fire a phone notification (native Capacitor if available, else web) */
function phoneNotify(title, body, extra = {}) {
  try {
    const Cap = typeof window !== "undefined" ? window.Capacitor : null;
    if (Cap && Cap.Plugins && Cap.Plugins.LocalNotifications) {
      const LN = Cap.Plugins.LocalNotifications;
      /* ensure an Android notification channel exists (needed on Android 8+) */
      if (LN.createChannel) {
        LN.createChannel({
          id: "eurobond_crm",
          name: "Eurobond CRM",
          description: "CRM alerts",
          importance: 5,           // HIGH — heads-up banner
          visibility: 1,
          sound: "default",
          vibration: true,
          lights: true,
        }).catch(() => {});
      }
      LN.schedule({
        notifications: [{
          id: Date.now() % 2000000000,
          title, body,
          channelId: "eurobond_crm",
          smallIcon: "ic_stat_notify",
          sound: "default",
          extra,                                   // { notifId, link } -> used on tap
        }],
      }).catch(() => {});
    } else if ("Notification" in window && Notification.permission === "granted") {
      const n = new Notification(title, { body });
      n.onclick = () => {
        window.focus();
        if (extra.notifId) markRead(extra.notifId);
        window.location.hash = "";
        let link = extra.link || "/app/notifications";
        if (link.includes("expense")) link = link.includes("/expense/format/") ? link : "/app/expense";
        else if (link.includes("enquiry")) link = "/app/m/enquiry";
        else if (link.includes("followup")) link = "/app/followup";
        /* the approval screen before the plain list — see the note in the
           notifications screen; the short match used to win */
        else if (link.includes("leave-approval")) link = "/app/leave-approval";
        else if (link.includes("leave")) link = "/app/leave";
        else if (link.includes("customer")) link = "/app/customers";
        else if (link.startsWith("/admin") || !link.startsWith("/app")) link = "/app/notifications";
        window.location.href = link;
      };
    }
  } catch {}
}

/* tapping a phone notification: mark read + open the linked screen */
function useNotifTapHandler() {
  const nav = useNavigate();
  useEffect(() => {
    const Cap = typeof window !== "undefined" ? window.Capacitor : null;
    if (!(Cap && Cap.Plugins && Cap.Plugins.LocalNotifications)) return;
    let h;
    try {
      const r = Cap.Plugins.LocalNotifications.addListener("localNotificationActionPerformed", (ev) => {
        const ex = (ev && ev.notification && ev.notification.extra) || {};
        if (ex.notifId) markRead(ex.notifId);
        /* this is the field APP — open the matching IN-APP screen, never the admin panel */
        let link = ex.link || "/app/notifications";
        /* map admin dashboard links to the app's own screens */
        if (link.includes("expense")) link = link.includes("/expense/format/") ? link : "/app/expense";
        else if (link.includes("enquiry")) link = "/app/m/enquiry";
        else if (link.includes("followup")) link = "/app/followup";
        /* the approval screen before the plain list — see the note in the
           notifications screen; the short match used to win */
        else if (link.includes("leave-approval")) link = "/app/leave-approval";
        else if (link.includes("leave")) link = "/app/leave";
        else if (link.includes("customer")) link = "/app/customers";
        else if (link.startsWith("/admin") || !link.startsWith("/app")) link = "/app/notifications";
        nav(link);
      });
      if (r && typeof r.then === "function") r.then((x) => { h = x; }).catch(() => {});
      else h = r;
    } catch {}
    return () => { try { h && h.remove && h.remove(); } catch {} };
  }, []);
}

/* ---- reverse geocoding (location names) with cache ----

   The answers are kept on the phone, not just for the life of the screen. They
   were held in a plain object that went with the page, so leaving a timeline
   and coming back looked the same place up again and every row went back to
   saying "Finding address…" for a place that had already been found. The same
   answers are also handed to the server, so the next person to open that day —
   or the admin panel — has them already. */
const GEO_CACHE_KEY = "eb_place_cache";
const geoCache = (() => {
  try { return JSON.parse(localStorage.getItem(GEO_CACHE_KEY) || "{}") || {}; }
  catch { return {}; }
})();
let geoSaveTimer = 0;
function geoPersist() {
  clearTimeout(geoSaveTimer);
  geoSaveTimer = setTimeout(() => {
    try {
      const keys = Object.keys(geoCache);
      /* the oldest are dropped first so the store cannot grow without end */
      const keep = keys.length > 3000 ? keys.slice(keys.length - 3000) : keys;
      const o = {};
      keep.forEach((k) => { if (geoCache[k]) o[k] = geoCache[k]; });
      localStorage.setItem(GEO_CACHE_KEY, JSON.stringify(o));
    } catch {}
  }, 1200);
}
/* Addresses found here are sent back in one batch, so they are stored against
   the point itself and nobody looks them up a third time. */
let geoPushQueue = [];
let geoPushTimer = 0;
function geoShare(lat, lng, address) {
  if (!address || address === "—") return;
  geoPushQueue.push({ lat, lng, address });
  clearTimeout(geoPushTimer);
  geoPushTimer = setTimeout(() => {
    const rows = geoPushQueue.splice(0, geoPushQueue.length);
    if (rows.length) { try { api.attSaveAddress(rows); } catch {} }
  }, 2500);
}

/* The most accurate fix we can get in a short window.

   getCurrentPosition hands back whatever is ready first, which on Android is
   usually the coarse network/cell fix (accuracy a few hundred metres to a few
   kilometres). That makes the reverse-geocoded address vague — a bare locality,
   not the street you are standing on — and it throws Near By off by the same
   distance. Here we watch the position for a few seconds and keep the reading
   with the smallest accuracy radius, resolving early once a sharp GPS fix
   (<= wantAccuracy metres) arrives. The caller gets the best point available. */
function getBestPosition({ timeout = 12000, wantAccuracy = 30 } = {}) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error("no geolocation")); return; }
    let best = null, finished = false, watchId = null;
    const stop = () => {
      if (finished) return; finished = true;
      if (watchId != null) { try { navigator.geolocation.clearWatch(watchId); } catch {} }
      clearTimeout(timer);
      if (best) resolve(best); else reject(new Error("no fix"));
    };
    const timer = setTimeout(stop, timeout);
    try {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          if (!best || pos.coords.accuracy < best.coords.accuracy) best = pos;
          if (best.coords.accuracy <= wantAccuracy) stop();
        },
        (err) => { if (!best) { finished = true; clearTimeout(timer); if (watchId != null) { try { navigator.geolocation.clearWatch(watchId); } catch {} } reject(err); } },
        { enableHighAccuracy: true, timeout, maximumAge: 0 }
      );
    } catch (e) { clearTimeout(timer); reject(e); }
  });
}

async function placeName(lat, lng) {
  const key = lat.toFixed(4) + "," + lng.toFixed(4);
  if (geoCache[key]) return geoCache[key];
  let name = "";
  /* 1) Nominatim — real street/road/society detail */
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`, { headers: { "Accept-Language": "en" } });
    if (r.ok) {
      const j = await r.json();
      const a = j.address || {};
      if (a && Object.keys(a).length) {
        const place = a.amenity || a.building || a.shop || a.office || a.hospital || a.school || a.college || "";
        const road = [a.house_number, a.road || a.pedestrian || a.footway].filter(Boolean).join(" ");
        const locality = [a.neighbourhood, a.suburb, a.quarter, a.residential, a.city_district].filter((x, i, arr) => x && arr.indexOf(x) === i);
        const parts = [place, road, ...locality, a.city || a.town || a.village, a.state].filter(Boolean);
        const built = (parts.join(", ") + (a.postcode ? " " + a.postcode : "")).trim();
        /* the full line reads completely and the same way across the country
           (e.g. "Bogadi Road, Bogadi, Mysuru, Karnataka 570001"), so prefer it;
           fall back to our shortened version only if it is missing */
        const disp = j.display_name ? j.display_name.replace(/,\s*India\s*$/, "") : "";
        name = disp || built;
      }
    }
  } catch {}
  /* 2) fallback: BigDataCloud (coarser, never blocked) */
  if (!name) {
    try {
      const r2 = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`);
      const j2 = await r2.json();
      const parts = [j2.locality, j2.city && j2.city !== j2.locality ? j2.city : "", j2.principalSubdivision, j2.postcode].filter(Boolean);
      name = parts.join(", ").trim();
    } catch {}
  }
  if (!name) name = "—";
  geoCache[key] = name;
  geoPersist();
  geoShare(lat, lng, name);
  return name;
}


/* Resolve a whole screenful of positions at once.

   The app used to walk the list one point at a time and sleep most of a
   second after each, so a timeline of a hundred stops filled in slowly from
   the top and said "Finding address…" on everything below for a minute or
   more. The admin panel has always done it in small parallel batches, and
   this is the same thing: what is already known is answered from the store
   with no wait at all, and only what is genuinely missing is looked up — six
   at a time, with one short pause between batches so the lookup service is
   not hammered.

   onBatch is called after each batch with everything found so far, so the
   rows appear in groups rather than one by one. */
async function ebResolvePlaces(points, onBatch, limit = 150) {
  const out = {};
  const need = [];
  const seen = new Set();
  for (const p of (points || []).slice(0, limit)) {
    if (!p || p.lat == null || p.lng == null) continue;
    const key = Number(p.lat).toFixed(4) + "," + Number(p.lng).toFixed(4);
    if (seen.has(key)) continue;
    seen.add(key);
    if (p.address) continue;                 // the point carries its own
    if (geoCache[key]) { out[key] = geoCache[key]; continue; }
    need.push(p);
  }
  /* whatever was already known goes up immediately */
  if (Object.keys(out).length) { try { onBatch({ ...out }); } catch {} }
  if (!need.length) return out;

  const BATCH = 6;
  for (let i = 0; i < need.length; i += BATCH) {
    const part = need.slice(i, i + BATCH);
    await Promise.all(part.map(async (p) => {
      try {
        const nm = await placeName(p.lat, p.lng);
        if (nm) out[Number(p.lat).toFixed(4) + "," + Number(p.lng).toFixed(4)] = nm;
      } catch {}
    }));
    try { onBatch({ ...out }); } catch {}
    if (i + BATCH < need.length) await new Promise((r) => setTimeout(r, 350));
  }
  return out;
}

/* ---------------------------------------------------------------------------
   Faces and birthdays

   Name, photo and date of birth for everyone, fetched once and kept on the
   phone, so a notification can show who sent it and the app knows whose
   birthday it is without asking the server every time a screen opens.
--------------------------------------------------------------------------- */
const DIR_KEY = "eb_people_dir";
let EB_PEOPLE = (() => {
  try { return JSON.parse(localStorage.getItem(DIR_KEY) || "[]") || []; }
  catch { return []; }
})();
let dirLoading = null;
const dirWatchers = new Set();
function ebLoadDirectory(force = false) {
  /* nothing to ask for before somebody has signed in */
  if (!auth.isLoggedIn) return Promise.resolve(EB_PEOPLE);
  if (dirLoading) return dirLoading;
  if (EB_PEOPLE.length && !force) {
    /* refresh quietly in the background; what is on screen uses what we have */
    dirLoading = api.directory().then((d) => {
      if (Array.isArray(d && d.people) && d.people.length) {
        EB_PEOPLE = d.people;
        try { localStorage.setItem(DIR_KEY, JSON.stringify(EB_PEOPLE)); } catch {}
        dirWatchers.forEach((f) => { try { f(EB_PEOPLE); } catch {} });
      }
      return EB_PEOPLE;
    }).catch(() => EB_PEOPLE).finally(() => { dirLoading = null; });
    return Promise.resolve(EB_PEOPLE);
  }
  dirLoading = api.directory().then((d) => {
    /* An answer with nobody in it is not an answer.

       A server still running the previous users.php replies to this with the
       old shape, which has no people in it at all, and that nothing was being
       written to storage as though it were the real directory — so no face and
       no birthday, and the phone kept believing it until the store was cleared
       by hand. An empty reply now changes nothing and is simply asked for
       again next time. */
    const list = Array.isArray(d && d.people) ? d.people : null;
    if (!list || !list.length) return EB_PEOPLE;
    EB_PEOPLE = list;
    try { localStorage.setItem(DIR_KEY, JSON.stringify(EB_PEOPLE)); } catch {}
    dirWatchers.forEach((f) => { try { f(EB_PEOPLE); } catch {} });
    return EB_PEOPLE;
  }).catch(() => EB_PEOPLE).finally(() => { dirLoading = null; });
  return dirLoading;
}
function useDirectory() {
  const [people, setPeople] = useState(EB_PEOPLE);
  useEffect(() => {
    dirWatchers.add(setPeople);
    ebLoadDirectory().then((p) => setPeople(p));
    return () => dirWatchers.delete(setPeople);
  }, []);
  return people;
}
/* a name is matched without worrying about case or stray spaces */
function ebPerson(people, name) {
  const n = String(name || "").trim().toLowerCase();
  if (!n) return null;
  return (people || []).find((p) => String(p.name || "").trim().toLowerCase() === n) || null;
}
/* An address already found for this spot, from the phone's own store. Used
   while drawing, so a timeline that has been looked at before shows its places
   at once instead of going back to "Finding…". */
function ebCachedPlace(lat, lng) {
  try { return geoCache[Number(lat).toFixed(4) + "," + Number(lng).toFixed(4)] || ""; }
  catch { return ""; }
}

function ebPhotoOf(people, name) {
  const p = ebPerson(people, name);
  return p ? p.photo || "" : "";
}

/* Whose birthday it is today. Only the day and month are compared — the year
   stored is the year they were born. */
function ebIsBirthdayToday(dob, now = new Date()) {
  const s = String(dob || "").slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  if (m[1] === "0000") return false;
  return Number(m[2]) === now.getMonth() + 1 && Number(m[3]) === now.getDate();
}

/* The people a birthday is announced to: the person themselves, their manager,
   whoever reports to them, and everyone who reports to the same manager. That
   is the group that works together day to day — the whole company would be
   four hundred popups on a busy date. */
function ebSameTeam(people, meName, otherName) {
  const me = ebPerson(people, meName);
  const other = ebPerson(people, otherName);
  if (!me || !other) return false;
  const low = (x) => String(x || "").trim().toLowerCase();
  if (low(me.name) === low(other.name)) return true;
  if (low(me.manager) && low(me.manager) === low(other.name)) return true;
  if (low(other.manager) && low(other.manager) === low(me.name)) return true;
  if (low(me.manager) && low(me.manager) === low(other.manager)) return true;
  return false;
}

/* Today's birthdays worth showing to the signed-in person. */
function ebBirthdaysForMe(people, meName, now = new Date()) {
  return (people || [])
    .filter((p) => ebIsBirthdayToday(p.dob, now))
    .filter((p) => ebSameTeam(people, meName, p.name))
    .map((p) => ({ ...p, isMe: String(p.name || "").trim().toLowerCase() === String(meName || "").trim().toLowerCase() }));
}
const ebToday = () => new Date().toLocaleDateString("en-CA");
/* The id a birthday row carries, so it can be marked read and counted on the
   bell exactly like a notice that came from the server. */
const ebBdayId = (name, stamp = ebToday()) => `bday|${stamp}|${String(name || "").toLowerCase()}`;

/* ---- Work anniversaries ----

   The same idea as a birthday, read off the joining date instead: the day and
   the month have to match, and a whole year has to have gone by, so the day
   somebody joined is not itself an anniversary. What is announced is the
   number of years, which is why the year stored matters here and does not for
   a birthday. It goes to the same small group — the person, their manager,
   their reports and the colleagues under the same manager. */
function ebAnnivYears(doj, now = new Date()) {
  const s = String(doj || "").slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return 0;
  if (m[1] === "0000") return 0;
  if (Number(m[2]) !== now.getMonth() + 1 || Number(m[3]) !== now.getDate()) return 0;
  const years = now.getFullYear() - Number(m[1]);
  return years >= 1 ? years : 0;
}
function ebAnnivsForMe(people, meName, now = new Date()) {
  return (people || [])
    .map((p) => ({ p, years: ebAnnivYears(p.doj, now) }))
    .filter((x) => x.years > 0)
    .filter((x) => ebSameTeam(people, meName, x.p.name))
    .map((x) => ({ ...x.p, years: x.years, isMe: String(x.p.name || "").trim().toLowerCase() === String(meName || "").trim().toLowerCase() }));
}
const ebAnnivId = (name, stamp = ebToday()) => `anniv|${stamp}|${String(name || "").toLowerCase()}`;
/* "1 Year", "5 Years" */
const ebYearsText = (n) => `${n} ${Number(n) === 1 ? "Year" : "Years"}`;

/* A stamp is the day AND the build it was written by.

   Writing only the day meant a build installed later the same day found the
   day already stamped and stayed silent — which is what happened while this
   was being tried out. The build is part of it now, so a new version always
   gets its chance on the day it arrives. */
const ebDayStamp = () => `${ebToday()}|${typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : ""}`;
function ebStampDone(key) {
  try { return localStorage.getItem(key) === ebDayStamp(); } catch { return false; }
}
function ebStampSet(key) {
  try { localStorage.setItem(key, ebDayStamp()); } catch {}
}

/* Wishes already sent today, so the button cannot send twice. */
const WISH_KEY = "eb_bday_wished";
const ANNIV_WISH_KEY = "eb_anniv_wished";
function ebWishedSet(key = WISH_KEY) {
  try {
    const o = JSON.parse(localStorage.getItem(key) || "{}") || {};
    return new Set(o.on === ebToday() && Array.isArray(o.names) ? o.names : []);
  } catch { return new Set(); }
}
function ebMarkWished(name, key = WISH_KEY) {
  try {
    const set = ebWishedSet(key);
    set.add(String(name || "").toLowerCase());
    localStorage.setItem(key, JSON.stringify({ on: ebToday(), names: [...set] }));
  } catch {}
}

/* ---- iPhone-style slide to start/stop ---- */
function SlideToStart({ on, onToggle }) {
  const trackRef = useRef(null);
  const [x, setX] = useState(0);
  const [drag, setDrag] = useState(false);
  const startX = useRef(0);

  const maxX = () => (trackRef.current ? trackRef.current.offsetWidth - 62 : 200);

  const down = (e) => {
    setDrag(true);
    startX.current = (e.touches ? e.touches[0].clientX : e.clientX) - x;
  };
  const move = (e) => {
    if (!drag) return;
    const cx = (e.touches ? e.touches[0].clientX : e.clientX) - startX.current;
    setX(Math.max(0, Math.min(maxX(), cx)));
  };
  const up = () => {
    if (!drag) return;
    setDrag(false);
    if (x > maxX() * 0.75) onToggle();
    setX(0);
  };

  useEffect(() => {
    if (!drag) return;
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    window.addEventListener("touchmove", move);
    window.addEventListener("touchend", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
    };
  });

  return (
    <div className="slide-attend" ref={trackRef}>
      <div className="slide-text" style={{ opacity: drag || x > 8 ? 0 : 1, transition: "opacity 0.15s" }}>{on ? "Slide to Stop Attendance  ⟶" : "Slide to Start Attendance  ⟶"}</div>
      <button
        className={`slide-knob ${on ? "on" : ""} ${drag ? "dragging" : ""}`}
        style={{ left: 6 + x }}
        onMouseDown={down}
        onTouchStart={down}
      >
        {on ? <Square size={15} /> : <Play size={15} />}
      </button>
    </div>
  );
}

import L from "leaflet";
import { trackDistanceKm, cleanTrack } from "../lib/distance.js";

const todayStr = () =>
  new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

/* ------------------------------------------------ OTP LOGIN ------------------------------------------------ */
function FieldLogin({ onLogin }) {
  /* set by the API layer when the server rejected this phone's token because
     the same account signed in somewhere else */
  const [kicked] = useState(() => {
    try {
      const k = localStorage.getItem("eb_kicked") === "1";
      if (k) localStorage.removeItem("eb_kicked");
      return k;
    } catch { return false; }
  });
  const [mobile, setMobile] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState(1);        // 1 = enter mobile, 2 = enter otp
  const [maskedEmail, setMaskedEmail] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setInterval(() => setResendIn((v) => v - 1), 1000);
    return () => clearInterval(t);
  }, [resendIn]);

  const sendOtp = async () => {
    if (!mobile) { setErr("Enter your mobile / code"); return; }
    setBusy(true); setErr("");
    try {
      const r = await api.sendOtp(mobile.trim());
      if (r.sent) {
        setMaskedEmail(r.email || "");
        setStep(2);
        setResendIn(90);
      } else {
        setErr(r.error ? "Could not send OTP: " + r.error : "Could not send OTP. Contact admin.");
      }
    } catch (e) { setErr(e.message || "Failed to send OTP"); }
    setBusy(false);
  };

  const verify = async () => {
    if (!otp || otp.length < 4) { setErr("Enter the 6-digit OTP"); return; }
    setBusy(true); setErr("");
    try {
      const user = await api.verifyOtp(mobile.trim(), otp.trim());
      try {
        const Cap = window.Capacitor;
        if (Cap && Cap.Plugins && Cap.Plugins.LocalNotifications) await Cap.Plugins.LocalNotifications.requestPermissions();
        else if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();
        try { scheduleAttendanceReminders(); } catch {}   // 9:00-10:00 daily reminders
      } catch {}
      onLogin(user);
    } catch (e) { setErr(e.message || "Invalid OTP"); setBusy(false); }
  };

  /* pill input + coral button styling, shared by both steps */
  const pill = { width: "100%", boxSizing: "border-box", background: "#fff", border: "none", borderRadius: 999, padding: "15px 20px", fontSize: 15, color: "#1b2660", outline: "none", boxShadow: "0 10px 24px rgba(10,24,80,.18)", marginBottom: 14 };
  const coralBtn = { width: "100%", border: "none", borderRadius: 999, padding: "15px 14px", fontSize: 15.5, fontWeight: 800, color: "#fff", background: "linear-gradient(135deg,#ff7d5a,#ff5f6d)", boxShadow: "0 14px 30px rgba(255,95,90,.42)", cursor: "pointer", letterSpacing: .3 };

  return (
    <div className="phone-body" style={{ position: "relative", minHeight: "100%", display: "flex", flexDirection: "column", background: "linear-gradient(165deg,#1f57c8 0%,#2463D8 55%,#3576ea 100%)", overflow: "hidden" }}>
      {/* abstract organic FLUID coral blobs flowing from the top-right and
          bottom-left corners (matching the reference). Each corner has a deeper
          coral base layer + a bright #FF705E fluid layer + a gloss highlight. */}
      <svg viewBox="0 0 300 360" style={{ position: "absolute", top: 0, right: 0, width: 270, height: 322, zIndex: 0 }}>
        <defs>
          <radialGradient id="ebBlobA" cx="62%" cy="22%" r="85%">
            <stop offset="0%" stopColor="#ff9c87" />
            <stop offset="55%" stopColor="#FF705E" />
            <stop offset="100%" stopColor="#ec4b38" />
          </radialGradient>
          <filter id="ebBlobShA" x="-40%" y="-40%" width="180%" height="180%">
            <feDropShadow dx="-6" dy="10" stdDeviation="12" floodColor="#6a1405" floodOpacity="0.30" />
          </filter>
        </defs>
        <path filter="url(#ebBlobShA)" fill="#e0441f" opacity="0.92" d="M70,0 C120,0 120,52 175,58 C240,64 275,18 300,8 L300,268 C262,272 250,222 228,196 C196,158 206,120 168,100 C126,78 108,44 86,0 Z" />
        <path fill="url(#ebBlobA)" d="M110,0 C150,0 158,44 202,48 C252,52 280,14 300,4 L300,232 C270,236 254,196 234,174 C204,142 214,108 178,92 C140,74 130,40 110,0 Z" />
        <ellipse cx="205" cy="55" rx="40" ry="22" fill="#fff" opacity="0.20" transform="rotate(-18 205 55)" />
      </svg>
      <svg viewBox="0 0 300 360" style={{ position: "absolute", bottom: 0, left: 0, width: 270, height: 322, zIndex: 0 }}>
        <defs>
          <radialGradient id="ebBlobB" cx="62%" cy="22%" r="85%">
            <stop offset="0%" stopColor="#ff9c87" />
            <stop offset="55%" stopColor="#FF705E" />
            <stop offset="100%" stopColor="#e5472f" />
          </radialGradient>
          <filter id="ebBlobShB" x="-40%" y="-40%" width="180%" height="180%">
            <feDropShadow dx="6" dy="-10" stdDeviation="12" floodColor="#6a1405" floodOpacity="0.28" />
          </filter>
        </defs>
        <g transform="rotate(180 150 180)">
          <path filter="url(#ebBlobShB)" fill="#d83f1e" opacity="0.92" d="M70,0 C120,0 120,52 175,58 C240,64 275,18 300,8 L300,268 C262,272 250,222 228,196 C196,158 206,120 168,100 C126,78 108,44 86,0 Z" />
          <path fill="url(#ebBlobB)" d="M110,0 C150,0 158,44 202,48 C252,52 280,14 300,4 L300,232 C270,236 254,196 234,174 C204,142 214,108 178,92 C140,74 130,40 110,0 Z" />
          <ellipse cx="205" cy="55" rx="40" ry="22" fill="#fff" opacity="0.18" transform="rotate(-18 205 55)" />
        </g>
      </svg>

      <div style={{ position: "relative", zIndex: 1, flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "28px 26px", overflowY: "auto" }}>
        <div style={{ width: "100%", maxWidth: 360 }}>
          {/* logo badge */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginBottom: 22 }}>
            <div style={{ background: "#fff", borderRadius: 22, padding: "14px 26px", boxShadow: "0 18px 40px rgba(8,24,90,.34)" }}>
              <img src={logoImg} alt="Eurobond" style={{ height: 46, display: "block" }} />
            </div>
          </div>

          <h1 style={{ color: "#fff", fontSize: 26, fontWeight: 800, textAlign: "center", margin: "0 0 4px", letterSpacing: .2 }}>
            {step === 1 ? "Hey there 👋" : "Verify OTP"}
          </h1>
          <p style={{ textAlign: "center", color: "rgba(255,255,255,.82)", fontSize: 13, margin: "0 0 22px", lineHeight: 1.5 }}>
            {step === 1 ? "Sign in to your Eurobond CRM account" : `Enter the OTP sent to ${maskedEmail || "your email"}`}
          </p>

          {kicked && step === 1 && (
            <div style={{ background: "rgba(255,255,255,.16)", color: "#fff", borderRadius: 14, padding: "11px 14px", fontSize: 12.5, marginBottom: 14, fontWeight: 600, border: "1px solid rgba(255,255,255,.28)" }}>
              You were signed out because this account was opened on another phone. One login works on one phone at a time.
            </div>
          )}

          {step === 1 ? (
            <>
              <input
                placeholder="Mobile number or employee code"
                value={mobile}
                onChange={(e) => { setMobile(e.target.value); setErr(""); }}
                onKeyDown={(e) => e.key === "Enter" && sendOtp()}
                style={pill}
              />
              {err && <div style={{ color: "#fff", background: "rgba(214,69,69,.35)", borderRadius: 10, padding: "8px 12px", fontSize: 12.5, fontWeight: 700, margin: "-4px 0 12px" }}>{err}</div>}
              <button style={{ ...coralBtn, opacity: busy ? 0.7 : 1 }} disabled={busy} onClick={sendOtp}>
                {busy ? "Sending OTP…" : "Send OTP"}
              </button>
            </>
          ) : (
            <>
              <input
                inputMode="numeric"
                maxLength={6}
                placeholder="6-digit OTP"
                value={otp}
                onChange={(e) => { setOtp(e.target.value.replace(/\D/g, "")); setErr(""); }}
                onKeyDown={(e) => e.key === "Enter" && verify()}
                style={{ ...pill, fontSize: 20, letterSpacing: 7, textAlign: "center", fontWeight: 800 }}
              />
              {err && <div style={{ color: "#fff", background: "rgba(214,69,69,.35)", borderRadius: 10, padding: "8px 12px", fontSize: 12.5, fontWeight: 700, margin: "-4px 0 12px" }}>{err}</div>}
              <button style={{ ...coralBtn, opacity: busy ? 0.7 : 1 }} disabled={busy} onClick={verify}>
                {busy ? "Verifying…" : "Verify & Login"}
              </button>
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16, fontSize: 12.5 }}>
                <button onClick={() => { setStep(1); setOtp(""); setErr(""); }} style={{ background: "none", border: "none", color: "#fff", fontWeight: 700, cursor: "pointer" }}>← Change number</button>
                <button disabled={resendIn > 0 || busy} onClick={sendOtp} style={{ background: "none", border: "none", color: resendIn > 0 ? "rgba(255,255,255,.55)" : "#ffd36e", fontWeight: 800, cursor: resendIn > 0 ? "default" : "pointer" }}>
                  {resendIn > 0 ? `Resend in ${Math.floor(resendIn / 60)}:${String(resendIn % 60).padStart(2, "0")}` : "Resend OTP"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}



/* ---- Firebase Cloud Messaging: real push so alerts arrive instantly even when
   the app is fully closed. Registers the device and sends the token to the server. ---- */
if (typeof window !== "undefined") window.ebEnablePush = () => registerPush();
async function registerPush() {
  try {
    const Cap = typeof window !== "undefined" ? window.Capacitor : null;
    const PN = Cap && Cap.Plugins && Cap.Plugins.PushNotifications;
    if (!PN) return;                                    // web / plugin not installed
    /* IMPORTANT: attach the listeners BEFORE register(), otherwise the
       "registration" event fires first and the token is lost. */
    await PN.addListener("registration", async (t) => {
      const token = t && t.value;
      if (!token) return;
      try {
        await api.savePushToken(token);            // always send (server upserts)
        localStorage.setItem("eb_fcm_token", token);
      } catch (e) {
        /* not logged in yet / network — retry shortly */
        setTimeout(() => { api.savePushToken(token).then(() => localStorage.setItem("eb_fcm_token", token)).catch(() => {}); }, 6000);
      }
    });
    await PN.addListener("registrationError", (e) => {
      try { localStorage.setItem("eb_fcm_error", JSON.stringify(e || {})); } catch {}
    });

    let perm = await PN.checkPermissions();
    if (perm.receive !== "granted") perm = await PN.requestPermissions();
    if (perm.receive !== "granted") return;
    await PN.register();
    /* app in foreground -> show it ourselves so it never gets missed */
    PN.addListener("pushNotificationReceived", (n) => {
      try {
        phoneNotify(n.title || "Eurobond CRM", n.body || "", {
          notifId: (n.data && n.data.notifId) || "",
          link: (n.data && n.data.link) || "/app/notifications",
        });
      } catch {}
      /* The server sends this when a phone has gone quiet. Receiving it means the
         app just woke up, so restart tracking right here — this is what recovers
         a phone that froze the app. */
      try {
        /* the server's wake-up arrives as a data-only message, so the text is in
           n.data rather than n.title / n.body */
        const d0 = n.data || {};
        const t = `${n.title || d0.ebTitle || ""} ${n.body || d0.ebBody || ""}`.toLowerCase();
        if (d0.ebWake === "1" || t.includes("tracking stopped") || t.includes("no location recorded") || t.includes("not been recorded")) {
          (async () => {
            try {
              if (localStorage.getItem("eb_att_on") !== "1") return;
              const d = await api.attToday();
              const sess = d && d.session;
              if (sess && String(sess.status).toUpperCase() === "RUNNING") {
                setTrackerSession(sess.id, (loadGpsCfg().intervalSec ?? 30) * 1000, api.attPoints);
                /* make a noise too — the person switched something off and the
                   phone had frozen the app, so this push is the wake-up */
                try {
                  const P2 = window.Capacitor && window.Capacitor.Plugins;
                  if (P2 && P2.LocalNotifications) {
                    await P2.LocalNotifications.schedule({
                      notifications: [{
                        id: 74196,
                        title: "Tracking Interrupted!",
                        body: "Attendance tracking stopped. Please check Location, Network and Notifications.",
                        channelId: "eurobond_reminder",
                        smallIcon: "ic_stat_notify",
                        schedule: { at: new Date(Date.now() + 500), allowWhileIdle: true },
                      }],
                    });
                  }
                } catch {}
              }
            } catch {}
          })();
        }
      } catch {}
    });
    /* tapped from the tray -> open the right screen */
    PN.addListener("pushNotificationActionPerformed", (ev) => {
      try {
        const d = (ev && ev.notification && ev.notification.data) || {};
        let link = d.link || "/app/notifications";
        if (link.includes("expense")) link = link.includes("/expense/format/") ? link : "/app/expense";
        else if (link.includes("enquiry")) link = "/app/m/enquiry";
        else if (link.includes("followup")) link = "/app/followup";
        /* the approval screen before the plain list — see the note in the
           notifications screen; the short match used to win */
        else if (link.includes("leave-approval")) link = "/app/leave-approval";
        else if (link.includes("leave")) link = "/app/leave";
        else if (link.startsWith("/admin") || !link.startsWith("/app")) link = "/app/notifications";
        window.location.href = link;
      } catch {}
    });
  } catch {}
}

/* ---- Daily attendance reminders: 9:00 AM to 10:00 AM, every 10 minutes ----
   Scheduled with the OS so they fire even when the app is fully closed.
   They are cancelled for the day as soon as attendance is started. */
const ATT_REMINDER_IDS = [910001, 910002, 910003, 910004, 910005, 910006, 910007, 910008, 910009];
/* logout reminders: 7:00 PM to 8:00 PM, every 10 minutes */
const LOGOUT_REMINDER_IDS = [920001, 920002, 920003, 920004, 920005, 920006, 920007];
async function scheduleAttendanceReminders() {
  try {
    const Cap = typeof window !== "undefined" ? window.Capacitor : null;
    const LN = Cap && Cap.Plugins && Cap.Plugins.LocalNotifications;
    if (!LN) return;
    try { await LN.requestPermissions(); } catch {}
    if (LN.createChannel) {
      try {
        await LN.createChannel({
          id: "eurobond_reminder", name: "Attendance Reminders",
          description: "Morning reminders to start attendance",
          importance: 5, visibility: 1, sound: "default", vibration: true, lights: true,
        });
      } catch {}
    }
    /* clear any previously scheduled ones so we never stack duplicates */
    try {
      const old = [];
      for (let day = 0; day < 7; day++) ATT_REMINDER_IDS.forEach((id) => old.push({ id: id + day * 10 }));
      await LN.cancel({ notifications: old });
    } catch {}

    /* Has today already been marked?

       These reminders are cancelled the moment attendance starts, but this
       routine runs again every time the app is opened — and it used to arm the
       whole week from scratch, today included. So somebody who logged in at
       9:05 and opened the app again at 9:15 had 9:20, 9:30 and the rest put
       back, and was told to mark an attendance they had already marked. Today
       is now skipped once a session exists for it, whether it is still running
       or already closed. */
    let doneToday = false;
    try {
      const d = await api.attToday();
      doneToday = !!(d && d.session);
    } catch {
      /* no answer from the server - fall back on what this phone last knew, so
         a weak signal cannot bring the reminders back either */
      try { doneToday = localStorage.getItem("eb_att_marked") === ebToday(); } catch {}
    }

    /* Days off must stay quiet, so instead of a blind daily repeat we schedule
       the next 7 working days one by one, skipping Sundays, company holidays and
       the person's approved leave. Re-runs whenever the app opens. */
    const off = new Set();
    try {
      const h = await api.list("holidays", false);
      (h.records || []).forEach((r) => { const d = r.data || {}; if (d.date) off.add(String(d.date).slice(0, 10)); });
    } catch {}
    try {
      const me = CU();
      const l = await api.list("leave", true);
      (l.records || []).map((r) => r.data || {})
        .filter((d) => d.createdBy === me.name && !String(d.status || "").toLowerCase().startsWith("reject"))
        .forEach((d) => {
          const a = new Date(d.from || d.fromDate || d.date);
          const b = new Date(d.to || d.toDate || d.from || d.date);
          if (isNaN(a.getTime())) return;
          for (let x = new Date(a); x <= (isNaN(b.getTime()) ? a : b); x.setDate(x.getDate() + 1)) {
            off.add(x.toISOString().slice(0, 10));
          }
        });
    } catch {}

    /* #19 — 9:00–9:50 the usual reminder, then a 30-minute countdown to the
       10:30 cut-off: 10:00 → 30 min left, 10:10 → 20 min, 10:20 → 10 min.
       After 10:30 the window is up; at 11:00 the app marks the day absent. */
    const times = [
      [9, 0, "Please start your attendance login for today."],
      [9, 10, "Please start your attendance login for today."],
      [9, 20, "Please start your attendance login for today."],
      [9, 30, "Please start your attendance login for today."],
      [9, 40, "Please start your attendance login for today."],
      [9, 50, "Please start your attendance login for today."],
      [10, 0, "⏳ 30 minutes left to mark your attendance (by 10:30 AM)."],
      [10, 10, "⏳ 20 minutes left to mark your attendance (by 10:30 AM)."],
      [10, 20, "⏳ 10 minutes left — mark your attendance now (by 10:30 AM)."],
    ];
    /* compare on the LOCAL calendar date, not the UTC one — toISOString shifts
       the date across the IST day boundary, which let a holiday slip through and
       a reminder fire on an off day */
    const ymdLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const notifications = [];
    for (let day = 0; day < 7; day++) {
      const base = new Date();
      base.setDate(base.getDate() + day);
      if (day === 0 && doneToday) continue;                    // already marked today
      if (base.getDay() === 0) continue;                       // Sunday
      if (off.has(ymdLocal(base))) continue;                   // holiday / leave
      times.forEach(([h, m, body], i) => {
        const at = new Date(base);
        at.setHours(h, m, 0, 0);
        if (at.getTime() <= Date.now()) return;                // already past
        notifications.push({
          id: ATT_REMINDER_IDS[i] + day * 10,
          title: "Attendance Reminder",
          body,
          channelId: "eurobond_reminder",
          smallIcon: "ic_stat_notify",
          schedule: { at, allowWhileIdle: true },
        });
      });
    }
    if (notifications.length) await LN.schedule({ notifications });
  } catch {}
}
/* stop today's reminders once the person has logged attendance */
async function cancelAttendanceReminders() {
  /* remember the day, so a later app-open cannot put today's back */
  try { localStorage.setItem("eb_att_marked", ebToday()); } catch {}
  try {
    const Cap = typeof window !== "undefined" ? window.Capacitor : null;
    const LN = Cap && Cap.Plugins && Cap.Plugins.LocalNotifications;
    if (LN) {
      const all = [];
      for (let day = 0; day < 7; day++) ATT_REMINDER_IDS.forEach((id) => all.push({ id: id + day * 10 }));
      await LN.cancel({ notifications: all });
    }
  } catch {}
}

/* ---- Evening logout reminders: 7:00 PM to 8:00 PM, every 10 minutes.
   Scheduled with the OS so they fire with the app closed, and cancelled
   as soon as the person stops attendance for the day. ---- */
async function scheduleLogoutReminders() {
  try {
    const Cap = typeof window !== "undefined" ? window.Capacitor : null;
    const LN = Cap && Cap.Plugins && Cap.Plugins.LocalNotifications;
    if (!LN) return;
    try { await LN.cancel({ notifications: LOGOUT_REMINDER_IDS.map((id) => ({ id })) }); } catch {}
    const times = [[19, 0], [19, 10], [19, 20], [19, 30], [19, 40], [19, 50], [20, 0]];
    const notifications = times.map(([h, m], i) => {
      const at = new Date();
      at.setHours(h, m, 0, 0);
      if (at.getTime() <= Date.now()) at.setDate(at.getDate() + 1);
      return {
        id: LOGOUT_REMINDER_IDS[i],
        title: "Attendance Logout Reminder",
        body: "Please complete your attendance logout for today.",
        channelId: "eurobond_reminder",
        smallIcon: "ic_stat_notify",
        /* today only — re-armed each day attendance is started, so it never
           fires on a Sunday, holiday or leave day */
        schedule: { at, allowWhileIdle: true },
      };
    }).filter(Boolean);
    if (notifications.length) await LN.schedule({ notifications });
  } catch {}
}
/* Reminders for anything planned for later — a customer meeting, an enquiry
   call-back, a Biltrax appointment:
     - the evening before (7 PM)
     - the morning of the day (9 AM)
     - 1 hour before, and 10 minutes before, when a time was given
   Each plan gets its own set of ids, so saving it again replaces the old set
   instead of piling up duplicates. */
async function scheduleMeetingReminder(title, dateIso, note, timeHHMM, kind = "Meeting") {
  try {
    const Cap = typeof window !== "undefined" ? window.Capacitor : null;
    const LN = Cap && Cap.Plugins && Cap.Plugins.LocalNotifications;
    if (!LN || !dateIso) return;
    const day = String(dateIso).slice(0, 10);
    const base = 930000 + (Math.abs(hashCode(kind + title + day)) % 60000) * 4;
    const ids = [base, base + 1, base + 2, base + 3];
    try { await LN.cancel({ notifications: ids.map((id) => ({ id })) }); } catch {}

    const when = timeHHMM ? ` at ${fmt12(timeHHMM)}` : "";
    const what = `${title}${note ? " — " + note : ""}`;
    const list = [];
    const push = (id, at, head, body) => { if (at.getTime() > Date.now()) list.push({
      id, title: head, body, channelId: "eurobond_reminder", smallIcon: "ic_stat_notify",
      schedule: { at, allowWhileIdle: true },
    }); };

    const eve = new Date(day + "T19:00:00"); eve.setDate(eve.getDate() - 1);
    push(ids[0], eve, `${kind} tomorrow`, `${what}${when}`);
    push(ids[1], new Date(day + "T09:00:00"), `${kind} today`, `${what}${when}`);
    if (timeHHMM) {
      const at = new Date(`${day}T${timeHHMM}:00`);
      push(ids[2], new Date(at.getTime() - 60 * 60 * 1000), `${kind} in 1 hour`, what);
      push(ids[3], new Date(at.getTime() - 10 * 60 * 1000), `${kind} in 10 minutes`, what);
    }
    if (list.length) await LN.schedule({ notifications: list });
  } catch {}
}
if (typeof window !== "undefined") window.ebScheduleReminder = scheduleMeetingReminder;
function fmt12(hhmm) {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  if (isNaN(h)) return hhmm;
  const ap = h >= 12 ? "PM" : "AM";
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${ap}`;
}
function hashCode(str) { let h = 0; for (let i = 0; i < String(str).length; i++) h = (h << 5) - h + String(str).charCodeAt(i) | 0; return h; }

async function cancelLogoutReminders() {
  try {
    const Cap = typeof window !== "undefined" ? window.Capacitor : null;
    const LN = Cap && Cap.Plugins && Cap.Plugins.LocalNotifications;
    if (LN) await LN.cancel({ notifications: LOGOUT_REMINDER_IDS.map((id) => ({ id })) });
  } catch {}
}

/* ------------------------------------------------ SHARED HEAD ------------------------------------------------ */
/* Reloads the screen's data. Spins while it works, so a slow network still
   looks like something is happening. */
/* Reload whatever this screen shows when Refresh is pressed.

   The button used to clear the stored lists and spin, but a screen that had
   already fetched its own data sat there unchanged — only the screens that
   happened to listen for the event came back fresh. Every list uses this, so
   one press reloads the page you are looking at as well as the rest. */
/* How many times Refresh has been pressed. The whole screen is rebuilt on each
   press, which is the only way to be sure every screen reloads — several of them
   fetch their data in their own way and could not all be asked one by one.

   This counts presses of the button and nothing else. It used to count every
   time the app came back to the front, which rebuilt the open screen — and
   anything half-finished on it was thrown away. Picking a screenshot sends the
   app to the background while the phone's gallery is open, so coming back from
   the gallery wiped the ticket being written, screenshot and all: the
   attachment looked like it had simply failed. Returning from the background
   still reloads data; it no longer destroys what is on screen. */
function useRefreshTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const h = () => setTick((n) => n + 1);
    window.addEventListener("eb-refresh-pressed", h);
    return () => window.removeEventListener("eb-refresh-pressed", h);
  }, []);
  return tick;
}

/* Reload this screen's data whenever the app comes back to the front or Refresh
   is pressed. If the reload returns something to wait on, it is handed back to
   the Refresh button so the spinner keeps turning until the data has actually
   arrived rather than stopping after a fixed moment. */
function useAppRefresh(fn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const h = (e) => {
      try {
        const out = ref.current && ref.current();
        const jobs = e && e.detail && e.detail.jobs;
        if (jobs && out && typeof out.then === "function") jobs.push(out);
      } catch {}
    };
    window.addEventListener("eb-app-resumed", h);
    return () => window.removeEventListener("eb-app-resumed", h);
  }, []);
}

/* ------------------------------------------------ HOME ------------------------------------------------ */
const ATT_START_HOUR = 0;      // midnight — attendance can be marked any time of day
const ATT_END_HOUR = 23;       // window closes at 11:55 PM
const ATT_END_MIN = 55;
const withinAttWindow = () => { const d = new Date(); const mins = d.getHours() * 60 + d.getMinutes(); return mins >= ATT_START_HOUR * 60 && mins < ATT_END_HOUR * 60 + ATT_END_MIN; };
function FieldHome({ attChecked, onBooted, attendanceOn, doneToday, setAttendanceOn, tracking, expenses, followups, leaves, onStartAttendance, onStopAttendance }) {
  const [seg, setSeg] = useState("Matrics");
  /* Meetings still ahead of them this month. An appointment whose time has gone
     by is no longer something to do, so it drops out of the count the moment it
     passes — a tile that keeps counting yesterday's meetings tells you nothing.
     A meeting with no time on it counts until the end of that day. */
  const [monthMeetings, setMonthMeetings] = useState(0);
  useEffect(() => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const mKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const stillAhead = (c) => {
      const day = String(c.nextMeetingDate || "").slice(0, 10);
      if (!day.startsWith(mKey)) return false;
      const time = String(c.nextMeetingTime || "").trim();
      const when = new Date(`${day}T${/^\d{1,2}:\d{2}/.test(time) ? time.slice(0, 5) : "23:59"}:00`);
      return !isNaN(when.getTime()) && when.getTime() >= Date.now();
    };
    api.customers("", true)
      .then((d) => setMonthMeetings((d.customers || []).filter(stillAhead).length))
      .catch(() => setMonthMeetings(0));
  }, []);

  /* #Off-Day — on a Sunday or a company Holiday the swipe is replaced by a
     SUNDAY / HOLIDAY greeting, UNLESS the person has an APPROVED Off-Day Work
     request for today (then they may start attendance as usual). */
  const [offDay, setOffDay] = useState({ isOff: false, kind: "", approved: false, ready: false });
  useEffect(() => {
    const d0 = new Date();
    const today = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, "0")}-${String(d0.getDate()).padStart(2, "0")}`;
    let kind = d0.getDay() === 0 ? "sunday" : "";
    (async () => {
      try {
        const h = await api.list("holidays", false);
        const hs = (h.records || h.holidays || []).map((r) => r.data || r);
        if (hs.some((x) => String(x.date || x.from || x.on || "").slice(0, 10) === today)) kind = "holiday";
      } catch {}
      let approved = false;
      if (kind) {
        try {
          const o = await api.list("offDayWork", true);
          approved = (o.records || []).map((r) => r.data || r).some((x) => String(x.date || "").slice(0, 10) === today && /appro/i.test(x.status || ""));
        } catch {}
      }
      setOffDay({ isOff: !!kind, kind, approved, ready: true });
    })();
  }, []);
  const [sheet, setSheet] = useState(false);
  const [, tickHome] = useState(0);
  const nav = useNavigate();
  /* #6 — a resigned employee sees the home screen, but only the attendance
     swipe on it; every module card/quick-action is hidden. */
  const isResigned = Number(CU().resigned) === 1;
  /* #19 — after 11:00 AM, if the day was never started, attendance is locked and
     the day counts as Absent, unless an admin unlocked it from Check-in. */
  const [attUnlocked, setAttUnlocked] = useState(false);
  const [attUnlockReady, setAttUnlockReady] = useState(false);
  useEffect(() => { api.attLockStatus().then((d) => setAttUnlocked(!!(d && d.unlocked))).catch(() => {}).finally(() => setAttUnlockReady(true)); }, []);
  const _nowH = new Date().getHours();
  const lockedAbsent = _nowH >= 11 && !doneToday && !attendanceOn && !attUnlocked;

  /* holiday reminders — run once per day (region-wise: 2 days before, 1 day before, same day) */
  useEffect(() => {
    const key = "holRemind_" + new Date().toISOString().slice(0, 10);
    if (!localStorage.getItem(key)) {
      api.holidayRemind().then(() => localStorage.setItem(key, "1")).catch(() => {});
    }
  }, []);

  /* live clock for Summary duration (was crashing: durationMs undefined) */
  useEffect(() => {
    if (!attendanceOn || seg !== "Summary") return;
    const id = setInterval(() => tickHome((v) => v + 1), 1000);
    return () => clearInterval(id);
  }, [attendanceOn, seg]);

  const durationMs = tracking.startedAt
    ? (attendanceOn
        ? Date.now() - tracking.startedAt
        : (tracking.stoppedAt || tracking.startedAt) - tracking.startedAt)
    : 0;

  const fuDone = followups.filter((f) => (f.status || "").toLowerCase() === "completed").length;
  const leavePending = leaves.filter((l) => (l.status || "").toLowerCase() === "pending").length;
  /* the home tiles are about today and this month, not everything ever saved */
  const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const todayKey = isoLocal(new Date());
  const monthKey = todayKey.slice(0, 7);
  const dayOf = (v) => {
    const t = String(v || "").trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
    const d = new Date(t);
    return isNaN(d.getTime()) ? "" : isoLocal(d);
  };
  /* Today only. The row's own timestamp is trusted first: a form field can be
     blank, or hold the date of a meeting rather than the day the entry was
     made, and either of those made the tile show the whole list. */
  /* Work done today, not diary entries. Putting a date in for the next call is
     saved the same way a visit is, so a tile counting every saved row climbed
     each time someone merely arranged an appointment. An entry that carries
     nothing but a next-meeting date is left out. */
  const realEntry = (f) => {
    const said = String(f.notes || f.remark || "").trim() !== "";
    const planOnly = !said && String(f.nextMeetingDate || "").trim() !== "";
    return !planOnly;
  };
  const custToday = followups.filter((f) =>
    dayOf(f._at || f.createdAt || f.created_at || f.date) === todayKey && realEntry(f)).length;
  const expMonth = expenses
    .filter((e) => dayOf(e.periodTo || e.createdAt || e.date || e._at).slice(0, 7) === monthKey)
    .reduce((s, e) => s + (Number(e.amount) || 0), 0);

  const metrics = [
    { label: "Calendar", icon: <CalendarDays size={15} />, big: monthMeetings, note: "meetings this month", to: "/app/calendar" },
    { label: "Customer", icon: <ClipboardList size={15} />, big: `${custToday}`, note: "added today", to: "/app/customers" },
    { label: "Leave", icon: <CalendarDays size={15} />, big: leavePending, note: "pending approvals", to: "/app/leave" },
    { label: "Expense", icon: <Wallet size={15} />, big: "₹" + expMonth.toLocaleString("en-IN"), note: "claimed this month", to: "/app/expense" },
  ];

  /* #boot — tell the app the Home data (attendance status + Sunday/Holiday +
     lock) is ready, so the app-level logo splash can lift. Until then the hero
     never shows, so it can't flash ABSENT → SUNDAY or a wrong "start". */
  const bootReady = attChecked && offDay.ready && attUnlockReady;
  useEffect(() => { if (bootReady) { homeBootedOnce = true; onBooted && onBooted(); } }, [bootReady]);

  return (
    <>
      <div className="f-hero">
        <div className="f-hero-top">
          <div>
            <div className="f-hello">Good day 👋</div>
            <div className="f-name">{CU().name}</div>
            <div className="f-date">{todayStr()} · {(CU().designation || CU().role || "Field")}</div>
          </div>
          {/* Refresh, next to the bell.

              Home decides whether to offer attendance from what the server last
              said. Left in the background, or opened on a weak connection, that
              answer can be stale, and someone who had already marked attendance
              was asked to mark it again — pressing this asks the server again. */}
          {/* both the same size, in the same box, centred on one line */}
          <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
            <RefreshBtn size={20} />
            <BellWithBadge onClick={() => nav("/app/notifications")} />
          </div>
        </div>
        {doneToday ? (
          <div style={{ background: "#e8f7ee", border: "1.5px solid #7ed9a0", borderRadius: 16, padding: "16px", textAlign: "center", fontWeight: 800, color: "#1f7a44", fontSize: 14 }}>
            ✓ Attendance completed for today
          </div>
        ) : (offDay.isOff && !offDay.approved && !attendanceOn) ? (
          /* Sunday / Holiday greeting — work only after an approved Off-Day Work request */
          <div style={{ background: offDay.kind === "sunday" ? "#eef4ff" : "#fff6e9", border: "1.5px solid " + (offDay.kind === "sunday" ? "#b9cdf5" : "#f3dca6"), borderRadius: 16, padding: "16px", textAlign: "center" }}>
            <div style={{ fontWeight: 900, fontSize: 18, letterSpacing: 0.5, color: offDay.kind === "sunday" ? "#1b3a8f" : "#b26a00" }}>{offDay.kind === "sunday" ? "SUNDAY" : "HOLIDAY"}</div>
            <div style={{ fontWeight: 600, fontSize: 12.5, marginTop: 4, color: offDay.kind === "sunday" ? "#3a4a7a" : "#8a6400" }}>
              {offDay.kind === "sunday" ? "Happy Sunday 🎉" : `Enjoy your holiday${(CU().name || "").split(" ")[0] ? ", " + (CU().name || "").split(" ")[0] : ""} 🎉`}
            </div>
          </div>
        ) : lockedAbsent ? (
          /* #19 — not started by 11:00 AM: the day is Absent and the swipe is
             gone until an admin unlocks it from Check-in. */
          <div style={{ background: "#fdecec", border: "1.5px solid #f3a3a3", borderRadius: 16, padding: "16px", textAlign: "center" }}>
            <div style={{ fontWeight: 900, color: "#c0392b", fontSize: 18, letterSpacing: 0.5 }}>ABSENT</div>
            <div style={{ fontWeight: 600, color: "#9b4a44", fontSize: 12.5, marginTop: 4 }}>Attendance was not started by 10:30 AM.</div>
          </div>
        ) : !withinAttWindow() && !attendanceOn ? (
          <div style={{ background: "#f1f3f8", border: "1.5px solid #d7dcef", borderRadius: 16, padding: "16px", textAlign: "center", fontWeight: 700, color: "var(--muted)", fontSize: 13 }}>
            Attendance available 12:00 AM – 11:55 PM
          </div>
        ) : (
          <SlideToStart on={attendanceOn} onToggle={() => { if (!attendanceOn) { onStartAttendance(); } else { onStopAttendance(); } }} />
        )}
      </div>

      {!isResigned && seg === "Matrics" && (
        <div className="f-cards">
          {metrics.map((m) => (
            <Link to={m.to} key={m.label} className="f-metric" style={{ textDecoration: "none", color: "inherit" }}>
              <h5>{m.icon} {m.label}</h5>
              <div className="big">{m.big}</div>
              <small>{m.note}</small>
            </Link>
          ))}
        </div>
      )}
      {!isResigned && seg === "Summary" && (
        <div className="f-list-pad">
          <div className="f-metric" style={{ marginBottom: 10 }}>
            <h5><Navigation size={15} /> Today's distance</h5>
            <div className="big">{fmtKm(tracking.km)}</div>
            <small>{tracking.points.length} location points recorded</small>
          </div>
          <div className="f-metric" style={{ marginBottom: 10 }}>
            <h5><Clock size={15} /> Working time</h5>
            <div className="big">{tracking.startedAt ? fmtDuration(durationMs) : "00:00:00"}</div>
            <small>since attendance start</small>
          </div>
          <div className="f-metric">
            <h5><CheckCircle2 size={15} /> Beat route</h5>
            <div className="big" style={{ fontSize: 18 }}>{(CU().beat || "—")}</div>
            <small>{(CU().city || "—")}</small>
          </div>
        </div>
      )}

      {sheet && (
        <div className="f-sheet-mask" onClick={() => setSheet(false)}>
          <div className="f-sheet" onClick={(e) => e.stopPropagation()}>
            <div style={{ fontFamily: "Bricolage Grotesque", fontWeight: 700, marginBottom: 12 }}>Quick actions</div>
            <div className="f-sheet-grid">
              {[
                { t: "Add New Customer", ic: <ClipboardList size={18} />, to: "/app/followup/new" },
                { t: "Apply Leave", ic: <CalendarDays size={18} />, to: "/app/leave/new" },
                { t: "Add Expense", ic: <Wallet size={18} />, to: "/app/expense/new" },
                { t: "Add Site-Project", ic: <Building2 size={18} />, to: "/app/project/new" },
              ].map((a) => (
                <button key={a.t} onClick={() => { setSheet(false); nav(a.to); }}>
                  <span className="ic">{a.ic}</span>
                  {a.t}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* #6 — a resigned employee can only mark attendance, so the quick-add
          actions (customer, leave, expense, site-project) are hidden for them */}
      {Number(CU().resigned) !== 1 && <button className="f-fab" onClick={() => setSheet(true)}><Plus size={24} /></button>}
    </>
  );
}

/* ---- One-time background-tracking setup: requests permissions + opens the
   OEM battery/autostart screens so GPS never sleeps. Works on all brands. ---- */
function GpsSetupModal({ onClose }) {
  const Cap = typeof window !== "undefined" ? window.Capacitor : null;
  const P = Cap && Cap.Plugins;
  const isNative = Cap && Cap.isNativePlatform && Cap.isNativePlatform();
  const [done, setDone] = useState({});

  const mark = (k) => setDone((d) => ({ ...d, [k]: true }));

  const askNotif = async () => { try { await P.LocalNotifications.requestPermissions(); mark("notif"); } catch {} };
  const askLoc = async () => { try { await P.Geolocation.requestPermissions(); mark("loc"); } catch {} };
  const askBattery = async () => {
    try {
      const _plat = (window.Capacitor && typeof window.Capacitor.getPlatform === "function") ? window.Capacitor.getPlatform() : "";
      if (_plat === "android" && P.BatteryOptimization) {
        const r = await P.BatteryOptimization.isBatteryOptimizationEnabled();
        if (r && r.enabled) await P.BatteryOptimization.requestIgnoreBatteryOptimization();
        else await P.BatteryOptimization.openBatteryOptimizationSettings();
        mark("battery");
      }
    } catch {}
  };
  /* Ask Android whether "Display over other apps" is really granted — the row
     used to turn green just because the button was tapped, which hid the fact
     that the warning banner could never be drawn. */
  const checkOverlay = async () => {
    try {
      const P2 = window.Capacitor && window.Capacitor.Plugins;
      if (P2 && P2.BatteryOptimization && P2.BatteryOptimization.canDrawOverlays) {
        const r = await P2.BatteryOptimization.canDrawOverlays();
        return !!(r && (r.granted ?? r.value ?? r.enabled));
      }
    } catch {}
    return null;                       // unknown
  };

  const askOverlay = async () => {
    /* "Display over other apps" — the only way to show the warning when the
       person has switched notifications off. Opens the exact settings screen. */
    try {
      const P2 = window.Capacitor && window.Capacitor.Plugins;
      if (P2 && P2.AppLauncher && P2.AppLauncher.openUrl) {
        const r = await P2.AppLauncher.openUrl({
          url: "intent:#Intent;action=android.settings.action.MANAGE_OVERLAY_PERMISSION;end",
        });
        if (r && r.completed) { mark("overlay"); return; }
      }
    } catch {}
    try { if (P.App && P.App.openSettings) { await P.App.openSettings(); mark("overlay"); return; } } catch {}
    alert("Open: Settings → Apps → Eurobond CRM → Display over other apps → Allow");
  };

  const openAppSettings = async () => {
    /* Take the person straight to the right screen. Autostart lives in each
       manufacturer's own settings app (not part of Android), so we try the known
       screens first and fall back to this app's details page. */
    const tryIntent = async (pkg, cls) => {
      try {
        const P2 = window.Capacitor && window.Capacitor.Plugins;
        if (P2 && P2.AppLauncher && P2.AppLauncher.openUrl) {
          const url = `intent:#Intent;component=${pkg}/${cls};end`;
          const r = await P2.AppLauncher.openUrl({ url });
          if (r && r.completed) return true;
        }
      } catch {}
      return false;
    };

    const oem = (navigator.userAgent || "").toLowerCase();
    const targets = [];
    if (/miui|xiaomi|redmi|poco/.test(oem)) targets.push(["com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"]);
    if (/vivo|iqoo/.test(oem)) targets.push(["com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"]);
    if (/oppo|realme|cph/.test(oem)) targets.push(["com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"]);
    if (/samsung|sm-/.test(oem)) targets.push(["com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity"]);
    if (/honor|huawei/.test(oem)) targets.push(["com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"]);

    for (const [pkg, cls] of targets) {
      if (await tryIntent(pkg, cls)) { mark("oem"); return; }
    }
    /* battery-optimisation screen (standard Android) */
    try {
      if (P.BatteryOptimization && P.BatteryOptimization.openBatteryOptimizationSettings) {
        await P.BatteryOptimization.openBatteryOptimizationSettings(); mark("oem"); return;
      }
    } catch {}
    /* this app's own settings page — Battery and Autostart are both one tap away */
    try { if (P.App && P.App.openSettings) { await P.App.openSettings(); mark("oem"); return; } } catch {}
    try {
      if (P.NativeSettings && P.NativeSettings.openAndroid) {
        await P.NativeSettings.openAndroid({ option: "application_details" }); mark("oem"); return;
      }
    } catch {}
    alert("Open: Settings → Apps → Eurobond CRM → Battery → No restrictions, then turn Autostart ON.");
  };


  const Row = ({ n, title, desc, btn, onClick, k }) => (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "12px 0", borderBottom: "1px solid #eef0f6" }}>
      <div style={{ width: 26, height: 26, borderRadius: "50%", background: done[k] ? "#20bf6b" : "var(--navy)", color: "#fff", display: "grid", placeItems: "center", fontWeight: 800, fontSize: 13, flexShrink: 0 }}>{done[k] ? "✓" : n}</div>
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 800, fontSize: 13.5, color: "var(--ink)" }}>{title}</div>
        <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2, lineHeight: 1.4 }}>{desc}</div>
        <button onClick={onClick} style={{ marginTop: 8, background: done[k] ? "#e8f7ee" : "var(--navy)", color: done[k] ? "#1f7a44" : "#fff", border: "none", borderRadius: 8, padding: "7px 14px", fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}>{done[k] ? "Done ✓" : btn}</button>
      </div>
    </div>
  );

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.55)", zIndex: 9999, display: "grid", placeItems: "center", padding: 18 }}>
      <div style={{ background: "#fff", borderRadius: 16, maxWidth: 400, width: "100%", maxHeight: "90vh", overflowY: "auto", padding: 20, boxShadow: "0 20px 60px rgba(0,0,0,.3)" }}>
        <div style={{ fontWeight: 800, fontSize: 17, color: "var(--navy)", marginBottom: 4 }}>📍 Enable Background Tracking</div>
        <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 8, lineHeight: 1.5 }}>To track attendance even when the app is closed or the screen is locked, please allow these. Tap each button and choose <b>Allow</b>.</div>

        <Row n="1" k="notif" title="Notifications" desc="So the tracking status stays visible." btn="Allow Notifications" onClick={askNotif} />
        <Row n="2" k="loc" title="Location — Allow all the time" desc="Choose 'Allow all the time' (not 'Only while using')." btn="Allow Location" onClick={askLoc} />
        <Row n="3" k="battery" title="Run in background (Battery)" desc="Allow the app to run without battery limits — this stops it from sleeping." btn="Allow Background" onClick={askBattery} />
        <Row n="4" k="overlay" title="Display over other apps"
          desc="REQUIRED: without this the warning banner cannot appear outside the app. Turn the switch ON in the screen that opens."
          btn="Allow Overlay" onClick={askOverlay} />
        <Row n="5" k="oem" title="No restrictions / Autostart" desc="On Vivo, Redmi, Oppo, Realme, Samsung: open settings → Battery → set 'No restrictions', and turn Autostart ON." btn="Open App Settings" onClick={openAppSettings} />

        <button onClick={onClose} style={{ width: "100%", marginTop: 16, padding: "12px", borderRadius: 11, border: "none", background: "var(--navy)", color: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>Done — Start Tracking</button>
        {!isNative && <div style={{ fontSize: 11, color: "var(--muted)", textAlign: "center", marginTop: 8 }}>(These apply on the installed app, not the browser.)</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------ ATTENDANCE + GPS TRACKING ------------------------------------------------ */
function FieldAttendance({ attendanceOn, setAttendanceOn, tracking, setTracking, gpsAlarm, todaySession, sessionId }) {
  const [showGpsSetup, setShowGpsSetup] = useState(false);
  /* first time attendance is ever turned on, show the background-setup guide once */
  useEffect(() => {
    if (attendanceOn && !localStorage.getItem("eb_gps_setup_done")) {
      setShowGpsSetup(true);
      localStorage.setItem("eb_gps_setup_done", "1");
    }
  }, [attendanceOn]);
  const [battery, setBattery] = useState(null);
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const onOn = () => setOnline(true), onOff = () => setOnline(false);
    window.addEventListener("online", onOn);
    window.addEventListener("offline", onOff);
    let batt;
    if (navigator.getBattery) {
      navigator.getBattery().then((b) => {
        batt = b;
        const upd = () => setBattery(Math.round(b.level * 100));
        upd(); b.addEventListener("levelchange", upd);
      }).catch(() => {});
    }
    return () => { window.removeEventListener("online", onOn); window.removeEventListener("offline", onOff); };
  }, []);

  const [tab, setTab] = useState("Details");
  const mapRef = useRef(null);
  const mapObj = useRef(null);
  const lineRef = useRef(null);
  const markerRef = useRef(null);
  /* true once the route has been put on the roads — from then on the line is not
     rebuilt from raw positions, which would straighten it out again */
  const snappedRef = useRef(false);
  const [custPins, setCustPins] = useState([]);
  /* load customers added by me today (with coordinates) → purple pins on the map */
  useEffect(() => {
    if (tab !== "Map") return;
    const today = new Date().toISOString().slice(0, 10);
    api.customers("", true).then((d) => {
      const pins = (d.customers || []).filter((c) => {
        const dt = String(c.created_at || c.createdAt || c.date || "").slice(0, 10);
        return c.lat && c.lng && dt === today;
      }).map((c) => ({ lat: +c.lat, lng: +c.lng, name: c.name, time: (c.created_at || "").slice(11, 16) }));
      setCustPins(pins);
    }).catch(() => setCustPins([]));
  }, [tab]);
  const [, tick] = useState(0);
  const [names, setNames] = useState({});

  /* live duration ticker — only while actively running (freezes on stop) */
  useEffect(() => {
    if (!attendanceOn) return;
    const id = setInterval(() => tick((v) => v + 1), 1000);
    return () => clearInterval(id);
  }, [attendanceOn]);

  /* duration: live only while ON; once stopped, freeze at stoppedAt - startedAt */
  const durationMs = tracking.startedAt
    ? (attendanceOn ? Date.now() - tracking.startedAt : (tracking.stoppedAt || tracking.startedAt) - tracking.startedAt)
    : 0;

  /* map: create when Map tab opens, destroy when leaving (fixes reopen bug) */
  useEffect(() => {
    if (tab !== "Map" || !mapRef.current) return;
    const start = tracking.points[0] || { lat: 19.076, lng: 72.8777 };
    /* Drawing the day on a canvas instead of as page elements.

       Every tracking point used to become its own pin — a div holding an SVG —
       and a day of tracking is several hundred of them. Dragging the map meant
       the phone moving all of those at once, which is why it crawled and
       sometimes stopped responding. The route and the travel points are painted
       on a single canvas now, so panning costs the same whether the day holds
       ten points or a thousand; only the few pins that have to be tapped
       (start, end, customers) stay as real markers. */
    mapObj.current = L.map(mapRef.current, {
      attributionControl: true,
      preferCanvas: true,
      markerZoomAnimation: false,
      zoomSnap: 0.5,
      wheelPxPerZoomLevel: 120,
    }).setView([start.lat, start.lng], 15);
    mapObj.current.attributionControl.setPrefix("Gonti");
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "© GK",
      maxZoom: 19,
      /* keep tiles that scroll off screen instead of fetching them again, and
         don't redraw the whole grid mid-drag */
      keepBuffer: 4,
      updateWhenIdle: true,
      updateWhenZooming: false,
    }).addTo(mapObj.current);

    /* live blue dot = device current location (Google Maps style) */
    let blueDot = null, accCircle = null, geoWatch = null;
    const blueIcon = L.divIcon({ className: "", html: '<div class="gmaps-bluedot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] });
    if (navigator.geolocation) {
      geoWatch = navigator.geolocation.watchPosition(
        (pos) => {
          const ll = [pos.coords.latitude, pos.coords.longitude];
          if (!blueDot) {
            blueDot = L.marker(ll, { icon: blueIcon, zIndexOffset: 1000 }).addTo(mapObj.current);
            accCircle = L.circle(ll, { radius: pos.coords.accuracy || 30, color: "#4285F4", weight: 1, fillColor: "#4285F4", fillOpacity: 0.12 }).addTo(mapObj.current);
            if (tracking.points.length === 0) mapObj.current.setView(ll, 16);
          } else {
            blueDot.setLatLng(ll);
            accCircle.setLatLng(ll).setRadius(pos.coords.accuracy || 30);
          }
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 5000 }
      );
    }
    const svgPin = (color) => `<div class="pin"><svg width="30" height="38" viewBox="0 0 24 32"><path d="M12 0C5.4 0 0 5.4 0 12c0 8.4 12 20 12 20s12-11.6 12-20C24 5.4 18.6 0 12 0z" fill="${color}"/><circle cx="12" cy="12" r="5" fill="#fff"/></svg></div>`;
    const pts = tracking.points.filter((p) => p.accuracy == null || p.accuracy <= 60);
    /* draw straight hops first so the day is there at once, then settle the line
       onto the roads stretch by stretch. A whole day is far more positions than
       the router accepts in one request, which is why the line used to stay
       straight — lib/roadline.js sends it in pieces. */
    if (pts.length > 1) {
      lineRef.current = L.polyline(pts.map((p) => [p.lat, p.lng]), { color: "#8854d0", weight: 5, opacity: 0.9 }).addTo(mapObj.current);
      snappedRef.current = false;
      snapToRoads(pts.map((p) => [p.lat, p.lng]), (line) => {
        if (!mapObj.current || !lineRef.current) throw new Error("map closed");
        lineRef.current.setLatLngs(line);
        snappedRef.current = true;
      });
    }
    /* The travel points along the way.

       One pin per half minute is more than anyone can read, and a few hundred
       pins — each a page element holding an SVG — was most of what made the map
       crawl. They are thinned to roughly one every five minutes and painted on
       the canvas instead. Tapping one still names the time it was taken. */
    const FIVE_MIN = 5 * 60 * 1000;
    const tOf = (p) => { const v = new Date(p.t || p.time).getTime(); return Number.isFinite(v) ? v : 0; };
    let lastShown = 0;
    pts.forEach((p, i) => {
      if (i === 0 || i === pts.length - 1) return;
      const t = tOf(p);
      if (lastShown && t - lastShown < FIVE_MIN) return;
      lastShown = t;
      L.circleMarker([p.lat, p.lng], { radius: 5, color: "#fff", weight: 2, fillColor: "#7b2d8b", fillOpacity: 1 })
        .bindPopup(`Travel Point · ${new Date(p.t || p.time).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`)
        .addTo(mapObj.current);
    });
    /* purple (vankaya) pins ONLY where a customer was added during this session */
    (custPins || []).forEach((c) => {
      L.marker([c.lat, c.lng], { icon: L.divIcon({ className: "", html: svgPin("#7b2d8b"), iconSize: [32, 40], iconAnchor: [16, 40] }) })
        .bindPopup(`<b>${c.name || "Customer"}</b>${c.time ? "<br>" + c.time : ""}`)
        .addTo(mapObj.current);
    });
    /* green START pin */
    if (pts.length) {
      L.marker([pts[0].lat, pts[0].lng], { icon: L.divIcon({ className: "", html: svgPin("#20bf6b"), iconSize: [34, 42], iconAnchor: [17, 42] }) })
        .bindPopup(`Start<br>${new Date(pts[0].t || pts[0].time).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`)
        .addTo(mapObj.current);
    }
    if (pts.length) {
      const last = pts[pts.length - 1];
      if (attendanceOn) {
        const liveIcon = L.divIcon({ className: "", html: '<div class="gmaps-bluedot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] });
        markerRef.current = L.marker([last.lat, last.lng], { icon: liveIcon, zIndexOffset: 999 }).bindPopup("Live location").addTo(mapObj.current);
      } else {
        /* red END pin */
        markerRef.current = L.marker([last.lat, last.lng], { icon: L.divIcon({ className: "", html: svgPin("#eb3b5a"), iconSize: [34, 42], iconAnchor: [17, 42] }) })
          .bindPopup(`End<br>${new Date(last.t || last.time).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`)
          .addTo(mapObj.current);
      }
      if (pts.length > 1) mapObj.current.fitBounds(pts.map((p) => [p.lat, p.lng]), { padding: [40, 40], maxZoom: 17 });
      else mapObj.current.setView([last.lat, last.lng], 16);
    }
    setTimeout(() => mapObj.current?.invalidateSize(), 80);
    return () => {
      if (geoWatch != null && navigator.geolocation) navigator.geolocation.clearWatch(geoWatch);
      mapObj.current?.remove();
      mapObj.current = null; lineRef.current = null; markerRef.current = null;
    };
  }, [tab, custPins]);

  /* A new position arrives: move the dot to it and extend the line.

     This used to be two separate pieces of work that undid each other. One slid
     the dot across in thirty steps on a timer, the other rebuilt the whole line
     from every position recorded so far and re-centred the map — on every
     position, so the longer the day got the more there was to redo, and the road
     line was flattened back to straight hops each time. Now the dot slides using
     the screen's own refresh rhythm, so it keeps up with whatever the phone can
     manage instead of forcing thirty frames a second, the line only has the new
     position added to its end, and the map re-centres only when the dot would
     otherwise walk off the edge. */
  useEffect(() => {
    if (tab !== "Map" || !mapObj.current) return;
    const good = tracking.points.filter((p) => p.accuracy == null || p.accuracy <= 35);
    const last = good[good.length - 1];
    if (!last) return;
    const to = L.latLng(last.lat, last.lng);

    if (!markerRef.current) {
      markerRef.current = L.circleMarker(to, { radius: 8, color: "#fff", weight: 3, fillColor: "#4b5cf0", fillOpacity: 1 }).addTo(mapObj.current);
    }
    /* the road-snapped line is left alone — adding a raw position to its end is
       fine, but rebuilding it from raw positions would straighten it out */
    if (lineRef.current && !snappedRef.current) { try { lineRef.current.addLatLng(to); } catch {} }

    const from = markerRef.current.getLatLng();
    const keepInView = () => {
      if (!mapObj.current) return;
      if (!mapObj.current.getBounds().pad(-0.25).contains(to)) mapObj.current.panTo(to, { animate: true, duration: 0.6 });
    };
    if (!attendanceOn || from.equals(to) || from.distanceTo(to) > 2000) {
      markerRef.current.setLatLng(to);
      keepInView();
      return;
    }

    let raf = 0;
    const started = performance.now();
    const MS = 600;
    const step = (now) => {
      if (!markerRef.current) return;
      const k = Math.min(1, (now - started) / MS);
      markerRef.current.setLatLng([from.lat + (to.lat - from.lat) * k, from.lng + (to.lng - from.lng) * k]);
      if (k < 1) raf = requestAnimationFrame(step);
      else keepInView();
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line
  }, [tracking.points.length, tab, attendanceOn]);

  /* timeline: fetch location names for spaced-out points (every ~5th point) */
  useEffect(() => {
    if (tab !== "Timeline") return;
    let stop = false;
    const pts = timelinePoints.filter((x) => !x.appClosed).slice(0, 30);
    (async () => {
      await ebResolvePlaces(pts, (found) => { if (!stop) setNames((n) => ({ ...n, ...found })); }, 60);
    })();
    return () => { stop = true; };
  }, [tab, tracking.points.length]);

  const km = tracking.km;
  /* The day's distance, after the day has been closed.

     tracking.km is the live figure, built up by the phone while it is
     recording. Once attendance is stopped the phone stops adding to it, and
     the server works the day's real total out from every point it received —
     which is the figure the admin panel and the reports use. Reading the live
     one after the stop showed whatever the counter happened to be holding,
     which on a phone left open overnight was the day before's, and the only
     way to see today's was to pick today's date by hand.

     While recording, the live figure is the right one: it is ahead of the
     server by whatever has not been uploaded yet. */
  const sessionKm = Number(todaySession && todaySession.distance_km) || 0;
  const dayKm = attendanceOn ? km : (sessionKm > 0 ? sessionKm : km);
  const dayPoints = (!attendanceOn && Number(todaySession && todaySession.points_count) > 0)
    ? Number(todaySession.points_count)
    : tracking.points.length;

  /* timeline: EVERY recorded point is shown (login address, battery, online) +
     "App Closed" gaps in between. Points already come at ~90s interval. */
  const [serverPts, setServerPts] = useState(null);
  /* Timeline/Map: load the SAME points admin sees (server) so app == admin.
     Poll only while tracking; after stop, load once and keep (no re-flicker). */
  useEffect(() => {
    if ((tab !== "Timeline" && tab !== "Map") || !sessionId) return;
    /* same points as the distance, so the app map and the admin map agree */
    /* Every position as recorded, not the filtered set.

       cleanTrack exists to work out distance: it throws away a fix that is too
       vague or that implies an impossible speed, so the kilometres are not
       inflated by a bad reading. Feeding the timeline from that set meant the
       phone listed only the positions that survived filtering, while the admin
       panel lists them all — so the admin could see a day the person could not
       see on their own phone. The timeline is a record of what was recorded,
       so it gets everything; the distance and the route line keep using the
       filtered set. */
    const load = () => api.attPointsList(sessionId).then((d) => { if (d && d.points) setServerPts(d.points); }).catch(() => {});
    load();
    /* also reload the moment the app comes back to the front */
    const onBack = () => load();
    window.addEventListener("eb-app-resumed", onBack);
    if (!attendanceOn) return () => window.removeEventListener("eb-app-resumed", onBack);
    const t = setInterval(load, 30000);
    return () => { clearInterval(t); window.removeEventListener("eb-app-resumed", onBack); };
  }, [tab, sessionId, attendanceOn]);

  const timelinePoints = useMemo(() => {
    /* ALWAYS use server points so the app timeline is identical to admin.
       (Local points are only a fallback for the very first seconds before the first load.) */
    const src = serverPts !== null ? serverPts : tracking.points;
    const pts = (src || []).map((p) => ({ ...p, time: p.time || p.t || (p.recorded_at ? Date.parse(String(p.recorded_at).replace(" ", "T")) : Date.now()) }));
    const out = [];
    let cum = 0, last = null;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      /* same filtering the admin uses, so both screens show one figure */
      cum = trackDistanceKm(pts.slice(0, i + 1));
      out.push({ ...p, cumKm: cum, isStart: i === 0, isEnd: i === pts.length - 1 });
      last = p;
    }
    /* Points are recorded every ~30 s so the distance is accurate, but showing
       every one of them is unreadable — keep one stop every five minutes (the
       first and last always stay). The running kilometres above already counted
       all of them. */
    const thinned = [];
    let lastShown = 0;
    out.forEach((p, i) => {
      const t = p.time || 0;
      if (i === 0 || i === out.length - 1 || p.appClosed || !lastShown || t - lastShown >= 5 * 60 * 1000) {
        thinned.push(p);
        lastShown = t;
      }
    });
    return thinned.reverse(); // newest first
  }, [serverPts, tracking.points]);

  const duration = durationMs;

  const [weekOffset, setWeekOffset] = useState(0);   // 0 = current week, +1 = older week
  const week = useMemo(() => {
    const days = [];
    const now = new Date();
    const base = weekOffset * 7;
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i - base);
      days.push({ d: d.getDate(), w: d.toLocaleDateString("en-IN", { weekday: "short" }).slice(0, 2), today: (i + base) === 0, iso: d.toLocaleDateString("en-CA") });
    }
    return days;
  }, [weekOffset]);
  const [histDate, setHistDate] = useState(null);   // clicked past date
  const [histSess, setHistSess] = useState(null);
  const [histLoading, setHistLoading] = useState(false);

  const openHistory = (iso, today) => {
    if (today) { setHistDate(null); setHistSess(null); return; }   // today -> live view
    setHistDate(iso); setHistLoading(true); setHistSess(null);
    api.attList(iso, iso).then(async (d) => {
      const mine = (d.sessions || []).find((s) => s.name === CU().name || s.user_id === CU().id);
      /* some days were closed automatically by the system and never had their
         distance worked out, so it read 0. Rebuild it from the day's points. */
      if (mine && !(Number(mine.distance_km) > 0) && mine.id) {
        try { const pl = await api.attPointsList(mine.id); const km = pl && pl.points ? trackDistanceKm(cleanTrack(pl.points)) : 0; if (km > 0) mine.distance_km = km; } catch {}
      }
      setHistSess(mine || false);
    }).catch(() => setHistSess(false)).finally(() => setHistLoading(false));
  };

  return (
    <>
      <ScreenHead title="Attendance" />
      <div style={{ display: "flex", gap: 8, padding: "10px 18px 0", fontSize: 11.5, fontWeight: 700 }}>
        <span style={{ background: online ? "#e8f7ee" : "#fdecec", color: online ? "#1f9d55" : "#c03636", padding: "4px 10px", borderRadius: 20 }}>
          {online ? "● Online" : "○ Offline"}
        </span>
        {battery != null && (
          <span style={{ background: battery <= 20 ? "#fdecec" : "#eef1ff", color: battery <= 20 ? "#c03636" : "#3949ab", padding: "4px 10px", borderRadius: 20 }}>
            🔋 {battery}%
          </span>
        )}
        {attendanceOn && (
          <span style={{ background: "#eef1ff", color: "#3949ab", padding: "4px 10px", borderRadius: 20 }}>
            ● Tracking live
          </span>
        )}
      </div>

      {gpsAlarm && (
        <div className="gps-alarm">
          <AlertCircle size={18} /> GPS is OFF — please turn on location to continue tracking!
        </div>
      )}

      <div style={{ display: "flex", gap: 6, padding: "12px 18px 0", alignItems: "center" }}>
        <button onClick={() => setWeekOffset((w) => w + 1)} title="Previous week"
          style={{ flexShrink: 0, width: 30, height: 44, borderRadius: 10, border: "none", background: "#eef1ff", color: "var(--navy)", fontWeight: 800, fontSize: 16, cursor: "pointer" }}>‹</button>
        {week.map((x, i) => (
          <div key={i} onClick={() => openHistory(x.iso, x.today)} style={{
            flex: 1, textAlign: "center", padding: "8px 0", borderRadius: 12, cursor: "pointer",
            background: (histDate === x.iso) ? "var(--navy)" : x.today ? "var(--accent)" : "#fff",
            color: (histDate === x.iso || x.today) ? "#fff" : "var(--ink)",
            boxShadow: "var(--shadow)", fontWeight: 700, fontSize: 12.5,
          }}>
            <div style={{ opacity: 0.75, fontSize: 10.5 }}>{x.w}</div>
            {x.d}
          </div>
        ))}
        <button onClick={() => setWeekOffset((w) => Math.max(0, w - 1))} disabled={weekOffset === 0} title="Next week"
          style={{ flexShrink: 0, width: 30, height: 44, borderRadius: 10, border: "none", background: weekOffset === 0 ? "#f1f3f8" : "#eef1ff", color: weekOffset === 0 ? "#c5cbd8" : "var(--navy)", fontWeight: 800, fontSize: 16, cursor: weekOffset === 0 ? "default" : "pointer" }}>›</button>
      </div>

      {histDate && (
        <div style={{ padding: "12px 18px 0" }}>
          <div style={{ background: "#fff", borderRadius: 14, padding: 16, boxShadow: "var(--shadow)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <b style={{ fontSize: 14 }}>{new Date(histDate).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" })}</b>
              <span onClick={() => { setHistDate(null); setHistSess(null); }} style={{ cursor: "pointer", color: "var(--accent)", fontWeight: 700, fontSize: 12.5 }}>← Today</span>
            </div>
            {histLoading ? <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
              : histSess === false ? <div style={{ color: "var(--muted)", fontSize: 13, padding: 10, textAlign: "center" }}>No attendance record for this day.</div>
                : histSess ? (
                  <div style={{ display: "grid", gap: 7, fontSize: 13 }}>
                    {[
                      ["Type", `${histSess.visit_type || "Local"}${histSess.transport ? " · " + histSess.transport : ""}`],
                      ["Area", histSess.visit_name || "—"],
                      ["Login", rawTimeApp(histSess.start_time)],
                      ["Logout", rawTimeApp(histSess.end_time) || "—"],
                      ["Distance", fmtKm(Number(histSess.distance_km) || 0)],
                      ["Status", histSess.marked_absent ? "Marked Absent" : histSess.status === "DONE" ? "Completed" : "In Progress"],
                    ].map(([k, v]) => (
                      <div key={k} style={{ display: "flex", justifyContent: "space-between" }}>
                        <span style={{ color: "var(--muted)", fontWeight: 700 }}>{k}</span>
                        <span style={{ fontWeight: 700, textAlign: "right", maxWidth: "60%" }}>{v}</span>
                      </div>
                    ))}
                    {histSess.start_selfie && <img src={histSess.start_selfie} alt="Login" style={{ width: "100%", borderRadius: 10, marginTop: 6 }} />}
                  </div>
                ) : null}
          </div>
        </div>
      )}

      <div style={{ padding: "14px 18px 0" }}>
        {/* STATUS ONLY — not a button. Start/Stop is done from the Home slider. */}
        <div
          style={{
            width: "100%", borderRadius: 14, padding: "13px 16px",
            background: attendanceOn ? "var(--accent)" : "#eef1f7",
            color: attendanceOn ? "#fff" : "var(--muted)",
            fontWeight: 800, fontSize: 13.5, textAlign: "center",
            display: "flex", alignItems: "center", justifyContent: "center", gap: 9,
            fontFamily: "Bricolage Grotesque", userSelect: "none", cursor: "default",
          }}
        >
          <span style={{
            width: 9, height: 9, borderRadius: 5, flexShrink: 0,
            background: attendanceOn ? "#7ef2a5" : "#b9c1cf",
            boxShadow: attendanceOn ? "0 0 0 4px rgba(126,242,165,.25)" : "none",
          }} />
          {attendanceOn ? "Attendance ON · GPS Tracking Live" : "Attendance OFF · GPS Tracking Stopped"}
        </div>
        {/* one-time background setup helper — always reachable */}
        <button onClick={() => setShowGpsSetup(true)} style={{ width: "100%", marginTop: 8, background: "#eef1ff", color: "var(--navy)", border: "none", borderRadius: 10, padding: "9px 12px", fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}>
          ⚙️ Fix background tracking (if points stop)
        </button>
        {showGpsSetup && <GpsSetupModal onClose={() => setShowGpsSetup(false)} />}
        {tracking.error && !gpsAlarm && (
          <div style={{ marginTop: 10, background: "#fdecec", color: "#c03636", borderRadius: 10, padding: "10px 12px", fontSize: 12.5, fontWeight: 600, display: "flex", gap: 8, alignItems: "flex-start" }}>
            <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            {tracking.error} — please allow location permission.
          </div>
        )}
      </div>

      <div className="f-seg" style={{ margin: "0 18px 12px" }}>
        {["Details", "Plan", "Timeline", "Map"].map((t) => (
          <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>

      {tab === "Details" && (
        <div className="f-list-pad">
          {[
            ["Status", attendanceOn ? "Present · Tracking live" : (tracking.points.length || todaySession?.end_time) ? "Stopped" : "Not started"],
            ["Start time", tracking.startedAt ? new Date(tracking.startedAt).toLocaleTimeString("en-IN") : (todaySession?.start_time ? rawTimeApp(todaySession.start_time) : "--")],
            ["Stop time", tracking.stoppedAt ? new Date(tracking.stoppedAt).toLocaleTimeString("en-IN") : (todaySession?.end_time ? rawTimeApp(todaySession.end_time) : attendanceOn ? "Running…" : "--")],
            ["Distance travelled", fmtKm(dayKm)],
            ["Location points", String(dayPoints)],
          ].map(([k, v]) => (
            <div key={k} style={{ display: "flex", justifyContent: "space-between", background: "#fff", borderRadius: 12, padding: "12px 14px", marginBottom: 8, boxShadow: "var(--shadow)", fontSize: 13 }}>
              <span style={{ color: "var(--muted)", fontWeight: 700 }}>{k}</span>
              <span style={{ fontWeight: 700, textAlign: "right" }}>{v}</span>
            </div>
          ))}
        </div>
      )}

      {tab === "Plan" && (
        <div className="f-list-pad">
          {attendanceOn
            ? <PlanEditor session={todaySession} sessionId={sessionId} />
            : <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 13, padding: 30 }}>Start attendance to set your plan / areas.</div>}
        </div>
      )}

      {tab === "Timeline" && (
        <div className="f-list-pad">
          {timelinePoints.length === 0 && (
            <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 13, padding: 30 }}>
              {attendanceOn ? "Getting your first location… please wait a few seconds." : "No location data yet. Start attendance to begin tracking."}
            </div>
          )}
          {timelinePoints.slice(0, 100).map((p, i) => {
            const key = p.lat.toFixed(4) + "," + p.lng.toFixed(4);
            if (p.appClosed) {
              const mins = Math.round((p.closedTo - p.closedFrom) / 60000);
              return (
                <div key={i} style={{ display: "flex", gap: 10, alignItems: "center", background: "#fff5f5", borderRadius: 12, padding: "11px 12px", marginBottom: 8, fontSize: 12.5, borderLeft: "4px solid #c03636" }}>
                  <Smartphone size={16} color="#c03636" />
                  <div style={{ flex: 1 }}>
                    <b style={{ color: "#c03636" }}>App Closed</b>
                    <div style={{ color: "var(--muted)", marginTop: 2 }}>
                      {new Date(p.closedFrom).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} → {new Date(p.closedTo).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} · {mins} min not tracked
                    </div>
                  </div>
                </div>
              );
            }
            return (
              <div key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start", background: "#fff", borderRadius: 12, padding: "11px 12px", marginBottom: 8, boxShadow: "var(--shadow)", fontSize: 12.5, borderLeft: p.stop ? "4px solid #eb3b5a" : "4px solid var(--accent)" }}>
                <MapPin size={16} color={p.stop ? "#eb3b5a" : "var(--accent)"} style={{ marginTop: 2 }} />
                <div style={{ flex: 1 }}>
                  <b style={{ fontSize: 13 }}>{p.address || names[key] || ebCachedPlace(p.lat, p.lng) || "Finding location…"}</b>
                  {p.isStart && <span style={{ background: "#e8f7ee", color: "#1f7a44", fontSize: 10, fontWeight: 800, padding: "1px 6px", borderRadius: 6, marginLeft: 6 }}>START</span>}
                  {p.isEnd && !p.isStart && <span style={{ background: attendanceOn ? "#e8f0ff" : "#fdecec", color: attendanceOn ? "#2f6fed" : "#c03636", fontSize: 10, fontWeight: 800, padding: "1px 6px", borderRadius: 6, marginLeft: 6 }}>{attendanceOn ? "LIVE" : "END"}</span>}
                  {p.stop && <span style={{ background: "#fdecec", color: "#c03636", fontSize: 10, fontWeight: 800, padding: "1px 6px", borderRadius: 6, marginLeft: 6 }}>STOP</span>}
                  <div style={{ color: "var(--muted)", marginTop: 2 }}>
                    {fmtKm(p.cumKm || 0)} from start · ±{Math.round(p.accuracy || 0)} m
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 3, fontSize: 11 }}>
                    {p.battery != null && <span style={{ color: p.battery <= 20 ? "#c03636" : "#3949ab" }}>🔋 {p.battery}%</span>}
                    <span style={{ color: p.online === false ? "#c03636" : "#1f9d55" }}>{p.online === false ? "○ Offline" : "● Online"}</span>
                  </div>
                </div>
                <span style={{ color: "var(--muted)", fontWeight: 700, whiteSpace: "nowrap" }}>{new Date(p.time).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>
              </div>
            );
          })}
        </div>
      )}

      {tab === "Map" && (
        <>
          <div className="map-box" ref={mapRef} />
          <p style={{ fontSize: 11.5, color: "var(--muted)", padding: "10px 20px" }}>
            Blue line shows your travelled route.
          </p>
        </>
      )}

      {tab === "Summary" && (
        <div className="f-list-pad">
          <div className="f-metric" style={{ marginBottom: 10 }}>
            <h5><Navigation size={15} /> Total distance</h5>
            <div className="big">{fmtKm(km)}</div>
            <small>Total distance travelled</small>
          </div>
          <div className="f-metric" style={{ marginBottom: 10 }}>
            <h5><Clock size={15} /> Duration</h5>
            <div className="big">{fmtDuration(duration)}</div>
            <small>{tracking.startedAt ? new Date(tracking.startedAt).toLocaleTimeString("en-IN") : "--"} → {tracking.stoppedAt ? new Date(tracking.stoppedAt).toLocaleTimeString("en-IN") : attendanceOn ? "live" : "--"}</small>
          </div>
          <div className="f-metric">
            <h5><Smartphone size={15} /> Avg speed</h5>
            <div className="big">{duration > 0 && km > 0 ? `${(km / (duration / 3600000)).toFixed(1)} km/h` : "--"}</div>
            <small>distance ÷ time</small>
          </div>
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------ EXPENSE ------------------------------------------------ */
/* #1 — a plain search box used on every list screen. It checks the row's text
   values (a few levels deep) so a search matches a name, number, city, status,
   remark, anything on the card. */
export function rowHit(obj, q) {
  if (!q) return true;
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const walk = (v, d) => {
    if (v == null || d > 3) return false;
    if (typeof v === "string" || typeof v === "number") return String(v).toLowerCase().includes(s);
    if (Array.isArray(v)) return v.some((x) => walk(x, d + 1));
    if (typeof v === "object") return Object.values(v).some((x) => walk(x, d + 1));
    return false;
  };
  return walk(obj, 0);
}
export function FSearch({ value, onChange, placeholder }) {
  return (
    <div style={{ position: "relative", marginBottom: 12 }}>
      <span style={{ position: "absolute", left: 11, top: 9, opacity: 0.5, fontSize: 14 }}>🔍</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder || "Search…"}
        style={{ width: "100%", padding: "9px 32px 9px 32px", borderRadius: 10, border: "1px solid var(--line)", fontSize: 13, background: "#fff", outline: "none" }} />
      {value && <span onClick={() => onChange("")} style={{ position: "absolute", right: 10, top: 7, cursor: "pointer", color: "var(--muted)", fontSize: 16 }}>×</span>}
    </div>
  );
}

function FieldExpense({ list, add, reload }) {
  const [tab, setTab] = useState("Draft");
  const [q, setQ] = useState("");
  const tabs = ["Draft", "Format", "Submitted", "Approved", "Rejected"];
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);

  const mine = list.filter((e) => (e.createdById === CU().id) || (e.createdBy === CU().name));
  const drafts = mine.filter((e) => e.status === "Draft");
  const rows = mine.filter((e) => {
    if (tab === "Draft") return e.status === "Draft";
    if (tab === "Format") return e.status === "Format";
    if (tab === "Submitted") return e.status === "Submitted";
    if (tab === "Approved") return ["Approved", "Coordination", "Uploader"].includes(e.status);
    if (tab === "Rejected") return e.status === "Rejected" || e.status === "Reject";
    return false;
  }).filter((e) => rowHit(e, q));
  /* ten at a time — see usePhonePager */
  const pager = usePhonePager(rows, 10, tab + q);

  const delDraft = async (e) => {
    if (!window.confirm("Delete this draft?")) return;
    try { await api.remove("expense", e._id); reload && reload(); } catch (er) { alert(er.message); }
  };

  /* Prepare Format: combine all drafts into ONE format document; drafts move into it */
  const prepareFormat = async () => {
    if (drafts.length === 0) { alert("No drafts to prepare."); return; }
    if (!window.confirm(`Prepare a format document from ${drafts.length} draft(s)? They will be combined into one statement.`)) return;
    setBusy(true);
    try {
      const items = drafts.map((d) => ({ date: d.date, km: d.km || "", station: d.station || "", category: d.category, type: d.type, amount: Number(d.amount) || 0, desc: d.desc || "", description: d.description || "", photo: d.photo || "" }));
      const total = items.reduce((s, x) => s + x.amount, 0);
      const u = CU();
      const fmt = {
        createdAt: new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }),
        user: u.name, createdBy: u.name, createdById: u.id,
        empCode: u.code || "", designation: u.designation || "", grade: u.grade || "", depo: u.depo || "", location: u.city || u.state || "",
        status: "Format", isFormat: true, items, amount: total,
        periodFrom: items.reduce((a, b) => (a && a < b.date ? a : b.date), items[0]?.date), periodTo: items.reduce((a, b) => (a && a > b.date ? a : b.date), items[0]?.date),
      };
      await api.create("expense", fmt);
      /* remove the individual drafts (now part of the format) */
      for (const d of drafts) { try { await api.remove("expense", d._id); } catch {} }
      reload && reload();
      setTab("Format");
      alert("Format prepared. Open it to review, download or submit.");
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  return (
    <>
      <ScreenHead title="Expenses" right={<button className="f-submit" style={{ padding: "8px 14px", fontSize: 12.5 }} onClick={() => { EXP_EDIT.data = null; nav("/app/expense/new"); }}>+ Add</button>} />

      {/* 5 tabs don't fit on a phone — let them scroll sideways instead of squashing */}
      <div className="f-seg" style={{ margin: "12px 18px", overflowX: "auto", flexWrap: "nowrap", WebkitOverflowScrolling: "touch" }}>
        {tabs.map((t) => (
          <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}
            style={{ flex: "0 0 auto", whiteSpace: "nowrap", padding: "7px 13px", fontSize: 12.5 }}>{t}</button>
        ))}
      </div>

      {tab === "Draft" && drafts.length > 0 && (
        <div style={{ margin: "0 18px 12px" }}>
          <button className="f-submit" style={{ width: "100%", background: "#0f7a44" }} disabled={busy} onClick={prepareFormat}>
            {busy ? "Preparing…" : `📄 Prepare Format (${drafts.length} draft${drafts.length > 1 ? "s" : ""})`}
          </button>
        </div>
      )}

      <div className="f-list-pad">
        <FSearch value={q} onChange={setQ} placeholder="Search expenses…" />
        {rows.length === 0 && <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 13, padding: 26 }}>No {tab.toLowerCase()} expenses</div>}
        {pager.slice.map((e, i) => (
          <div key={i} style={{ background: "#fff", borderRadius: 12, padding: "12px 14px", marginBottom: 8, boxShadow: "var(--shadow)" }}>
            {e.isFormat ? (
              /* format document card */
              <div onClick={() => nav(`/app/expense/format/${e._id}`)} style={{ cursor: "pointer" }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 800, fontSize: 14 }}>
                  <span>Expense Statement</span>
                  <span>₹{(e.amount || 0).toLocaleString("en-IN")}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", color: "var(--muted)", fontSize: 12, marginTop: 4 }}>
                  <span>{(e.items || []).length} entries · {e.periodFrom} → {e.periodTo}</span>
                  <span style={{ fontWeight: 700, color: ["Approved", "Coordination", "Uploader"].includes(e.status) ? "#0f7a44" : e.status === "Rejected" ? "#c03636" : e.status === "Submitted" ? "#2563eb" : "#c07f00" }}>{["Coordination", "Uploader"].includes(e.status) ? "Approved" : e.status}</span>
                </div>
                {e.rejectRemark && <div style={{ background: "#fdecec", color: "#c03636", fontSize: 11.5, padding: "6px 8px", borderRadius: 8, marginTop: 6 }}>Rejected: {e.rejectRemark}</div>}
                <div style={{ fontSize: 11, color: "var(--accent)", marginTop: 6, fontWeight: 700 }}>Tap to open statement →</div>
              </div>
            ) : (
              /* single draft entry */
              <>
                <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 13.5 }}>
                  <span>{e.category}</span>
                  <span>₹{(e.amount || 0).toLocaleString("en-IN")}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", color: "var(--muted)", fontSize: 12, marginTop: 4 }}>
                  <span>{e.date}{e.km ? ` · ${e.km} km` : ""}{e.desc ? ` · ${e.desc}` : ""}</span>
                </div>
                {e.photo && <div style={{ fontSize: 11, color: "var(--accent)", marginTop: 4, fontWeight: 700, cursor: "pointer" }} onClick={() => openAppPhoto(e.photo)}>📎 View bill</div>}
                {tab === "Draft" && (
                  <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                    <button onClick={() => { EXP_EDIT.data = e; nav("/app/expense/new"); }} style={{ flex: 1, padding: "6px", borderRadius: 8, border: "none", background: "#eef1ff", color: "#3949ab", fontWeight: 700, fontSize: 11.5 }}>✎ Edit</button>
                    {/* Duplicate — for a day of many bills. Carries the shared
                        fields (Date, K.M., Expense Type, Origin→Destination) and
                        clears what changes per bill (Category, Amount,
                        Description, bill photo). Saves as a NEW draft (no _id). */}
                    <button onClick={() => {
                      EXP_EDIT.data = { date: e.date, km: e.km || "", station: e.station || "", category: "", amount: "", desc: e.desc || "", description: "" };
                      nav("/app/expense/new");
                    }} style={{ flex: 1, padding: "6px", borderRadius: 8, border: "none", background: "#eafaf0", color: "#1f7a44", fontWeight: 700, fontSize: 11.5 }}>⧉ Duplicate</button>
                    <button onClick={() => delDraft(e)} style={{ flex: 1, padding: "6px", borderRadius: 8, border: "none", background: "#fdecec", color: "#c03636", fontWeight: 700, fontSize: 11.5 }}>🗑 Delete</button>
                  </div>
                )}
              </>
            )}
          </div>
        ))}
        <PhonePager pager={pager} />
      </div>
    </>
  );
}

/* Expense categories (fixed list) */
const EXP_CATEGORIES = ["Flight", "Train", "Bus", "Local Transportation / Taxi", "Car Rental", "Fuel / Petrol / Diesel", "Hotel", "Relative Stay", "House Rent", "Food & Meals", "Parking", "Toll Charges", "Car Maintenance", "Bike Maintenance", "Stationery", "Xerox / Photocopy", "Courier", "Phone Recharge", "Business Promotion", "Damage & Customer Claim", "Miscellaneous"];
/* map a category to the statement column (expense type) */
const CAT_TYPE = {
  "Flight": "Tickets", "Train": "Tickets", "Bus": "Tickets",
  "Local Transportation / Taxi": "Local Conveyance", "Car Rental": "Local Conveyance", "Parking": "Local Conveyance", "Toll Charges": "Local Conveyance",
  "Fuel / Petrol / Diesel": "Local Conveyance", "Car Maintenance": "Local Conveyance",
  "Hotel": "Hotel", "Relative Stay": "Hotel",
  "Food & Meals": "Fooding",
  "Stationery": "Phone/Xerox/Stationary", "Xerox / Photocopy": "Phone/Xerox/Stationary", "Phone Recharge": "Phone/Xerox/Stationary",
  "Miscellaneous": "Miscellaneous",
  "Bike Maintenance": "Local Conveyance", "House Rent": "Hotel", "Courier": "Phone/Xerox/Stationary",
  "Business Promotion": "Miscellaneous", "Damage & Customer Claim": "Miscellaneous",
};
/* which Excel statement column a category falls under */
const CAT_COL = {
  "Flight": "tickets", "Train": "tickets", "Bus": "tickets",
  "Hotel": "hotel", "Relative Stay": "hotel",
  "Food & Meals": "fooding",
  "Local Transportation / Taxi": "local", "Car Rental": "local", "Fuel / Petrol / Diesel": "local", "Car Maintenance": "local", "Parking": "local", "Toll Charges": "local",
  "Stationery": "phone", "Xerox / Photocopy": "phone", "Phone Recharge": "phone",
  "Miscellaneous": "miscl",
  "Bike Maintenance": "local", "House Rent": "hotel", "Courier": "phone",
  "Business Promotion": "miscl", "Damage & Customer Claim": "miscl",
};

function FieldExpenseNew({ add }) {
  const nav = useNavigate();
  const ed = EXP_EDIT.data;
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState(ed || { date: today, km: "", station: "", category: "", amount: "", desc: "", description: "" });
  /* ONE bill per expense — either a camera photo or a picked attachment, never
     both. Once one is set the other option is hidden (so camera blocks attach
     and attach blocks camera, as asked). */
  const [doc, setDoc] = useState(ed?.photo || (Array.isArray(ed?.attachments) ? ed.attachments[0] : "") || "");
  /* areas of my state, with their A/B/C tier — used for Origin to Destination */
  const [areaRows, setAreaRows] = useState([]);
  /* pull the distance already recorded by attendance tracking for that day, so
     the person does not have to work out their own kilometres */
  const fillKmFor = async (dateStr) => {
    if (!dateStr) return;
    try {
      /* this person's sessions on the chosen day (any date, not just today) */
      const l = await api.attList(dateStr, dateStr).catch(() => ({ sessions: [] }));
      const me = CU().name;
      const sessions = (l.sessions || []).filter((x) => x.name === me);
      /* The stored distance is only filled in when a day is closed, and the
         older formula; measure from the points so it matches the timeline. */
      let km = 0;
      for (const ss of sessions) {
        try {
          const pp = await api.attPointsList(ss.id);
          const pts = pp.points || pp.route || [];
          km += pts.length > 1 ? trackDistanceKm(pts) : (Number(ss.distance_km) || 0);
        } catch { km += Number(ss.distance_km) || 0; }
      }
      if (km > 0) setF((x) => ({ ...x, km: km.toFixed(2) }));
    } catch {}
  };
  useEffect(() => {
    const st = CU().state || "";
    if (!st) return;
    api.areasByState(st).then((d) => setAreaRows(d.areaRows || (d.areas || []).map((n) => ({ name: n, tier: "A" })))).catch(() => {});
  }, []);
  const [busy, setBusy] = useState(false);
  const expType = CAT_TYPE[f.category] || "Miscellaneous";

  const upload = async (file) => {
    if (!file) return;
    setBusy(true);
    try { const u = await api.uploadPhoto(file, "expense"); setDoc(u.url); }
    catch (e) { alert("Upload failed: " + e.message); }
    setBusy(false);
  };

  const saveDraft = async () => {
    /* every important field must be filled before anything is saved — people
       were leaving Origin-to-Destination / amount blank and the statement went
       in half-filled */
    if (!f.date) { alert("Please select the Date."); return; }
    if (!String(f.station || "").trim()) { alert("Please select the Expense Type."); return; }
    if (!String(f.category || "").trim()) { alert("Please select the Category."); return; }
    if (!f.amount || Number(f.amount) <= 0) { alert("Please enter the Amount."); return; }
    if (!String(f.desc || "").trim()) { alert("Please select Origin to Destination."); return; }
    const rec = {
      ...(ed && ed._id ? { _id: ed._id } : {}),
      createdAt: new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }),
      user: CU().name, createdBy: CU().name, createdById: CU().id,
      date: f.date, km: f.km || "", station: f.station || "Outstation", category: f.category, type: expType,
      amount: Number(f.amount), status: "Draft", desc: f.desc || "",
      /* the extra Description line — it was never written to the draft, so it
         could not reach the statement, the admin view or the PDF */
      description: f.description || "",
      ...(doc ? { photo: doc, attachments: [doc] } : {}),
    };
    if (ed && ed._id) { try { await api.update("expense", ed._id, rec); } catch (e) { alert(e.message); return; } }
    else { add(rec); }
    EXP_EDIT.data = null;
    nav("/app/expense");
  };

  return (
    <>
      <ScreenHead title={ed ? "Edit Draft" : "Add Expense"} />
      <div className="f-form">
        <label>Date <b>*</b></label>
        <input type="date" value={f.date} onChange={(e) => { const d = e.target.value; setF((x) => ({ ...x, date: d })); fillKmFor(d); }} style={{ width: "100%", marginBottom: 12 }} />

        <label>K.M. (if travel)</label>
        <input inputMode="decimal" value={f.km} onChange={(e) => setF({ ...f, km: e.target.value.replace(/[^\d.]/g, "") })} placeholder="Kilometers" style={{ width: "100%", marginBottom: 12 }} />

        <label style={{ color: String(f.station || "").trim() ? undefined : "#c0392b" }}>Expense Type <b style={{ color: "#c0392b" }}>*</b></label>
        <select value={f.station} onChange={(e) => setF({ ...f, station: e.target.value })} style={{ width: "100%", marginBottom: 12 }}>
          <option value="">Select Expense Type</option>
          <option>Local</option><option>Exstation</option><option>Outstation</option>
        </select>

        <label style={{ color: String(f.category || "").trim() ? undefined : "#c0392b" }}>Category <b style={{ color: "#c0392b" }}>*</b></label>
        <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} style={{ width: "100%", marginBottom: 6 }}>
          <option value="">Select Category</option>
          {EXP_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
        {String(f.category || "").trim() && <div style={{ fontSize: 11.5, color: "var(--accent)", fontWeight: 700, marginBottom: 12 }}>Expense Type: {expType} <span style={{ color: "var(--muted)", fontWeight: 500 }}>(auto)</span></div>}

        <label>Amount (₹) <b>*</b></label>
        <input inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/\D/g, "") })} style={{ width: "100%", marginBottom: 12 }} />

        <label style={{ color: String(f.desc || "").trim() ? undefined : "#c0392b" }}>Origin to Destination <b style={{ color: "#c0392b" }}>*</b></label>
        {/* searchable list — a state can have hundreds of areas */}
        <SearchSelect
          value={f.desc}
          onChange={(v) => setF({ ...f, desc: v })}
          options={areaRows.map((a) => `${a.name} (${a.tier || "A"})`)}
          placeholder="Search area…"
        />
        <div style={{ height: 12 }} />

        <label>Description</label>
        <textarea rows={2} value={f.description || ""} onChange={(e) => setF({ ...f, description: e.target.value })}
          placeholder="Any extra detail" style={{ width: "100%", marginBottom: 12 }} />

        <label>Bill (one photo — camera or attachment)</label>
        {!doc ? (
          /* no bill yet → both options offered. Picking one and getting a photo
             hides the other, so only one source is ever used. */
          <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
            <label style={{ flex: 1, textAlign: "center", padding: "11px", borderRadius: 10, border: "1.5px solid var(--accent)", background: "#eef1ff", color: "var(--accent)", fontWeight: 800, fontSize: 13, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}>
              📷 Camera
              <input type="file" accept="image/*" capture="environment" hidden disabled={busy} onChange={(e) => { upload(e.target.files[0]); e.target.value = ""; }} />
            </label>
            <label style={{ flex: 1, textAlign: "center", padding: "11px", borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", color: "var(--navy)", fontWeight: 800, fontSize: 13, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}>
              📎 Attachment
              <input type="file" accept="image/*,application/pdf" hidden disabled={busy} onChange={(e) => { upload(e.target.files[0]); e.target.value = ""; }} />
            </label>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: "#1f9d55", marginBottom: 8, display: "flex", alignItems: "center", gap: 10, background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 9, padding: "9px 11px" }}>
            ✓ Bill added
            <span onClick={() => openAppPhoto(doc)} style={{ color: "var(--accent)", cursor: "pointer", fontWeight: 700 }}>View</span>
            <span onClick={() => setDoc("")} style={{ color: "#c0392b", cursor: "pointer", fontWeight: 700 }}>Remove</span>
          </div>
        )}
        {busy && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>Uploading…</div>}

        <button className="f-submit" style={{ width: "100%" }} disabled={!f.date || !f.amount || Number(f.amount) <= 0 || !String(f.desc || "").trim() || busy} onClick={saveDraft}>
          {ed ? "Update Draft" : "Save as Draft"}
        </button>
      </div>
    </>
  );
}

/* ------------------------------------------------ EXPENSE FORMAT (statement document) ------------------------------------------------ */
function ExpenseFormatView({ list, reload }) {
  const { id } = useParams();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [editItem, setEditItem] = useState(null);
  const fmt = list.find((e) => String(e._id) === String(id));

  if (!fmt) return (<><ScreenHead title="Expense Statement" /><div style={{ padding: 30, textAlign: "center", color: "var(--muted)" }}>Statement not found. <span onClick={() => nav("/app/expense")} style={{ color: "var(--accent)", cursor: "pointer" }}>Go back</span></div></>);

  const items = fmt.items || [];
  const total = items.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const editable = fmt.status === "Format" || fmt.status === "Rejected";

  const submit = async () => {
    if (!window.confirm("Submit this expense statement to admin for approval?")) return;
    setBusy(true);
    try {
      await api.update("expense", fmt._id, { ...fmt, status: "Submitted", submittedAt: new Date().toLocaleString("en-IN"), rejectRemark: "", rejectAttachment: "", partialRejected: false });
      try { await api.create("notification", { title: "Expense Submitted", message: `${CU().name} submitted an expense statement of ₹${total.toLocaleString("en-IN")}`, forRole: "Admin", link: "/admin/dashboards/expense", at: new Date().toISOString() }); } catch {}
      /* the submitter's own confirmation — goes only to them, opens the app expense screen */
      try { await api.create("notification", { title: "Expense Submitted", message: `Your expense statement of ₹${total.toLocaleString("en-IN")} was submitted.`, to: CU().name, link: "/app/expense", at: new Date().toISOString() }); } catch {}
      reload && reload();
      nav("/app/expense");
    } catch (e) { alert(e.message); setBusy(false); }
  };

  const downloadPdf = async () => {
    setBusy(true);
    try { await buildExpensePdf(fmt, true); }
    catch (e) { alert("PDF failed: " + e.message); }
    setBusy(false);
  };

  const saveEditedItem = async (upd) => {
    const newItems = items.map((it, i) => (i === upd.idx ? { date: upd.date, km: upd.km, station: upd.station, category: upd.category, type: CAT_TYPE[upd.category] || "Miscellaneous", amount: Number(upd.amount) || 0, desc: upd.desc, photo: upd.photo || "", rejected: false, rejectRemark: "" } : it));
    const newTotal = newItems.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    try {
      await api.update("expense", fmt._id, { ...fmt, items: newItems, amount: newTotal });
      setEditItem(null);
      reload && reload();
    } catch (e) { alert(e.message); }
  };

  const delEditedItem = async (idx) => {
    if (!window.confirm("Remove this entry from the statement?")) return;
    const newItems = items.filter((_, i) => i !== idx);
    const newTotal = newItems.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    try {
      await api.update("expense", fmt._id, { ...fmt, items: newItems, amount: newTotal });
      setEditItem(null);
      reload && reload();
    } catch (e) { alert(e.message); }
  };

  const isApproved = ["Approved", "Coordination", "Uploader"].includes(fmt.status);
  const statusColor = isApproved ? "#0f7a44" : fmt.status === "Rejected" ? "#c03636" : fmt.status === "Submitted" ? "#2563eb" : "#c07f00";
  const statusLabel = fmt.status === "Uploader" ? "Invoice" : fmt.status;   // show "Invoice", not the internal "Uploader"
  const approvedTotal = Number(fmt.approvedAmount ?? total) || 0;
  /* credit date from the SAP invoice date: billed 1–15 → credited by the 20th of
     the same month; 16–end → by the 5th of next month */
  const creditDateFrom = (d) => {
    const dt = new Date(d); if (isNaN(dt.getTime())) return null;
    return dt.getDate() <= 15 ? new Date(dt.getFullYear(), dt.getMonth(), 20) : new Date(dt.getFullYear(), dt.getMonth() + 1, 5);
  };
  const sapDate = fmt.sapPushedAt || "";
  const creditDate = sapDate ? creditDateFrom(sapDate) : null;
  const fmtDate = (d) => d ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "";
  /* stage timeline + total completion time */
  const parseStamp = (s) => { if (!s) return null; const d = new Date(s); return isNaN(d.getTime()) ? null : d; };
  const fmtStamp = (s) => { const d = parseStamp(s); return d ? d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : String(s || ""); };
  const totalTimeText = (() => {
    const a = parseStamp(fmt.submittedAt), b = parseStamp(fmt.sapPushedAt);
    if (!a || !b || b < a) return "";
    let ms = b - a;
    const days = Math.floor(ms / 86400000); ms -= days * 86400000;
    const hrs = Math.floor(ms / 3600000); ms -= hrs * 3600000;
    const mins = Math.floor(ms / 60000);
    const parts = [];
    if (days) parts.push(days + "d");
    if (hrs) parts.push(hrs + "h");
    if (mins && !days) parts.push(mins + "m");
    return parts.join(" ") || "under a minute";
  })();
  const stages = [["Submitted", fmt.submittedAt], ["Approved", fmt.approvedAt], ["Sent to Accounts", fmt.sentToAccountsAt], ["Invoice in SAP", fmt.sapPushedAt]].filter(([, t]) => t);

  return (
    <>
      <ScreenHead title="Expense Statement" />
      {/* Room at the foot for the bottom bar.

          This screen left 30px, which is less than the bar is tall, so the last
          part of it sat behind the bar. With a dozen bills in the statement that
          is exactly where "View Bills" and "Submit to Admin" ended up: the list
          scrolled, the buttons could not be reached. Every other screen leaves
          the bar's own height plus a margin, and so does this one now. */}
      <div style={{ padding: "0 16px", paddingBottom: "calc(var(--f-nav-total) + 30px)" }}>
        {/* status banner */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "#fff", borderRadius: 12, padding: "12px 14px", marginBottom: 10, boxShadow: "var(--shadow)" }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 15 }}>₹{total.toLocaleString("en-IN")}</div>
            <div style={{ fontSize: 11.5, color: "var(--muted)" }}>{items.length} entries · {fmt.periodFrom} → {fmt.periodTo}</div>
          </div>
          <span style={{ fontWeight: 800, color: statusColor, fontSize: 13 }}>{statusLabel}</span>
        </div>

        {fmt.status === "Rejected" && fmt.rejectRemark && (
          <div style={{ background: "#fdecec", color: "#c03636", borderRadius: 12, padding: 12, marginBottom: 10, fontSize: 12.5 }}>
            <b>Rejected:</b> {fmt.rejectRemark}
            {fmt.rejectAttachment && <div style={{ marginTop: 6 }}><span onClick={() => openAppPhoto(fmt.rejectAttachment)} style={{ color: "#c03636", fontWeight: 700, cursor: "pointer", textDecoration: "underline" }}>📎 View admin attachment</span></div>}
            <div style={{ marginTop: 6, color: "#7a2323" }}>Fix the entries and submit again.</div>
          </div>
        )}

        {/* statement table */}
        <div style={{ background: "#fff", borderRadius: 12, padding: 12, boxShadow: "var(--shadow)", overflowX: "auto" }}>
          <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 8 }}>Statement Entries</div>
          {items.map((it, i) => (
            <div key={i} style={{ borderBottom: "1px solid #eef1f8", padding: "8px 0", display: "flex", justifyContent: "space-between", gap: 8, background: it.rejected ? "#fdecec" : undefined, borderRadius: it.rejected ? 8 : 0, paddingLeft: it.rejected ? 8 : 0, paddingRight: it.rejected ? 8 : 0 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{i + 1}. {it.category} {it.rejected && <span style={{ color: "#c03636", fontSize: 10.5, fontWeight: 800 }}>● REJECTED</span>}</div>
                <div style={{ fontSize: 11.5, color: "var(--muted)" }}>{it.date}{it.km ? ` · ${it.km} km` : ""} · {it.station || ""} · {it.type}{it.desc ? ` · ${it.desc}` : ""}</div>
                {it.rejected && it.rejectRemark && <div style={{ fontSize: 11, color: "#c03636", marginTop: 2 }}>↳ {it.rejectRemark}</div>}
                {it.photo && <span onClick={() => openAppPhoto(it.photo)} style={{ fontSize: 11, color: "var(--accent)", fontWeight: 700, cursor: "pointer" }}>📎 Bill</span>}
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>₹{(Number(it.amount) || 0).toLocaleString("en-IN")}</div>
                {isApproved && (
                  <div style={{ fontSize: 10.5, fontWeight: 800, color: it.rejected ? "#c03636" : "#0f7a44", marginTop: 2 }}>
                    Appr: ₹{(it.rejected ? 0 : Number(it.approvedAmount ?? it.amount) || 0).toLocaleString("en-IN")}
                  </div>
                )}
                {(editable || it.rejected) && <button onClick={() => setEditItem({ idx: i, ...it })} style={{ marginTop: 4, background: "#eef1ff", color: "#3949ab", border: "none", borderRadius: 6, padding: "3px 8px", fontSize: 10.5, fontWeight: 700, cursor: "pointer" }}>✎ Edit</button>}
              </div>
            </div>
          ))}
          <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 0 0", fontWeight: 800 }}>
            <span>TOTAL</span><span>₹{total.toLocaleString("en-IN")}</span>
          </div>
        </div>

        {/* once approved: approved amount, credit date and the HO disclaimer */}
        {isApproved && (
          <div style={{ background: "#f0f7f2", border: "1px solid #cfe8d8", borderRadius: 12, padding: 14, marginTop: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontWeight: 700, fontSize: 13 }}>Approved Amount</span>
              <span style={{ fontWeight: 800, fontSize: 16, color: "#0f7a44" }}>₹{approvedTotal.toLocaleString("en-IN")}</span>
            </div>
            {creditDate ? (
              <div style={{ fontSize: 13, fontWeight: 700, marginTop: 8 }}>
                Your amount will be credited by <span style={{ color: "#0f7a44" }}>{fmtDate(creditDate)}</span>.
              </div>
            ) : (
              <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 8 }}>
                Your credit date will be shown once the invoice is generated in SAP.
              </div>
            )}
            {/* the HO 12-hour disclaimer is only for the APPROVED stage (before the
               invoice is generated); once it's an Invoice with a credit date, it's
               past the objection window, so it's not shown there */}
            {!creditDate && (
              <div style={{ fontSize: 11.5, color: "#7a5b00", background: "#fff7e6", border: "1px solid #ffe2a8", borderRadius: 8, padding: "9px 11px", marginTop: 10, lineHeight: 1.55 }}>
                ⚠️ Please check your approved amount above. If anything is wrong, contact <b>HO within 12 hours</b> — otherwise the payment will be processed as shown.
              </div>
            )}
          </div>
        )}

        {/* stage timeline + total completion time */}
        {stages.length > 0 && (
          <div style={{ background: "#fff", borderRadius: 12, padding: 14, marginTop: 12, boxShadow: "var(--shadow)" }}>
            <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 8 }}>Timeline</div>
            {stages.map(([lbl, t]) => (
              <div key={lbl} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "5px 0", borderBottom: "1px dashed #eef1f8" }}>
                <span style={{ color: "var(--muted)" }}>{lbl}</span>
                <span style={{ fontWeight: 700 }}>{fmtStamp(t)}</span>
              </div>
            ))}
            {totalTimeText && <div style={{ marginTop: 8, fontWeight: 800, fontSize: 12.5, color: "#0f7a44" }}>✓ Completed in {totalTimeText}</div>}
          </div>
        )}

        {/* actions */}
        <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
          {/* the PDF is available only once admin has approved the statement */}
          {isApproved && (
            <button className="f-submit" style={{ flex: 1, background: "#3949ab" }} disabled={busy} onClick={downloadPdf}>{busy ? "…" : "⬇ Download PDF"}</button>
          )}
          {true
            ? <button className="f-submit" style={{ flex: 1, background: "#5b6b8c" }} onClick={() => {
                const withBill = (fmt.items || []).filter((it) => it.photo);
                if (!withBill.length) { alert("No bills attached in this statement."); return; }
                openAppPhoto(withBill[0].photo);
              }}>🧾 View Bills</button>
            : null}
          {editable && <button className="f-submit" style={{ flex: 1, background: "#0f7a44" }} disabled={busy} onClick={submit}>Submit to Admin</button>}
        </div>
        {fmt.status === "Submitted" && <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 12, marginTop: 10 }}>Submitted — waiting for admin approval.</div>}
      </div>

      {editItem && <ExpenseItemEdit item={editItem} onClose={() => setEditItem(null)} onSave={saveEditedItem} onDelete={() => delEditedItem(editItem.idx)} />}
    </>
  );
}

/* edit one entry inside a prepared format */
function ExpenseItemEdit({ item, onClose, onSave, onDelete }) {
  const [f, setF] = useState({ ...item });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const upload = async (file) => {
    if (!file) return;
    setBusy(true);
    try { const u = await api.uploadPhoto(file, "expense"); set("photo", u.url); } catch (e) { alert(e.message); }
    setBusy(false);
  };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", zIndex: 320, display: "grid", placeItems: "center", padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 400, padding: 20, maxHeight: "88vh", overflowY: "auto" }}>
        <h3 style={{ marginTop: 0, fontSize: 16 }}>Edit Entry</h3>
        <label style={{ fontSize: 12, fontWeight: 700 }}>Date</label>
        <input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} style={{ width: "100%", marginBottom: 10, padding: 9, borderRadius: 9, border: "1px solid var(--line)" }} />
        <label style={{ fontSize: 12, fontWeight: 700 }}>K.M.</label>
        <input inputMode="decimal" value={f.km} onChange={(e) => set("km", e.target.value.replace(/[^\d.]/g, ""))} style={{ width: "100%", marginBottom: 10, padding: 9, borderRadius: 9, border: "1px solid var(--line)" }} />
        <label style={{ fontSize: 12, fontWeight: 700 }}>Expense Type</label>
        <select value={f.station} onChange={(e) => set("station", e.target.value)} style={{ width: "100%", marginBottom: 10, padding: 9, borderRadius: 9, border: "1px solid var(--line)" }}>
          <option>Local</option><option>Exstation</option><option>Outstation</option>
        </select>
        <label style={{ fontSize: 12, fontWeight: 700 }}>Category</label>
        <select value={f.category} onChange={(e) => set("category", e.target.value)} style={{ width: "100%", marginBottom: 10, padding: 9, borderRadius: 9, border: "1px solid var(--line)" }}>
          {EXP_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
        <label style={{ fontSize: 12, fontWeight: 700 }}>Amount (₹)</label>
        <input inputMode="numeric" value={f.amount} onChange={(e) => set("amount", e.target.value.replace(/\D/g, ""))} style={{ width: "100%", marginBottom: 10, padding: 9, borderRadius: 9, border: "1px solid var(--line)" }} />
        <label style={{ fontSize: 12, fontWeight: 700 }}>Description</label>
        <textarea rows={2} value={f.desc} onChange={(e) => set("desc", e.target.value)} style={{ width: "100%", marginBottom: 10, padding: 9, borderRadius: 9, border: "1px solid var(--line)" }} />
        <label style={{ fontSize: 12, fontWeight: 700 }}>Bill / Document</label>
        <input type="file" accept="image/*,application/pdf" onChange={(e) => upload(e.target.files[0])} style={{ marginBottom: 8, fontSize: 12 }} />
        {f.photo && <div style={{ fontSize: 11.5, color: "#0f7a44", marginBottom: 8 }}>✓ bill <span onClick={() => openAppPhoto(f.photo)} style={{ color: "var(--accent)", cursor: "pointer" }}>View</span></div>}
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button onClick={onDelete} style={{ padding: 10, borderRadius: 9, border: "none", background: "#fdecec", color: "#c03636", fontWeight: 700 }}>Delete</button>
          <div style={{ flex: 1 }} />
          <button onClick={onClose} style={{ padding: "10px 14px", borderRadius: 9, border: "1px solid var(--line)", background: "#fff", fontWeight: 700 }}>Cancel</button>
          <button disabled={busy} onClick={() => onSave(f)} style={{ padding: "10px 16px", borderRadius: 9, border: "none", background: "#0f7a44", color: "#fff", fontWeight: 700 }}>Save</button>
        </div>
      </div>
    </div>
  );
}

/* fetch an image URL and convert to dataURL for jsPDF */
async function urlToDataUrl(url) {
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    return await new Promise((resolve) => { const r = new FileReader(); r.onloadend = () => resolve(r.result); r.onerror = () => resolve(null); r.readAsDataURL(blob); });
  } catch { return null; }
}

function FieldLeave({ leaves, add }) {
  const nav = useNavigate();
  const [presents, setPresents] = useState(null);

  /* ee nela lo naa attendance (present days) count */
  useEffect(() => {
    const now = new Date();
    const from = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    const to = now.toISOString().slice(0, 10);
    api.attList(from, to)
      .then((d) => {
        const mine = (d.sessions || []).filter((x) => Number(x.user_id) === Number(CU().id));
        setPresents(new Set(mine.map((x) => x.work_date)).size);
      })
      .catch(() => setPresents(0));
  }, []);

  /* leave days helper (Half Day = 0.5) */
  const days = (l) => {
    const a = new Date(l.from), b = new Date(l.to || l.from);
    const n = Math.max(1, Math.round((b - a) / 86400000) + 1);
    return (l.mode || "").toLowerCase().includes("half") ? n * 0.5 : n;
  };
  const now = new Date();
  const mKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  /* count every leave applied this month (approved + pending) — rejected ones don't count */
  const applied = leaves.filter((l) => !String(l.status || "").toLowerCase().startsWith("reject"));
  const monthLeaves = applied.filter((l) => (l.from || "").startsWith(mKey)).reduce((s, l) => s + days(l), 0);

  const tiles = [
    { v: presents === null ? "…" : presents, k: "Presents", note: "this month" },
    { v: monthLeaves, k: "Leaves", note: "this month" },
  ];

  return (
    <>
      <ScreenHead title="Leave" right={<button className="f-submit" style={{ padding: "8px 14px", fontSize: 12.5 }} onClick={() => nav("/app/leave/new")}>+ Apply</button>} />
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 14 }}>
          {tiles.map((t) => (
            <div key={t.k} className="chart-card" style={{ textAlign: "center", padding: "12px 6px" }}>
              <div style={{ fontFamily: "Bricolage Grotesque", fontWeight: 800, fontSize: 18 }}>{t.v}</div>
              <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 700 }}>{t.k}</div>
              <div style={{ fontSize: 9.5, color: "var(--muted)" }}>{t.note}</div>
            </div>
          ))}
        </div>
        {leaves.length === 0 && <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 13, padding: 26 }}>No leave applications yet</div>}
        {leaves.map((l, i) => (
          <div key={i}
            onClick={() => l._id && nav(`/app/thread/leave/${l._id}`)}
            style={{ background: "#fff", borderRadius: 12, padding: "12px 14px", marginBottom: 8, boxShadow: "var(--shadow)", cursor: "pointer" }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 13.5 }}>
              <span>{l.type} · {l.mode}</span>
              <span style={{ color: l.status === "Approved" ? "#1f9d55" : l.status === "Rejected" ? "#c03636" : "#c99400" }}>{l.status}</span>
            </div>
            <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 4 }}>{l.from} → {l.to} · {l.reason}</div>
            <div style={{ color: "var(--accent)", fontSize: 11, marginTop: 6, fontWeight: 700 }}>💬 Tap to view / chat</div>
          </div>
        ))}
      </div>
    </>
  );
}

function FieldLeaveNew({ add }) {
  const nav = useNavigate();
  const [f, setF] = useState({ type: "Casual Leave", mode: "Full Day", from: "", to: "", reason: "" });
  const [doc, setDoc] = useState("");
  const [busy, setBusy] = useState(false);
  const upload = async (file) => {
    if (!file) return;
    setBusy(true);
    try { const u = await api.uploadPhoto(file, "leave"); setDoc(u.url); }
    catch (e) { alert("Upload failed: " + e.message); }
    setBusy(false);
  };
  return (
    <>
      <ScreenHead title="Apply Leave" />
      <div className="f-form">
        <label>Leave Type <b>*</b></label>
        <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} style={{ width: "100%", marginBottom: 12 }}>
          <option>Casual Leave</option><option>Sick Leave</option><option>Privilege Leave</option>
        </select>
        <label>Mode <b>*</b></label>
        <select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })} style={{ width: "100%", marginBottom: 12 }}>
          <option>Full Day</option>
        </select>
        <label>From <b>*</b></label>
        <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} style={{ width: "100%", marginBottom: 12 }} />
        <label>To <b>*</b></label>
        <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} style={{ width: "100%", marginBottom: 12 }} />
        <label>Reason</label>
        <textarea rows={3} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} style={{ width: "100%", marginBottom: 12 }} />
        <label>Attachment (optional)</label>
        <input type="file" accept="image/*,application/pdf" onChange={(e) => upload(e.target.files[0])} style={{ marginBottom: 8 }} />
        {busy && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>Uploading…</div>}
        {doc && <div style={{ fontSize: 12, color: "#1f9d55", marginBottom: 8 }}>✓ Document attached</div>}
        <button
          className="f-submit" style={{ width: "100%" }}
          disabled={!f.from || !f.to || busy}
          onClick={() => { add({ ...f, status: "Pending", createdBy: CU().name, ...(doc ? { photo: doc } : {}) }); nav("/app/leave"); }}
        >
          Submit Application
        </button>
      </div>
    </>
  );
}

/* ------------------------------------------------ FOLLOW UP ------------------------------------------------ */
function FieldFollowUp({ items, add }) {
  const nav = useNavigate();
  const [updModal, setUpdModal] = useState(null); // item index for adding update

  const doCall = (num) => { if (num) window.location.href = `tel:${num}`; };
  const doWhats = (num) => { if (num) window.open(`https://wa.me/91${num}`, "_blank"); };
  const doShare = (x) => {
    const text = `${x.customer || x.partyName}\n${x.projectName || ""}\n${x.address || ""}\n${x.contactName || ""} ${x.contactNumber || ""}`;
    if (navigator.share) navigator.share({ title: x.customer || "Contact", text });
    else { navigator.clipboard?.writeText(text); alert("Details copied"); }
  };

  return (
    <>
      <ScreenHead title="Follow Up" right={<button className="f-submit" style={{ padding: "8px 14px", fontSize: 12.5 }} onClick={() => nav("/app/followup/new")}>+ New</button>} />
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        {items.length === 0 && <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 13, padding: 26 }}>No follow-ups yet</div>}
        {items.map((x, i) => (
          <div key={i} style={{ background: "#fff", borderRadius: 12, padding: "12px 14px", marginBottom: 8, boxShadow: "var(--shadow)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 13.5 }}>
              <span>{x.customer || x.partyName || "Follow-up"}</span>
              <span style={{ color: (x.status === "Completed") ? "#1f9d55" : "#c99400", fontSize: 12 }}>{x.status || "To-Do"}</span>
            </div>
            {x.category && <div style={{ fontSize: 11.5, color: "var(--accent)", fontWeight: 700, marginTop: 2 }}>{x.category}{x.projectName ? " · " + x.projectName : ""}</div>}
            <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 4 }}>
              {(x.type || x.mode || "Call")} · {x.date || x.createdAt || todayStr()}
            </div>
            {x.address && <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 3 }}>📍 {x.address}</div>}

            {/* updates history */}
            {(x.updates || []).slice(1).map((u, j) => (
              <div key={j} style={{ fontSize: 11.5, marginTop: 4, paddingLeft: 8, borderLeft: "2px solid var(--line)" }}>
                <b>{u.type}</b> · {u.date} — {u.remark}
              </div>
            ))}

            {/* action buttons */}
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <button onClick={() => doCall(x.contactNumber)} style={actBtn("#1f9d55")}>📞 Call</button>
              <button onClick={() => doWhats(x.whatsapp || x.contactNumber)} style={actBtn("#25d366")}>💬 WhatsApp</button>
              <button onClick={() => doShare(x)} style={actBtn("#3949ab")}>↗ Share</button>
            </div>
            <button onClick={() => setUpdModal(i)} style={{ width: "100%", marginTop: 8, padding: "8px", borderRadius: 9, border: "1.5px dashed var(--navy)", background: "#fff", color: "var(--navy)", fontWeight: 700, fontSize: 12.5 }}>
              + Add Next Visit / Remark
            </button>
            <button onClick={() => { QUOTE_PREFILL.data = x; nav("/app/m/quotation/new"); }} style={{ width: "100%", marginTop: 6, padding: "8px", borderRadius: 9, border: "none", background: "#eef1ff", color: "var(--navy)", fontWeight: 700, fontSize: 12.5 }}>
              📄 Add to Quotation
            </button>
          </div>
        ))}
      </div>

      {updModal !== null && (
        <UpdatePopup
          onClose={() => setUpdModal(null)}
          onSave={(u) => { add({ ...items[updModal], _update: u, _idx: updModal }); setUpdModal(null); }}
        />
      )}
    </>
  );
}

function actBtn(color) {
  return { flex: 1, padding: "7px", borderRadius: 9, border: "none", background: color, color: "#fff", fontWeight: 700, fontSize: 11.5 };
}

function UpdatePopup({ onClose, onSave }) {
  const [type, setType] = useState("Call");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [remark, setRemark] = useState("");
  return (
    <div className="f-sheet-mask" style={{ zIndex: 70 }} onClick={onClose}>
      <div className="f-sheet" onClick={(e) => e.stopPropagation()}>
        <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 12 }}>Add Next Visit / Remark</div>
        <label style={{ fontWeight: 700, fontSize: 13 }}>Type</label>
        <select value={type} onChange={(e) => setType(e.target.value)} style={{ width: "100%", marginBottom: 10, marginTop: 4 }}>
          <option>Call</option><option>Visit</option><option>Email</option><option>WhatsApp</option>
        </select>
        <label style={{ fontWeight: 700, fontSize: 13 }}>Date</label>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: "100%", marginBottom: 10, marginTop: 4 }} />
        <label style={{ fontWeight: 700, fontSize: 13 }}>Remark</label>
        <textarea rows={2} value={remark} onChange={(e) => setRemark(e.target.value)} style={{ width: "100%", marginBottom: 14, marginTop: 4 }} />
        <button className="f-submit" style={{ width: "100%" }} disabled={!remark} onClick={() => onSave({ type, date, remark, at: new Date().toLocaleString("en-IN") })}>Save Update</button>
      </div>
    </div>
  );
}

/* WhatsApp on follow-up save — admin App Settings lo API set aithe ne pampistundi.
   Template tarvata set cheddam annaru — appati varaku ee chinna draft veltundi. */
async function sendFollowupWhatsApp(number, party, type, date) {
  try {
    if (!number) return;
    const d = await api.list("appSettings", false);
    const cfg = ((d.records || [])[0] || {}).data || {};
    if (!cfg.waEnabled || !cfg.waApiUrl) return;
    const msg = `Dear ${party}, thank you for your time. Our Eurobond team has recorded a ${type} follow-up with you${date ? " (next: " + date + ")" : ""}. — Eurobond`;
    await fetch(cfg.waApiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cfg.waApiKey ? { Authorization: "Bearer " + cfg.waApiKey } : {}) },
      body: JSON.stringify({ to: "91" + String(number).slice(-10), message: msg }),
    });
  } catch { /* silent — followup save block avvakudadu */ }
}

/* Quotation number: EP/08/160/26-27  (EP=company, 08=month, 160=running, 26-27=FY) */
function financialYear(d = new Date()) {
  const y = d.getFullYear() % 100, m = d.getMonth(); // Apr(3)..Mar
  return m >= 3 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}
async function nextQuoteNo() {
  /* Format EP / MM / running-no / FY  e.g. EP/11/344/26-27
       - MM  = the CURRENT month, always (it used to be copied from the admin seed,
               so a seed set in October kept printing /10/ in November).
       - FY  = the CURRENT financial year, always.
       - running number continues within the financial year and resets each new FY
         (only this FY's numbers are counted). The admin's quotation_next_no sets a
         floor for the running number; its month/FY are ignored. */
  const mm = String(new Date().getMonth() + 1).padStart(2, "0");
  const fy = financialYear();
  let seedNo = 1;

  try {
    const st = await api.settingsList();
    const row = (st.settings || []).find((x) => x.skey === "quotation_next_no");
    const setting = row ? String(row.svalue || "").trim() : "";
    const m = setting.match(/^EP\/(\d{2})\/(\d+)\/(.+)$/i);
    if (m) { seedNo = parseInt(m[2], 10); }                 // admin controls only the running number
    else if (/^\d+$/.test(setting)) { seedNo = parseInt(setting, 10); }
  } catch {}

  let running = seedNo;
  try {
    const d = await api.list("quotation", false);
    const nums = (d.records || []).map((r) => {
      const s2 = String(r.data?.baseNo || r.data?.quoteNo || "");
      if (!s2.includes("/" + fy)) return 0;                 // count only THIS financial year's numbers (resets each FY)
      const mm2 = s2.match(/EP\/\d+\/(\d+)\//i);
      return mm2 ? parseInt(mm2[1], 10) : 0;
    });
    const max = nums.length ? Math.max(...nums) : 0;
    running = Math.max(max + 1, seedNo);                    // never below what admin set
  } catch {}

  return `EP/${mm}/${running}/${fy}`;
}

async function sendVisitWhatsApp(number, party) {
  try {
    if (!number) return;
    const d = await api.list("appSettings", false);
    const cfg = ((d.records || [])[0] || {}).data || {};
    if (!cfg.waEnabled || !cfg.waApiUrl) return;   // PingMate integration tarvat pani chestundi
    const msg = `Dear ${party}, thank you for your time today. It was a pleasure visiting you. — Eurobond`;
    await fetch(cfg.waApiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cfg.waApiKey ? { Authorization: "Bearer " + cfg.waApiKey } : {}) },
      body: JSON.stringify({ to: "91" + String(number).slice(-10), message: msg }),
    });
  } catch { /* silent */ }
}

/* Quick Follow-up — existing customer ki only date + remark add (full form kaadu) */
function FieldFollowUpQuick({ add }) {
  const nav = useNavigate();
  const qRef = useRef(undefined);
  if (qRef.current === undefined) { qRef.current = FOLLOWUP_QUICK.data || null; FOLLOWUP_QUICK.data = null; }
  const cust = qRef.current;
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [remark, setRemark] = useState("");
  const [nextMeet, setNextMeet] = useState({ type: "Call", date: "", time: "", note: "" });
  const [busy, setBusy] = useState(false);

  if (!cust) { nav("/app/customers"); return null; }
  const primary = (cust.contacts || [])[0] || {};

  return (
    <>
      <ScreenHead title="Follow Up" />
      <div className="f-form">
        <div style={{ background: "#eef1ff", borderRadius: 12, padding: "12px 14px", marginBottom: 16 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>{cust.name}</div>
          {cust.mobile && <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>{cust.mobile}</div>}
        </div>

        {/* today's date is used automatically — plan the next contact below */}
        <label>Remark <b>*</b></label>
        <textarea rows={4} value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="What happened in this follow-up…" style={{ width: "100%", marginBottom: 14 }} />

        <NextMeetingFields value={nextMeet} onChange={setNextMeet} />

        <button className="f-submit" style={{ width: "100%" }} disabled={busy || !remark.trim()}
          onClick={async () => {
            if (!remark.trim()) { alert("Please enter a remark before saving the follow-up."); return; }
            setBusy(true);
            /* capture where this revisit happened, so it shows as a located
               visit in admin and in the HOD team tracking (a follow-up used to
               carry no GPS, so it never appeared on the map) */
            let loc = {};
            try { const pos = await getBestPosition({ timeout: 8000, wantAccuracy: 50 }); loc = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy || 0) }; } catch {}
            try {
              await add({
                customer: cust.name, partyName: cust.name, category: cust.category,
                mobile: cust.mobile || primary.mobile, contactName: cust.contactName || primary.name,
                address: cust.address, projects: cust.projects, contacts: cust.contacts,
                ...loc, revisit: true,
                type: "Follow Up", date, notes: remark,
                status: "Follow Up", createdBy: CU().name,
                ...(nextMeet.date ? {
                  nextMeetingDate: nextMeet.date, nextMeetingTime: nextMeet.time,
                  nextMeetingRemark: nextMeet.note, nextMeetingType: nextMeet.type,
                } : {}),
                /* A line that plans the next call or visit is labelled as that,
                   not as "Follow Up" — the history read as five identical
                   entries when three of them were appointments being made. */
                updates: [{
                  date,
                  type: nextMeet.date ? `Next ${nextMeet.type || "Visit"}` : "Follow Up",
                  remark: remark || nextMeet.note || "",
                  at: new Date().toLocaleString("en-IN"),
                  /* carry the revisit flag + where it happened into the history
                     line, so admin can mark it Revisit and show its location */
                  revisit: true, by: CU().name, ...loc,
                }],
              });
              if (nextMeet.date) scheduleMeetingReminder(cust.name, nextMeet.date, nextMeet.note || remark, nextMeet.time, nextMeet.type);
              nav("/app/customers");
            } catch (e) { alert(e.message); setBusy(false); }
          }}>Save</button>
      </div>
      {/* a centered spinner while the GPS fix is captured and the follow-up
          saves — the save takes a second or two, so this says it is working */}
      {busy && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.35)", zIndex: 99999, display: "grid", placeItems: "center" }}>
          <div style={{ background: "#fff", borderRadius: 14, padding: "20px 26px", display: "flex", flexDirection: "column", alignItems: "center", gap: 10, boxShadow: "0 8px 30px rgba(0,0,0,.2)" }}>
            <div className="eb-spin" style={{ width: 34, height: 34, border: "3px solid #e3e8f5", borderTopColor: "var(--navy)", borderRadius: "50%" }} />
            <div style={{ fontSize: 13, fontWeight: 700, color: "var(--navy)" }}>Saving…</div>
          </div>
        </div>
      )}
    </>
  );
}

function FieldFollowUpNew({ add, editData }) {
  /* coming from Biltrax -> prefill the customer form from that project */
  if (!FOLLOWUP_PREFILL.data) {
    try {
      const raw = localStorage.getItem("eb_biltrax_prefill");
      if (raw) { FOLLOWUP_PREFILL.data = JSON.parse(raw); localStorage.removeItem("eb_biltrax_prefill"); }
    } catch {}
  }
  const nav = useNavigate();
  const ed = editData || null;
  const pf = FOLLOWUP_PREFILL.data; FOLLOWUP_PREFILL.data = null;   // one-time prefill from scan/quote
  const [f, setF] = useState({
    category: ed?.category || pf?.type || "Distributor", partyName: ed?.partyName || ed?.name || pf?.name || "", address: ed?.address || pf?.address || "", type: "Visit", notes: ed?.notes || pf?.notes || "", lat: ed?.lat || null, lng: ed?.lng || null,
    /* where this customer came from — carried over when an enquiry is converted */
    enquiryFrom: ed?.enquiryFrom || pf?.enquiryFrom || "",
    nextMeetingDate: ed?.nextMeetingDate || "",
    nextMeetingTime: ed?.nextMeetingTime || "",
    nextMeetingRemark: ed?.nextMeetingRemark || "",
    state: ed?.state || pf?.state || "",
  });
  const [projects, setProjects] = useState(ed?.projects?.length ? ed.projects : (ed?.projectName ? String(ed.projectName).split(",").map((x) => x.trim()) : [""]));   // multiple project names
  const [contacts, setContacts] = useState(ed?.contacts?.length ? ed.contacts : [{ name: ed?.contactName || pf?.name || "", mobile: ed?.mobile || pf?.mobile || "", whatsapp: ed?.whatsapp || pf?.mobile || "", email: ed?.email || "" }]);
  const [locBusy, setLocBusy] = useState(!ed);
  const [scanBusy, setScanBusy] = useState(false);

  /* Find the coordinates of a written address (used after a card scan and when
     the address is edited by hand), so distances and Near By work from the
     customer's own place. */
  const geocodeAddressToForm = async (addr) => {
    const q = String(addr || "").trim();
    if (!q) return;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(q)}`, { headers: { "Accept-Language": "en" } });
      if (!r.ok) return;
      const j = await r.json();
      const hit = Array.isArray(j) ? j[0] : null;
      if (hit && hit.lat && hit.lon) {
        setF((x) => ({ ...x, lat: Number(hit.lat), lng: Number(hit.lon), addressGeocoded: 1 }));
      }
    } catch {}
  };

  /* Read where we are and fill the address in. Runs once when adding a new
     customer, and on demand from the button when editing one. */
  const captureAddress = async () => {
    if (!navigator.geolocation) { alert("Location is not available on this device."); return; }
    setLocBusy(true);
    let pos;
    try { pos = await getBestPosition({ timeout: 15000, wantAccuracy: 30 }); }
    catch { setLocBusy(false); return; }
    const la = pos.coords.latitude, ln = pos.coords.longitude, acc = Math.round(pos.coords.accuracy || 0);
    setF((x) => ({ ...x, lat: la, lng: ln, accuracy: acc }));
    {
      try {
        let addr = "";
        /* 1) Nominatim — full street/road/house number detail */
        try {
          const rn = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${la}&lon=${ln}&zoom=18&addressdetails=1`, { headers: { "Accept-Language": "en" } });
          if (rn.ok) {
            const jn = await rn.json();
            const a = jn.address || {};
            if (a && Object.keys(a).length) {
              const place = a.amenity || a.building || a.shop || a.office || "";
              const road = [a.house_number, a.road || a.pedestrian || a.footway].filter(Boolean).join(" ");
              const locality = [a.neighbourhood, a.suburb, a.quarter, a.residential, a.city_district].filter((x, i, arr) => x && arr.indexOf(x) === i);
              const parts = [place, road, ...locality, a.village, a.town, a.city, a.county, a.state_district, a.state]
                .filter((x, i, arr) => x && arr.indexOf(x) === i);
              addr = (parts.join(", ") + (a.postcode ? ", " + a.postcode : "")).trim();
              /* the full line is the complete address and reads the same way
                 across the country, so prefer it over our shortened version */
              const disp = jn.display_name ? jn.display_name.replace(/,\s*India\s*$/, "") : "";
              if (disp) addr = disp;
              /* no street mapped here -> add the nearest named feature in front */
              const hasStreet = a.road || a.pedestrian || a.neighbourhood || a.suburb || a.building || a.amenity;
              if (!hasStreet) {
                try {
                  const rp = await fetch(`https://photon.komoot.io/reverse?lat=${la}&lon=${ln}&limit=1`);
                  if (rp.ok) {
                    const jp = await rp.json();
                    const pr = (jp.features && jp.features[0] && jp.features[0].properties) || {};
                    const near = [pr.name, pr.street, pr.district].filter((x, i, arr) => x && arr.indexOf(x) === i).join(", ");
                    if (near && !addr.toLowerCase().includes(near.toLowerCase())) addr = near + ", " + addr;
                  }
                } catch {}
              }
            }
          }
        } catch {}
        /* 2) fallback: BigDataCloud (coarse) */
        if (!addr) {
          const r = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${la}&longitude=${ln}&localityLanguage=en`);
          const j = await r.json();
          const ordered = [j.locality, j.city && j.city !== j.locality ? j.city : "", j.principalSubdivision, j.postcode].filter(Boolean);
          const seen = new Set();
          const parts = ordered.filter((p) => { const k = String(p).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
          addr = parts.join(", ");
        }
        setF((x) => ({ ...x, address: addr || `${la.toFixed(5)}, ${ln.toFixed(5)}` }));
      } catch {
        setF((x) => ({ ...x, address: `${la.toFixed(5)}, ${ln.toFixed(5)}` }));
      }
      setLocBusy(false);
    }
  };
  useEffect(() => {
    if (ed) { setLocBusy(false); return; }   // editing: keep the saved address
    captureAddress();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setContact = (i, key, val) => setContacts((cs) => cs.map((c, idx) => (idx === i ? { ...c, [key]: val } : c)));
  const addContact = () => setContacts((cs) => [...cs, { name: "", mobile: "", whatsapp: "", email: "" }]);
  const removeContact = (i) => setContacts((cs) => cs.filter((_, idx) => idx !== i));

  const inp = { width: "100%", marginBottom: 12 };
  const CATS = ["Distributor", "End User", "Architect", "Fabricator", "Consultant", "Dealer", "Builder", "Corporate", "Government", "Contractor", "Petroleum", "Institution"];

  /* Visiting card scan — Gemini OCR auto-fill */
  const scanCard = async (file) => {
    if (!file) return;
    setScanBusy(true);
    try {
      /* A phone photo is 5–10 MB; sent as-is it often timed out on mobile data.
         Shrink it to 1600 px (plenty for reading a card) before uploading. */
      const dataUrl = await new Promise((res, rej) => {
        const rd = new FileReader();
        rd.onerror = rej;
        rd.onload = () => {
          const img = new Image();
          img.onerror = () => res(rd.result);
          img.onload = () => {
            const MAX = 1200;
            const k = Math.min(1, MAX / Math.max(img.width, img.height));
            const c = document.createElement("canvas");
            c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
            c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
            res(c.toDataURL("image/jpeg", 0.78));
          };
          img.src = rd.result;
        };
        rd.readAsDataURL(file);
      });
      const r = await api.scanCard(dataUrl);
      if (r && r.fields) {
        const fld = r.fields;
        setF((x) => ({ ...x, partyName: fld.firm || fld.name || x.partyName, address: fld.address || x.address }));
        setContacts((cs) => { const c = [...cs]; c[0] = { ...c[0], name: fld.name || c[0].name, mobile: fld.mobile || c[0].mobile, whatsapp: fld.mobile || c[0].whatsapp, email: fld.email || c[0].email }; return c; });
        /* The coordinates captured on opening the form are where the person is
           standing, not where the customer is. A card for a Delhi office read in
           Mumbai would otherwise show up under Near By Customers. Look the
           printed address up and store its real position instead. */
        if (fld.address) await geocodeAddressToForm(fld.address);
        alert("Card scanned — details auto-filled. Please verify before saving.");
      } else {
        alert(r?.error ? (r.error + (r.detail ? "\n\n" + r.detail : "")) : "Could not read the card. Please fill manually.");
      }
    } catch (e) { alert("Scan failed: " + e.message); }
    setScanBusy(false);
  };

  return (
    <>
      {scanBusy && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.55)", zIndex: 500, display: "grid", placeItems: "center" }}>
          <div style={{ background: "#fff", borderRadius: 16, padding: "26px 34px", display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
            <div className="eb-spin" style={{ width: 34, height: 34 }} />
            <div style={{ fontWeight: 700, fontSize: 13.5, color: "var(--navy)" }}>Scanning…</div>
          </div>
        </div>
      )}
      <ScreenHead title={ed ? "Edit Customer" : "Add New Customer"} />
      <div className="f-form">
        {/* Visiting card scan — top lo, entry pani taggutundi */}
        <div style={{ background: "linear-gradient(135deg,#eef1ff,#f4ecff)", borderRadius: 14, padding: "14px", marginBottom: 6 }}>
          {/* just the button — the phone's own camera opens */}
          <label style={{ display: "block", textAlign: "center", padding: "12px", borderRadius: 10, border: "1.5px solid var(--navy)", background: "#fff", color: "var(--navy)", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
            📷 Card Scan Here <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => scanCard(e.target.files[0])} />
          </label>
        </div>

        {f.enquiryFrom ? (
          <div style={{ background: "#eef7ff", border: "1px solid #cfe4ff", borderRadius: 10, padding: "9px 12px", marginBottom: 6 }}>
            <span style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 700 }}>ENQUIRY FROM</span>
            <div style={{ fontWeight: 800, fontSize: 13.5, color: "var(--navy)" }}>{f.enquiryFrom}</div>
          </div>
        ) : null}

        {f.enquiryFrom ? (
          <>
            <label>Enquiry From</label>
            <input value={f.enquiryFrom} readOnly style={{ background: "#f3f6ff", fontWeight: 700 }} />
          </>
        ) : null}
        <label>Category <b>*</b></label>
        <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} style={inp}>
          {CATS.map((c) => <option key={c}>{c}</option>)}
        </select>

        <label style={{ color: String(f.partyName || "").trim() ? undefined : "#c0392b" }}>Firm Name <b style={{ color: "#c0392b" }}>*</b></label>
        <input value={f.partyName} onChange={(e) => setF({ ...f, partyName: e.target.value })}
          style={{ ...inp, ...(String(f.partyName || "").trim() ? {} : { borderColor: "#e5484d", background: "#fff6f6" }) }} />

        <label>Project Name</label>
        {projects.map((p, i) => (
          <div key={i} style={{ display: "flex", gap: 6, marginBottom: 8 }}>
            <input value={p} onChange={(e) => setProjects((ps) => ps.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`Project ${i + 1}`} style={{ flex: 1 }} />
            {projects.length > 1 && <button type="button" onClick={() => setProjects((ps) => ps.filter((_, j) => j !== i))} style={{ border: "none", background: "#fdecec", color: "#c03636", borderRadius: 8, padding: "0 12px", fontWeight: 800 }}>✕</button>}
          </div>
        ))}
        <button type="button" onClick={() => setProjects((ps) => [...ps, ""])} style={{ width: "100%", marginBottom: 12, padding: "8px", borderRadius: 10, border: "1.5px dashed var(--navy)", background: "#fff", color: "var(--navy)", fontWeight: 700, fontSize: 12.5 }}>
          ➕ Add Project
        </button>

        <label>Address (auto — current location)</label>
        <div style={{ ...inp, background: "#f1f4fb", border: "1.5px solid #d7dcef", borderRadius: 10, padding: "10px 12px", fontSize: 13, color: locBusy ? "var(--muted)" : "#33406b", minHeight: 42 }}>
          {locBusy ? "📍 Getting your location…" : (f.address ? `📍 ${f.address}` : "⚠️ Location unavailable — turn on GPS")}
        </div>
        {(f.lat || f.lng) ? (
          <div style={{ fontSize: 11.5, color: "var(--muted)", margin: "4px 2px 8px", fontWeight: 600 }}>
            🧭 {Number(f.lat).toFixed(6)}, {Number(f.lng).toFixed(6)}{f.accuracy ? ` · ±${f.accuracy} m` : ""}
          </div>
        ) : null}
        {/* correct the address by hand when the card or GPS got it wrong */}
        <input value={f.address || ""} onChange={(e) => setF({ ...f, address: e.target.value })}
          onBlur={(e) => { if (e.target.value.trim()) geocodeAddressToForm(e.target.value); }}
          placeholder="Type or correct the address" style={{ ...inp, marginBottom: 8 }} />
        <button type="button" onClick={captureAddress} disabled={locBusy}
          style={{ width: "100%", marginBottom: 12, padding: "9px 0", borderRadius: 10, border: "1.5px solid var(--navy)",
            background: "#fff", color: "var(--navy)", fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}>
          {locBusy ? "Updating…" : "📍 Update address to my current location"}
        </button>

        <div style={{ fontWeight: 800, fontSize: 13.5, margin: "6px 0 10px", color: "var(--navy)" }}>Contact Info</div>
        {contacts.map((c, i) => (
          <div key={i} style={{ background: "#f7f9ff", borderRadius: 12, padding: 12, marginBottom: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)" }}>Contact {i + 1}</span>
              {contacts.length > 1 && <button type="button" onClick={() => removeContact(i)} style={{ background: "none", border: "none", color: "#c03636", fontSize: 12, fontWeight: 700 }}>Remove</button>}
            </div>
            <input value={c.name} onChange={(e) => setContact(i, "name", e.target.value)} placeholder="Contact Name" style={{ width: "100%", marginBottom: 8 }} />
            <input value={c.designation || ""} onChange={(e) => setContact(i, "designation", e.target.value)} placeholder="Designation" style={{ width: "100%", marginBottom: 8 }} />
            <input inputMode="numeric" value={c.mobile} onChange={(e) => setContact(i, "mobile", e.target.value.replace(/\D/g, ""))} placeholder="Contact Number" style={{ width: "100%", marginBottom: 8 }} />
            <input inputMode="numeric" value={c.whatsapp} onChange={(e) => setContact(i, "whatsapp", e.target.value.replace(/\D/g, ""))} placeholder="WhatsApp Number" style={{ width: "100%", marginBottom: 8 }} />
            <input type="email" value={c.email || ""} onChange={(e) => setContact(i, "email", e.target.value)} placeholder="Mail ID" style={{ width: "100%" }} />
            {/* This contact's own WhatsApp.

                There used to be one button at the foot of the form, and it
                always used the first contact's number. With two or three people
                on a firm that meant the message went to whoever happened to be
                first, never to the person actually met. Each contact carries its
                own button now, so the message goes to the person chosen. */}
            <div style={{ marginTop: 8 }}>
              <WhatsAppOnce mobile={c.whatsapp || c.mobile} recordId={ed?._id} label={`Send WhatsApp to ${c.name || "this contact"}`} />
            </div>
          </div>
        ))}
        <button type="button" onClick={addContact} style={{ width: "100%", marginBottom: 14, padding: "9px", borderRadius: 10, border: "1.5px dashed var(--navy)", background: "#fff", color: "var(--navy)", fontWeight: 700, fontSize: 13 }}>
          ➕ Add Another Contact
        </button>

        <label>Remark</label>
        <textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} style={inp} />

        {/* a reminder is scheduled on the phone for the morning of that day */}
        <label>Next Meeting Date</label>
        <input type="date" value={f.nextMeetingDate || ""} onChange={(e) => setF({ ...f, nextMeetingDate: e.target.value })} style={inp} />
        {f.nextMeetingDate ? (
          <>
            <label>Next Meeting Time</label>
            <TimePick value={f.nextMeetingTime || ""} onChange={(v) => setF({ ...f, nextMeetingTime: v })} style={inp} />
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: -6, marginBottom: 8 }}>
              You will be reminded the evening before, that morning{f.nextMeetingTime ? ", 1 hour before and 10 minutes before" : ""}.
            </div>
            <label>Next Meeting Note</label>
            <input value={f.nextMeetingRemark || ""} onChange={(e) => setF({ ...f, nextMeetingRemark: e.target.value })} placeholder="What is this meeting about?" style={inp} />
          </>
        ) : null}


        <button
          className="f-submit" style={{ width: "100%" }}
          /* Save stays live so pressing it says what is missing — greyed out,
             it looked broken and nobody could tell which field held it. */
          onClick={() => {
            const need = [];
            if (!String(f.category || "").trim()) need.push("Category");
            if (!String(f.partyName || "").trim()) need.push("Firm Name");
            if (need.length) {
              alert(need.length === 1
                ? `${need[0]} is required.`
                : `Please fill these fields:\n\n• ${need.join("\n• ")}`);
              return;
            }
            const primary = contacts[0] || {};
            const projList = projects.map((p) => p.trim()).filter(Boolean);
            add({
              ...f, customer: f.partyName,
              projectName: projList.join(", "), projects: projList,
              contacts,
              contactName: primary.name, contactNumber: primary.mobile, whatsapp: primary.whatsapp, email: primary.email, clientEmail: primary.email,
              /* the main contact's designation at the top level too, so lists and
                 exports can show it without digging into the contacts array */
              contactDesignation: primary.designation || "",
              mobile: primary.mobile, place: f.address.split(",").slice(0, 2).join(",").trim(),
              status: "To-Do", createdBy: CU().name,
              /* a top-level date so this new customer shows as a located visit in
                 the HOD team tracking and admin (tagged "New", revisit stays off) */
              date: new Date().toISOString().slice(0, 10),
              updates: [{ date: new Date().toISOString().slice(0, 10), type: f.type, remark: f.notes, at: new Date().toLocaleString("en-IN"), by: CU().name, lat: f.lat || null, lng: f.lng || null }],
            });
            /* no automatic WhatsApp on save — the one-tap button above sends it once */
            if (f.nextMeetingDate) scheduleMeetingReminder(f.partyName, f.nextMeetingDate, f.nextMeetingRemark, f.nextMeetingTime, "Meeting");
            nav("/app/customers");
          }}
        >
          Save
        </button>
      </div>
    </>
  );
}

/* ------------------------------------------------ SIMPLE FORM SCREENS ------------------------------------------------ */
const PROJ_TYPES = ["Commercial", "Residential", "Commercial + Residential", "Industrial", "Petroleum", "Govt", "Hospitality", "Healthcare", "Corporate"];
const EXPECTED_MONTHS = (() => {
  const out = []; const start = new Date(2026, 7, 1); // Aug 2026
  for (let i = 0; i < 76; i++) { const d = new Date(start.getFullYear(), start.getMonth() + i, 1); out.push(d.toLocaleString("en-US", { month: "short" }) + "-" + String(d.getFullYear()).slice(2)); }
  return out;
})();

/* ---- Project Projection LIST with View / Edit / Followup / Status ---- */
const PROJ_EDIT = { data: null };
function FieldProjectList() {
  const nav = useNavigate();
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState("All");
  const [viewRec, setViewRec] = useState(null);
  const [fupRec, setFupRec] = useState(null);
  const [statRec, setStatRec] = useState(null);
  const [mentionRec, setMentionRec] = useState(null);
  const [fwdRec, setFwdRec] = useState(null);
  const [opening, setOpening] = useState(false);   // spinner while a project's full record (with photos) loads
  const isSpec = `${CU().role || ""} ${CU().designation || ""}`.toLowerCase().includes("spec");

  /* only this person's projects, and only what is needed for the list — a
     smaller answer comes back noticeably quicker on mobile data */
  const PP_CACHE = "pp_cache_" + (CU().name || "me");
  /* CACHE-FIRST load. The slim payload is small, but the SERVER takes time to
     build it (it reads each project's full row). So we paint the last known list
     instantly from the device and refresh underneath — the screen opens as fast
     as Customers no matter how many projects there are, and never blanks to a
     skeleton once there's a cache.

     Two calls: my own projects (fast created_by lookup) paint first; projects
     forwarded TO me (a narrow scan) merge in a moment later. Forward is a
     HANDOVER — a forwarded project leaves the sender's list and shows in the
     holder's, with all its remarks & history. View/Edit re-fetch the full row. */
  const load = () => {
    const me = CU().name;
    /* listAll pages through EVERY project (not a single capped request), so the
       whole list loads however many there are */
    const mineP = api.listAll("projectProjection", true, { slim: true })
      .then((d) => {
        const mine = (d.records || [])
          .map((r) => ({ _id: r.id, ...r.data }))
          .filter((r) => !(Array.isArray(r.forwardedTo) && r.forwardedTo.length && !r.forwardedTo.includes(me)));
        setRows(mine);
        try { localStorage.setItem(PP_CACHE, JSON.stringify(mine)); } catch {}
      })
      .catch(() => setRows((cur) => cur || []));
    api.list("projectProjection", false, { forwarded: true, slim: true, limit: 1000 })
      .then((d) => {
        const fwd = (d.records || []).map((r) => ({ _id: r.id, ...r.data, _forwarded: true }));
        if (!fwd.length) return;
        setRows((cur) => {
          const byId = {};
          (cur || []).forEach((r) => { byId[r._id] = r; });
          fwd.forEach((r) => { if (!byId[r._id]) byId[r._id] = r; });
          const merged = Object.values(byId);
          try { localStorage.setItem(PP_CACHE, JSON.stringify(merged)); } catch {}
          return merged;
        });
      })
      .catch(() => {});
    return mineP;
  };
  useEffect(() => {
    /* instant paint from cache, then refresh */
    try { const c = JSON.parse(localStorage.getItem(PP_CACHE) || "null"); if (Array.isArray(c) && c.length) setRows(c); } catch {}
    load();
    const again = () => load();
    window.addEventListener("eb-app-resumed", again);
    return () => window.removeEventListener("eb-app-resumed", again);
  }, []);

  const [q, setQ] = useState("");
  const STATUSES = ["All", "Open", "Win", "Lost", "Hold"];
  const filtered = (rows || []).filter((r) => (filter === "All" || (r.status || "Open") === filter) && rowHit(r, q));
  /* ten at a time — see usePhonePager */
  const pager = usePhonePager(filtered, 10, filter + q);
  const sColor = (s) => s === "Win" ? "#1f9d55" : s === "Lost" ? "#c03636" : s === "Hold" ? "#e08600" : "#3949ab";

  return (
    <>
      <ScreenHead title="Project Projection" right={<button className="f-submit" style={{ padding: "8px 14px", fontSize: 12.5 }} onClick={() => nav("/app/project/new")}>+ Add</button>} />
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        <FSearch value={q} onChange={setQ} placeholder="Search projects…" />
        <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
          {STATUSES.map((s) => (
            <button key={s} onClick={() => setFilter(s)} style={{ padding: "7px 13px", borderRadius: 8, border: "none", fontWeight: 700, fontSize: 12, cursor: "pointer", background: filter === s ? "var(--navy)" : "#eef1ff", color: filter === s ? "#fff" : "var(--navy)" }}>{s}</button>
          ))}
        </div>
        {rows === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : filtered.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--muted)", padding: 30, fontSize: 13 }}>No projects yet. Tap + Add.</div>
        ) : pager.slice.map((r, i) => (
          <div key={i} style={{ background: "#fff", borderRadius: 12, padding: "12px 14px", marginBottom: 8, boxShadow: "var(--shadow)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontWeight: 800, fontSize: 14 }}>{r.projectName || r.name || "Project"}</span>
              <span style={{ background: sColor(r.status), color: "#fff", padding: "2px 10px", borderRadius: 8, fontSize: 11.5, fontWeight: 800 }}>{r.status || "Open"}</span>
              {r.source === "Biltrax" && <span style={{ background: "#fff4e5", color: "#ad6800", padding: "2px 9px", borderRadius: 8, fontSize: 11, fontWeight: 800, marginLeft: 5 }}>Biltrax</span>}
              {r._forwarded && <span style={{ background: "#efe7fb", color: "#8854d0", padding: "2px 9px", borderRadius: 8, fontSize: 11, fontWeight: 800, marginLeft: 5 }}>➡ Forwarded</span>}
              {r.specReplyStatus && <span style={{ background: r.specReplyStatus === "Approved" || r.specReplyStatus === "Win" ? "#1f9d55" : "#e08600", color: "#fff", padding: "2px 9px", borderRadius: 8, fontSize: 11, fontWeight: 800, marginLeft: 5 }}>Reply: {r.specReplyStatus}</span>}
            </div>
            <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 4 }}>
              {[r.projectType, r.city, r.expectedMonth].filter(Boolean).join(" · ") || r.createdAt}
              {(r.followups || []).length > 0 && <span style={{ marginLeft: 6, color: "var(--accent)", fontWeight: 700 }}>· {(r.followups || []).length} entries</span>}
            </div>
            <div style={{ display: "flex", gap: 7, marginTop: 10, flexWrap: "wrap" }}>
              <button onClick={async () => {
                /* open View with the FULL record (the list row is text-only — the
                   photos/attachments load now, so show a spinner meanwhile). */
                setOpening(true);
                try { const d = await api.get("projectProjection", r._id); setViewRec({ _id: d.record.id, ...d.record.data }); }
                catch { setViewRec(r); }
                finally { setOpening(false); }
              }} style={pBtn("#3949ab")}>👁 View</button>
              <button onClick={async () => {
                /* open the edit with the FULL record — the list row can have its
                   contacts/products trimmed (heavy rows), and editing from that
                   trimmed copy used to wipe them */
                setOpening(true);
                try { const d = await api.get("projectProjection", r._id); PROJ_EDIT.data = { _id: d.record.id, ...d.record.data }; }
                catch { PROJ_EDIT.data = r; }
                nav("/app/project/new");
              }} style={pBtn("#0b3c8c")}>✏️ Edit</button>
              <button onClick={() => setFupRec(r)} style={pBtn("#1f9d55")}>📝 Followup</button>
              <button onClick={() => setStatRec(r)} style={pBtn("#e08600")}>📊 Status</button>
              <button onClick={() => setMentionRec(r)} style={pBtn("#8854d0")}>🔗 Mention</button>
            </div>
          </div>
        ))}
        <PhonePager pager={pager} />
      </div>
      {viewRec && <ProjectView rec={viewRec} onClose={() => setViewRec(null)} />}
      {fupRec && <ProjectFollowup rec={fupRec} onClose={() => setFupRec(null)} onSaved={() => { setFupRec(null); load(); }} />}
      {statRec && <ProjectStatus rec={statRec} onClose={() => setStatRec(null)} onSaved={() => { setStatRec(null); load(); }} />}
      {mentionRec && <ProjectMention rec={mentionRec} isSpec={isSpec} onClose={() => setMentionRec(null)} onSaved={() => { setMentionRec(null); load(); }} />}
      {fwdRec && <ProjectForward rec={fwdRec} onClose={() => setFwdRec(null)} onSaved={() => { setFwdRec(null); load(); }} />}
      {opening && (
        <div style={{ position: "fixed", inset: 0, zIndex: 9000, background: "rgba(10,15,30,.35)", display: "grid", placeItems: "center" }}>
          <div style={{ background: "#fff", borderRadius: 14, padding: "18px 26px", display: "flex", alignItems: "center", gap: 12, boxShadow: "0 12px 40px rgba(0,0,0,.25)" }}>
            <div className="eb-spin" style={{ width: 24, height: 24, border: "3px solid #e3e8f5", borderTopColor: "var(--navy)", borderRadius: "50%" }} />
            <span style={{ fontWeight: 700, fontSize: 13.5 }}>Opening project…</span>
          </div>
        </div>
      )}
    </>
  );
}
function pBtn(bg) { return { flex: "1 1 auto", background: bg, color: "#fff", border: "none", borderRadius: 8, padding: "8px 0", fontWeight: 700, fontSize: 12, cursor: "pointer", minWidth: 70 }; }

function ProjectView({ rec, onClose, mod = "projectProjection" }) {
  const nav = useNavigate();
  const fups = rec.followups || [];
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.55)", zIndex: 9999, display: "grid", placeItems: "center", padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, maxWidth: 420, width: "100%", maxHeight: "88vh", overflowY: "auto", padding: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>{rec.projectName}</h3>
          <button onClick={onClose} style={{ background: "#1c2340", color: "#fff", border: "none", borderRadius: 8, width: 30, height: 30, cursor: "pointer" }}>✕</button>
        </div>
        <div style={{ fontSize: 12.5, lineHeight: 1.7 }}>
          <div><b>Status:</b> {rec.status || "Open"}</div>
          {rec.visitDate && <div><b>Visit Date:</b> {rec.visitDate}</div>}
          {rec.projectType && <div><b>Type:</b> {rec.projectType}</div>}
          {rec.city && <div><b>City:</b> {rec.city}</div>}
          {rec.expectedMonth && <div><b>Expected:</b> {rec.expectedMonth}</div>}
          {rec.approvalStatus && <div><b>Approval:</b> {rec.approvalStatus}</div>}
          {(rec.specPerson || rec.salesPerson) && <div><b>Mentioned:</b> {rec.specPerson || rec.salesPerson}</div>}
          {rec.helpNeeded && <div><b>Help:</b> {rec.helpNeeded}</div>}
          {rec.winSqm && <div><b>Sq.Mtr:</b> {rec.winSqm}</div>}
          {rec.winSales && <div><b>Sales:</b> ₹{Number(rec.winSales).toLocaleString("en-IN")}</div>}
          {rec.statusRemark && <div><b>Remark:</b> {rec.statusRemark}</div>}
        </div>
        {/* The attachments, opened full screen inside the app.

            They were not shown here at all, so the only way to see a site photo
            was to leave this popup. Tapping one hands it to the app's own
            viewer — the same one the rest of the app uses — rather than sending
            the person out to the browser. */}
        {(() => {
          const atts = [rec.photo, rec.doc, ...(Array.isArray(rec.photos) ? rec.photos : []), ...(Array.isArray(rec.attachments) ? rec.attachments : [])]
            .filter(Boolean).filter((u) => String(u) !== "__heavy__")
            .filter((u, i, a) => a.indexOf(u) === i);
          if (!atts.length) return null;
          return (
            <>
              <div style={{ fontWeight: 800, fontSize: 12.5, margin: "12px 0 6px", color: "var(--navy)" }}>Attachments ({atts.length})</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {atts.map((u, i) => (
                  isPdfUrl(u)
                    ? <div key={i} onClick={() => openAppPhoto(u)}
                        style={{ width: 58, height: 58, borderRadius: 8, border: "1px solid #dfe4f0", background: "#fdf2f2", color: "#c0392b", display: "grid", placeItems: "center", cursor: "pointer", fontSize: 10.5, fontWeight: 800 }}>📄 PDF</div>
                    : <img key={i} src={u} alt={`Attachment ${i + 1}`} onClick={() => openAppPhoto(u)}
                        style={{ width: 58, height: 58, objectFit: "cover", borderRadius: 8, border: "1px solid #dfe4f0", cursor: "pointer" }} />
                ))}
              </div>
            </>
          );
        })()}

        {(rec.contacts || []).length > 0 && <div style={{ fontWeight: 800, fontSize: 12.5, margin: "12px 0 6px", color: "var(--navy)" }}>Contacts</div>}
        {(rec.contacts || []).map((c, i) => (
          <div key={i} style={{ background: "#f4f6fc", borderRadius: 9, padding: 9, marginBottom: 6, fontSize: 12 }}>
            <div style={{ fontWeight: 700 }}>{c.category} · {c.firmName}</div>
            {(c.people || []).map((p, j) => <div key={j} style={{ color: "var(--muted)" }}>{p.person} {p.number ? "· " + p.number : ""} {p.email ? "· " + p.email : ""}</div>)}
          </div>
        ))}
        {(rec.items || []).length > 0 && <div style={{ fontWeight: 800, fontSize: 12.5, margin: "12px 0 6px", color: "var(--navy)" }}>Products</div>}
        {(rec.items || []).map((it, i) => it.grade && <div key={i} style={{ fontSize: 12, color: it.approved ? "#1f7a44" : "var(--muted)", fontWeight: it.approved ? 600 : 400 }}>{it.approved ? "✓ " : ""}{it.grade} · {it.colourCode} · {it.qty}{it.approved ? " Sq.Mtr" : ""}{it.approved && it.approvedBy ? " (by " + it.approvedBy + ")" : ""}</div>)}
        {rec.sqmApproved && <div style={{ fontSize: 12, color: "#1f7a44", fontWeight: 700, marginTop: 3 }}>Total Approved: {rec.sqmApproved} Sq.Mtr</div>}
        {rec.photo && <><div style={{ fontWeight: 800, fontSize: 12.5, margin: "12px 0 6px", color: "var(--navy)" }}>Photo</div><img src={rec.photo} alt="" style={{ width: "100%", borderRadius: 10, maxHeight: 220, objectFit: "cover" }} /></>}
        {rec.specReplyStatus && (
          <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 9, padding: 10, margin: "10px 0", fontSize: 12.5 }}>
            <div style={{ fontWeight: 800, color: "#1f7a44" }}>Reply from {rec.replyBy || "team"}: {rec.specReplyStatus}</div>
            {rec.replyRemark && <div style={{ marginTop: 3 }}>{rec.replyRemark}</div>}
            {/* the file sent back with the reply */}
            {rec.replyAttachment && (
              <div style={{ marginTop: 6 }}>
                <span onClick={() => openAppPhoto(rec.replyAttachment)}
                  style={{ color: "var(--accent)", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>📎 View attachment</span>
              </div>
            )}
            {Array.isArray(rec.replies) && rec.replies.filter((x) => x.attachment).length > 0 && (
              <div style={{ marginTop: 6, display: "flex", gap: 10, flexWrap: "wrap" }}>
                {rec.replies.filter((x) => x.attachment).map((x, i) => (
                  <span key={i} onClick={() => openAppPhoto(x.attachment)}
                    style={{ color: "var(--accent)", fontWeight: 700, fontSize: 11.5, cursor: "pointer" }}>
                    📎 {x.by || "Attachment"}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
        {(rec.replies || []).length > 0 && <div style={{ fontWeight: 800, fontSize: 12.5, margin: "10px 0 6px", color: "var(--navy)" }}>Reply / Remarks History</div>}
        {(rec.replies || []).slice().reverse().map((rp, i) => (
          <div key={i} style={{ borderLeft: "3px solid #1f9d55", background: "#f7fdf9", borderRadius: 7, padding: "6px 10px", marginBottom: 5, fontSize: 12 }}>
            <div style={{ fontWeight: 700 }}>{rp.by} · {rp.status}</div>
            {rp.remark && <div>{rp.remark}</div>}
            <div style={{ fontSize: 10.5, color: "var(--muted)" }}>{rp.at}</div>
          </div>
        ))}
        <div style={{ fontWeight: 800, fontSize: 12.5, margin: "12px 0 6px", color: "var(--navy)" }}>Followup History ({fups.length})</div>
        {fups.length === 0 ? <div style={{ fontSize: 12, color: "var(--muted)" }}>No followups yet.</div> : fups.slice().reverse().map((fu, i) => (
          <div key={i} style={{ borderLeft: "3px solid var(--accent)", background: "#f7f9ff", borderRadius: 8, padding: "7px 10px", marginBottom: 6 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700 }}>{fu.date}</div>
            <div style={{ fontSize: 12 }}>{fu.remark}</div>
            {fu.photo && <img src={fu.photo} alt="" style={{ width: 70, height: 70, objectFit: "cover", borderRadius: 8, marginTop: 4 }} />}
          </div>
        ))}

        {/* Forward trail — who handed this project on, to whom, and the note.
            A handover carries the whole record here, so the person it landed
            on can read exactly how it reached them. */}
        {(rec.forwards || []).length > 0 && (
          <>
            <div style={{ fontWeight: 800, fontSize: 12.5, margin: "12px 0 6px", color: "var(--navy)" }}>Forward History ({(rec.forwards || []).length})</div>
            {(rec.forwards || []).slice().reverse().map((fw, i) => (
              <div key={i} style={{ borderLeft: "3px solid #8854d0", background: "#f7f4fd", borderRadius: 8, padding: "7px 10px", marginBottom: 6, fontSize: 12 }}>
                <div style={{ fontWeight: 700 }}>{fw.by || "—"} ➡ {fw.to}</div>
                {fw.note && <div>{fw.note}</div>}
                <div style={{ fontSize: 10.5, color: "var(--muted)" }}>{fw.at}</div>
              </div>
            ))}
          </>
        )}

        {/* The conversation about this project.

            Anything the admin panel sends on this record, and anything the
            person it was mentioned to replies, is one thread — the same one the
            Leave screen uses. Without a way in from here those messages were
            written and never read. */}
        <button onClick={() => { onClose && onClose(); nav(`/app/thread/${mod}/${rec._id}`); }}
          style={{ width: "100%", marginTop: 14, padding: "12px", borderRadius: 11, border: "1.5px solid var(--accent)", background: "#eef1ff", color: "var(--accent)", fontWeight: 800, fontSize: 13.5, cursor: "pointer" }}>
          💬 Chat {(rec.thread || []).length > 0 ? `(${(rec.thread || []).length})` : ""}
        </button>
      </div>
    </div>
  );
}

function ProjectFollowup({ rec, onClose, onSaved }) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [remark, setRemark] = useState("");
  const [photo, setPhoto] = useState("");
  const [nextMeet, setNextMeet] = useState({ type: "Call", date: "", time: "", note: "" });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const fups = [...(rec.followups || []), { date, remark, photo, ...(nextMeet.date ? { nextType: nextMeet.type, nextDate: nextMeet.date, nextTime: nextMeet.time, nextNote: nextMeet.note } : {}) }];
      await api.update("projectProjection", rec._id, {
        ...rec, followups: fups,
        ...(nextMeet.date ? { nextFollowType: nextMeet.type, nextFollowDate: nextMeet.date, nextFollowTime: nextMeet.time, nextFollowNote: nextMeet.note } : {}),
      });
      if (nextMeet.date) scheduleMeetingReminder(rec.projectName || "Project", nextMeet.date, nextMeet.note || remark, nextMeet.time, nextMeet.type);
      onSaved();
    } catch (e) { alert(e.message); setBusy(false); }
  };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.55)", zIndex: 9999, display: "grid", placeItems: "center", padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, maxWidth: 400, width: "100%", padding: 18 }}>
        <h3 style={{ marginTop: 0 }}>Add Followup</h3>
        {/* today's date is filled in automatically — only the remark is needed */}
        <label style={{ fontWeight: 800, fontSize: 13 }}>Remark</label>
        <textarea value={remark} onChange={(e) => setRemark(e.target.value)} rows={3} style={{ width: "100%", marginBottom: 10 }} />
        <label style={{ fontWeight: 800, fontSize: 13 }}>Photo (optional)</label>
        {/* upload and keep the URL, not the photo's bytes — a base64 photo added
            on every followup grew the project record until it broke */}
        <input type="file" accept="image/*" onChange={async (e) => { const file = e.target.files[0]; if (!file) return; e.target.value = ""; try { const small = await compressImageLazy(file); const u = await api.uploadPhoto(small, "projectProjection"); if (u && u.url) setPhoto(u.url); } catch (err) { alert("Could not attach photo: " + (err.message || err)); } }} style={{ width: "100%", marginBottom: 12 }} />
        {photo && <div style={{ fontSize: 12, color: "#1f9d55", marginBottom: 10, fontWeight: 700 }}>✓ Photo attached</div>}
        <NextMeetingFields value={nextMeet} onChange={setNextMeet} />
        <WhatsAppOnce mobile={rec?.mobile || (rec?.contacts && rec.contacts[0] && rec.contacts[0].mobile)} recordId={rec?._id || rec?.id} />
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 11, borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, cursor: "pointer" }}>Cancel</button>
          <button onClick={save} disabled={busy} style={{ flex: 1, padding: 11, borderRadius: 10, border: "none", background: "var(--navy)", color: "#fff", fontWeight: 800, cursor: "pointer" }}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}

function ProjectStatus({ rec, onClose, onSaved }) {
  const isSpec = `${CU().role || ""} ${CU().designation || ""}`.toLowerCase().includes("spec");
  const [status, setStatus] = useState(rec.status === "Open" ? "Win" : rec.status || "Win");
  const [remark, setRemark] = useState(rec.statusRemark || "");
  const [winSqm, setWinSqm] = useState(rec.winSqm || "");
  const [winSales, setWinSales] = useState(rec.winSales || "");
  const [grade, setGrade] = useState(rec.winGrade || "");
  const [colour, setColour] = useState(rec.winColour || "");
  const [gradeNames, setGradeNames] = useState([]);
  const [colourMap, setColourMap] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (isSpec) api.productNames && api.productNames().then((d) => setGradeNames(d.names || [])).catch(() => {}); }, []);
  const loadColours = async (name) => { if (!name || colourMap[name]) return; try { const d = await api.productsByName(name); setColourMap((m) => ({ ...m, [name]: d.rows || [] })); } catch {} };
  const save = async () => {
    setBusy(true);
    try {
      const win = status === "Win";
      const { _id, ...recData } = rec;
      const patch = {
        ...recData, status, statusRemark: remark,
        winSqm: win && !isSpec ? winSqm : "", winSales: win && !isSpec ? winSales : "",
        winGrade: win && isSpec ? grade : "", winColour: win && isSpec ? colour : "",
      };
      if (win && isSpec && grade) {
        patch.items = [...(rec.items || []).filter((it) => it.grade), { grade, colourCode: colour, qty: winSqm || "", approved: true, approvedBy: CU().name }];
        patch.sqmApproved = winSqm || rec.sqmApproved || "";
      }
      await api.update("projectProjection", rec._id, patch);
      onSaved();
    } catch (e) { alert(e.message); setBusy(false); }
  };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.55)", zIndex: 9999, display: "grid", placeItems: "center", padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, maxWidth: 400, width: "100%", maxHeight: "88vh", overflowY: "auto", padding: 18 }}>
        <h3 style={{ marginTop: 0 }}>Update Status</h3>
        <div style={{ display: "flex", gap: 7, marginBottom: 12 }}>
          {["Win", "Lost", "Hold"].map((s) => (
            <button key={s} onClick={() => setStatus(s)} style={{ flex: 1, padding: 10, borderRadius: 9, border: "none", fontWeight: 800, fontSize: 13, cursor: "pointer", background: status === s ? (s === "Win" ? "#1f9d55" : s === "Lost" ? "#c03636" : "#e08600") : "#eef1ff", color: status === s ? "#fff" : "var(--navy)" }}>{s}</button>
          ))}
        </div>
        {status === "Win" && isSpec && (<>
          <label style={{ fontWeight: 800, fontSize: 13 }}>Grade Name (Product)</label>
          <SearchSelect value={grade} onChange={(v) => { setGrade(v); loadColours(v); }} options={gradeNames} placeholder="Search product…" />
          <div style={{ height: 8 }} />
          <label style={{ fontWeight: 800, fontSize: 13 }}>Colour Code</label>
          <SearchSelect value={colour} onChange={setColour} options={(colourMap[grade] || []).map((c) => c.colourCode || c.code || c.colour)} placeholder="Search colour…" disabled={!grade} />
          <div style={{ height: 8 }} />
          <label style={{ fontWeight: 800, fontSize: 13 }}>Sq.Mtr Approved</label>
          <input inputMode="numeric" value={winSqm} onChange={(e) => setWinSqm(e.target.value.replace(/\D/g, ""))} style={{ width: "100%", marginBottom: 10 }} />
        </>)}
        {status === "Win" && !isSpec && (<>
          <label style={{ fontWeight: 800, fontSize: 13 }}>Sq.Mtr</label>
          <input inputMode="numeric" value={winSqm} onChange={(e) => setWinSqm(e.target.value.replace(/\D/g, ""))} style={{ width: "100%", marginBottom: 10 }} />
          <label style={{ fontWeight: 800, fontSize: 13 }}>Sales Done (₹)</label>
          <input inputMode="numeric" value={winSales} onChange={(e) => setWinSales(e.target.value.replace(/\D/g, ""))} style={{ width: "100%", marginBottom: 10 }} />
        </>)}
        {(status === "Lost" || status === "Hold") && (<>
          <label style={{ fontWeight: 800, fontSize: 13 }}>Remark</label>
          <textarea value={remark} onChange={(e) => setRemark(e.target.value)} rows={3} style={{ width: "100%", marginBottom: 10 }} />
        </>)}
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 11, borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, cursor: "pointer" }}>Cancel</button>
          <button onClick={save} disabled={busy} style={{ flex: 1, padding: 11, borderRadius: 10, border: "none", background: "var(--navy)", color: "#fff", fontWeight: 800, cursor: "pointer" }}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}


function ProjectMention({ rec, isSpec, onClose, onSaved }) {
  const [users, setUsers] = useState([]);
  const [picked, setPicked] = useState([]);     // MANY people can work on one project
  const [one, setOne] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const roleWord = isSpec ? "sales" : "spec";
  const targetMod = isSpec ? "specToSales" : "salesToSpec";
  const mentionField = isSpec ? "salesPerson" : "specPerson";   // the role being mentioned

  /* everyone ALREADY mentioned on this project (from the source project, so it is
     the full list even when mentioning from a copy) — shown as "already
     mentioned" and never offered again, so no duplicate copy can be made */
  const [alreadyM, setAlreadyM] = useState(() => String(rec[mentionField] || "").split(",").map((x) => x.trim()).filter(Boolean));
  const alreadySet = new Set(alreadyM.map((x) => x.toLowerCase()));

  useEffect(() => {
    api.listUsers().then((d) => {
      const us = (d.users || []).filter((u) => u.status == 1);
      /* only the matching role can be mentioned (specs mention -> specification people) */
      setUsers(us.filter((u) => `${u.role || ""} ${u.designation || ""}`.toLowerCase().includes(roleWord)).map((u) => u.name));
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const srcId = rec.projId || rec._id;
    if (!srcId) return;
    api.get("projectProjection", srcId).then((d) => {
      const src = d && d.record ? d.record.data : null;
      if (!src) return;
      const names = String(src[mentionField] || "").split(",").map((x) => x.trim()).filter(Boolean);
      if (names.length) setAlreadyM((prev) => [...new Set([...prev, ...names])]);
    }).catch(() => {});
  }, []);

  const add = (n) => { if (n && !picked.includes(n) && !alreadySet.has(n.toLowerCase())) setPicked((p) => [...p, n]); setOne(""); };
  const remove = (n) => setPicked((p) => p.filter((x) => x !== n));

  const save = async () => {
    if (!picked.length) { alert("Select at least one person"); return; }
    setBusy(true);
    try {
      /* dedup against EVERYONE already mentioned on the project (the full list
         from the source), so a second copy can never be made for the same
         person — whichever record the mention is made from */
      const already = alreadyM;
      const fresh = picked.filter((n) => !alreadySet.has(n.toLowerCase()));
      if (!fresh.length) { alert("Already mentioned to " + picked.join(", ") + "."); setBusy(false); return; }
      for (const to of fresh) {
        const rowData = {
          projId: rec._id, projectName: rec.projectName, items: rec.items || [], contacts: rec.contacts || [],
          city: rec.city, projectType: rec.projectType, expectedMonth: rec.expectedMonth,
          helpNeeded: note || rec.helpNeeded || "", photo: rec.photo || "", status: "Pending",
          /* carry the project's running history so the newly-added person sees it */
          followups: rec.followups || [], replies: rec.replies || [], thread: rec.thread || [],
          createdBy: CU().name,
          createdAt: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
        };
        if (isSpec) { rowData.specPerson = CU().name; rowData.salesPerson = to; }
        else { rowData.salesPerson = CU().name; rowData.specPerson = to; }
        await api.create(targetMod, rowData);
        try {
          await api.create("notification", { title: "Project Mentioned to you",
            message: `${CU().name} mentioned "${rec.projectName}" to you`,
            to, link: `/app/m/${targetMod}`, at: new Date().toISOString() });
        } catch {}
      }
      /* keep the SOURCE project pointing at everyone mentioned — merged + deduped.
         Fetch the source first so nothing else on it is overwritten (the mention
         may have been made from a copy, whose data is not the source's). */
      const joined = [...new Set([...already, ...fresh])].join(", ");
      const srcId = rec.projId || rec._id;
      try {
        const sd = await api.get("projectProjection", srcId);
        const src = sd && sd.record ? sd.record.data : null;
        if (src) await api.update("projectProjection", srcId, { ...src, [mentionField]: joined });
      } catch {}
      onSaved();
    } catch (e) { alert(e.message); setBusy(false); }
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.55)", zIndex: 9999, display: "grid", placeItems: "center", padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, maxWidth: 400, width: "100%", padding: 18, maxHeight: "85vh", overflowY: "auto" }}>
        <h3 style={{ marginTop: 0 }}>🔗 Mention to {isSpec ? "Sales" : "Specification"} {picked.length > 1 ? "People" : "Person"}</h3>
        <label style={{ fontWeight: 700, fontSize: 13 }}>Add {isSpec ? "sales" : "specification"} people (more than one allowed)</label>
        <SearchSelect value={one} onChange={add} options={users.filter((u) => !picked.includes(u) && !alreadySet.has(u.toLowerCase()))} placeholder="Search person..." />
        {alreadyM.length > 0 && (
          <div style={{ margin: "10px 0 2px" }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "#c0392b", marginBottom: 4 }}>Already mentioned</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {alreadyM.map((n) => (
                <span key={n} style={{ background: "#fdecec", color: "#c0392b", border: "1px solid #f5c2c2", borderRadius: 999, padding: "5px 10px", fontSize: 12, fontWeight: 700 }}>
                  ✓ {n}
                </span>
              ))}
            </div>
          </div>
        )}
        {picked.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "10px 0" }}>
            {picked.map((n) => (
              <span key={n} style={{ background: "#eef2ff", color: "#3949ab", borderRadius: 999, padding: "5px 10px", fontSize: 12, fontWeight: 700 }}>
                {n} <span onClick={() => remove(n)} style={{ cursor: "pointer", marginLeft: 4 }}>×</span>
              </span>
            ))}
          </div>
        )}
        <div style={{ height: 6 }} />
        <label style={{ fontWeight: 700, fontSize: 13 }}>Note (optional)</label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} style={{ width: "100%", marginBottom: 12 }} />
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 11, borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, cursor: "pointer" }}>Cancel</button>
          <button onClick={save} disabled={busy || !picked.length} style={{ flex: 1, padding: 11, borderRadius: 10, border: "none", background: "var(--navy)", color: "#fff", fontWeight: 800, cursor: "pointer" }}>
            {busy ? "Sending..." : `Mention${picked.length > 1 ? ` (${picked.length})` : ""}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function ProjectForward({ rec, onClose, onSaved }) {
  const [users, setUsers] = useState([]);   // full objects, to read role/designation
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  /* a Specs project is handed only to a Specs person, a Sales project only to a
     Sales person — never mixed */
  const sideSpec = !!rec.isSpec;
  useEffect(() => { api.listUsers().then((d) => setUsers((d.users || []).filter((u) => u.status == 1))).catch(() => {}); }, []);
  const sideNames = (() => {
    const picked = users.filter((u) => sideSpec ? /spec/i.test(`${u.role || ""} ${u.designation || ""}`) : /sales/i.test(`${u.role || ""} ${u.designation || ""}`)).map((u) => u.name);
    return picked.length ? picked : users.map((u) => u.name);
  })();
  const save = async () => {
    if (!to) { alert("Select a person"); return; }
    setBusy(true);
    try {
      /* re-fetch the FULL record first — the list row trims heavy content
         (photos/contacts/items become "__heavy__"), so forwarding from the
         trimmed copy would wipe them. The handover must carry everything. */
      let base = rec;
      try { const d = await api.get("projectProjection", rec._id); base = { _id: d.record.id, ...d.record.data }; } catch {}
      const fwd = [...(base.forwards || []), { to, note, by: CU().name, at: new Date().toLocaleString("en-IN") }];
      /* handover: it moves to the new owner — Created By and the side's person
         field follow, so admin and the app read the new owner. The full forwards
         trail + all remarks travel with the record. */
      const sideField = base.isSpec ? { specPerson: to } : { salesPerson: to };
      await api.update("projectProjection", base._id, { ...base, ...sideField, createdBy: to, forwards: fwd, forwardedTo: [to], forwardedBy: CU().name, forwardedAt: new Date().toISOString() });
      /* move the same side's person on any linked Sales⇄Spec mention records */
      try {
        for (const mod of ["salesToSpec", "specToSales"]) {
          const md = await api.list(mod, false).catch(() => ({ records: [] }));
          const linked = (md.records || []).map((r) => ({ _id: r.id, ...r.data })).filter((r) => r.projId === base._id);
          for (const lk of linked) await api.update(mod, lk._id, { ...lk, ...(base.isSpec ? { specPerson: to } : { salesPerson: to }) });
        }
      } catch {}
      try { await api.create("notification", { title: "Project Forwarded", message: `${CU().name} forwarded "${rec.projectName}"${note ? ": " + note : ""}`, to, link: "/app/m/projectProjection", at: new Date().toISOString() }); } catch {}
      onSaved();
    } catch (e) { alert(e.message); setBusy(false); }
  };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.55)", zIndex: 9999, display: "grid", placeItems: "center", padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, maxWidth: 400, width: "100%", padding: 18 }}>
        <h3 style={{ marginTop: 0 }}>Forward Project</h3>
        <label style={{ fontWeight: 800, fontSize: 13 }}>Forward to <span style={{ color: sideSpec ? "#7b1fa2" : "#2f4ad0", fontWeight: 700 }}>· {sideSpec ? "Specs persons only" : "Sales persons only"}</span></label>
        <SearchSelect value={to} onChange={setTo} options={sideNames} placeholder="Search person..." />
        <div style={{ height: 10 }} />
        <label style={{ fontWeight: 800, fontSize: 13 }}>Note (optional)</label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} style={{ width: "100%", marginBottom: 12 }} />
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 11, borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, cursor: "pointer" }}>Cancel</button>
          <button onClick={save} disabled={busy || !to} style={{ flex: 1, padding: 11, borderRadius: 10, border: "none", background: "var(--navy)", color: "#fff", fontWeight: 800, cursor: "pointer" }}>{busy ? "Sending..." : "Forward"}</button>
        </div>
      </div>
    </div>
  );
}

/* Resources & Links — everyone sees; tap a subject to open the link */
function FieldResources() {
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  useEffect(() => { api.list("resources", false).then((d) => setRows((d.records || []).map((r) => r.data))).catch(() => setRows([])); }, []);
  const icon = (t) => t === "Video" ? "▶️" : t === "Catalogue" ? "📚" : t === "PDF" ? "📄" : t === "Website" ? "🌐" : "🔗";
  const open = (link) => { let u = link || ""; if (u && !/^https?:\/\//i.test(u)) u = "https://" + u; window.open(u, "_blank"); };
  const filtered = (rows || []).filter((r) => !q.trim() || (r.subject || "").toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <ScreenHead title="Resources & Links" />
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        <div style={{ position: "relative", marginBottom: 12 }}>
          <Search size={15} color="var(--muted)" style={{ position: "absolute", left: 11, top: 11 }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" style={{ width: "100%", padding: "9px 12px 9px 33px", borderRadius: 11, border: "1.5px solid #d7dcef", fontSize: 13, background: "#fff" }} />
        </div>
        {rows === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : filtered.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--muted)", padding: 30, fontSize: 13 }}>No resources yet.</div>
        ) : filtered.map((r, i) => (
          <div key={i} onClick={() => open(r.link)} style={{ display: "flex", alignItems: "center", gap: 12, background: "#fff", borderRadius: 12, padding: "13px 14px", marginBottom: 8, boxShadow: "var(--shadow)", cursor: "pointer" }}>
            <span style={{ fontSize: 22 }}>{icon(r.linkType)}</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{r.subject}</div>
              <div style={{ fontSize: 11.5, color: "var(--muted)" }}>{r.linkType}</div>
            </div>
            <ChevronRight size={18} color="var(--muted)" />
          </div>
        ))}
      </div>
    </>
  );
}

/* Support & Help — where someone goes when the app is not behaving.

   A ticket raised here is the same Developer Support record the admin panel
   lists, so it lands in one place and is mailed out at the same time. The
   person also sees the tickets they have raised before, with where each one
   stands, which saves asking whether it was received. */
function FieldHelp() {
  const [subject, setSubject] = useState("");
  const [priority, setPriority] = useState("Medium");
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);     // the ticket number once it is sent
  const [mine, setMine] = useState(null);
  /* screenshots — a picture of the problem says more than describing it */
  const [shots, setShots] = useState([]);
  const [upBusy, setUpBusy] = useState(false);
  /* Opening a screenshot used to hand it to the phone's browser, which threw
     the person out of the app and into Chrome on a bare link. It opens here
     instead, over the screen they are already on. */
  const [shotView, setShotView] = useState(null);

  /* Attaching a screenshot.

     The first version filed it under a "ticket" folder and read the reply for
     one field name only, so when nothing came back the picture just never
     appeared and said nothing about why. Two things are different here. It is
     filed under "general", the name the upload endpoint has accepted for every
     other attachment in the app, rather than a new one it may not know. And
     when no picture comes back, it now says so, with whatever the server
     reported — so a failure is visible instead of silent. */
  const addShot = async (file) => {
    if (!file) return;
    if (shots.length >= 3) { alert("You can attach up to 3 screenshots."); return; }
    setUpBusy(true);
    try {
      let url = "";
      try {
        /* Filed under "general", the folder every other attachment in the app
           uses. The first version invented a "ticket" folder, which the upload
           endpoint may not know, and read the reply for a single field name. */
        const u = (await api.uploadCompressed(file, "general")) || {};
        url = u.url || u.path || u.file || u.src || u.location || "";
      } catch { /* fall through to carrying the picture in the ticket itself */ }

      /* If the upload did not come back with a picture, the screenshot travels
         inside the ticket instead of as a file on the server. A screenshot is
         mostly flat colour and text, so shrunk it is small enough to carry this
         way, and it means raising a ticket never fails just because the upload
         endpoint would not take it. */
      if (!url) {
        const { compressImage } = await import("../lib/api.js");
        const small = await compressImage(file, 900, 0.6).catch(() => null);
        url = await new Promise((resolve) => {
          const r = new FileReader();
          r.onloadend = () => resolve(typeof r.result === "string" ? r.result : "");
          r.onerror = () => resolve("");
          r.readAsDataURL(small || file);
        });
      }

      if (url) setShots((s) => [...s, url]);
      else alert("That screenshot could not be read. Please try picking it again.");
    } catch (e) {
      alert("Could not attach the screenshot: " + (e && e.message ? e.message : e));
    }
    setUpBusy(false);
  };

  const loadMine = () => {
    const me = (CU().name || "").toLowerCase();
    api.list("tickets", true)
      .then((d) => setMine((d.records || [])
        .map((r) => ({ _id: r.id, ...r.data }))
        .filter((t) => !me || String(t.createdBy || "").toLowerCase() === me)
        .reverse()))
      .catch(() => setMine([]));
  };
  useEffect(loadMine, []);
  useAppRefresh(loadMine);

  const submit = async () => {
    if (!subject.trim()) { alert("Please write what the problem is."); return; }
    setBusy(true);
    const me = CU();
    const row = {
      subject: subject.trim(),
      priority,
      desc: desc.trim(),
      status: "Pending",
      createdBy: me.name || "",
      createdAt: new Date().toLocaleString("en-IN"),
      raisedFrom: "Mobile App",
      mobile: me.mobile || me.phone || "",
      city: me.city || "",
      shots,
      photo: shots[0] || "",
    };
    try {
      /* the server gives out the ticket number, so it is the same series the
         admin panel shows and no two tickets can share one */
      const res = await api.create("tickets", row);
      row.id = res && res.ref ? res.ref : "";
      /* the same two places the admin panel sends them: an email, and a
         notification so it is noticed without anyone watching the inbox */
      try {
        await api.sendMail({
          to: "technology@eurobondacp.com",
          html: true,
          subject: `App Support Ticket ${row.id || ""} — ${row.subject}`,
          body: `<h3>New GK - Developer Support Ticket (from the mobile app)</h3>
            <p><b>Ticket Id:</b> ${row.id || "-"}</p>
            <p><b>Raised By:</b> ${row.createdBy || "-"} ${row.mobile ? "(" + row.mobile + ")" : ""}</p>
            <p><b>City:</b> ${row.city || "-"}</p>
            <p><b>Subject:</b> ${row.subject}</p>
            <p><b>Priority:</b> ${row.priority}</p>
            <p><b>Description:</b><br>${(row.desc || "-").replace(/\n/g, "<br>")}</p>
            ${(() => {
              if (!shots.length) return "";
              /* only a real link can be followed from an inbox; a screenshot
                 carried inside the ticket is viewed in the panel */
              const links = shots.filter((u) => /^https?:\/\//i.test(u));
              if (links.length === shots.length) {
                return `<p><b>Screenshots:</b><br>${links.map((u, i) => `<a href="${u}">Screenshot ${i + 1}</a>`).join(" &nbsp; ")}</p>`;
              }
              return `<p><b>Screenshots:</b> ${shots.length} attached — open the ticket in GK - Developer Support to view them.`
                + (links.length ? `<br>${links.map((u, i) => `<a href="${u}">Screenshot ${i + 1}</a>`).join(" &nbsp; ")}` : "")
                + `</p>`;
            })()}
            <p><b>Created At:</b> ${row.createdAt}</p>
            <hr><p>Eurobond CRM — GK - Developer Support</p>`,
        });
      } catch {}
      try {
        await api.create("notification", {
          title: "🛠 New Support Ticket",
          message: `${row.createdBy}: ${row.subject}`,
          forRole: "Admin",
          link: "/admin/support/tickets",
          at: new Date().toISOString(),
        });
      } catch {}
      setSubject(""); setDesc(""); setPriority("Medium"); setShots([]);
      setSent(row.id || "sent");
      loadMine();
    } catch (e) {
      alert("Could not send: " + (e && e.message ? e.message : e));
    }
    setBusy(false);
  };

  const statusColor = (s) => /complete|close/i.test(s) ? "#1f9d55" : /assign/i.test(s) ? "#2f6fed" : "#c99400";

  return (
    <>
      <ScreenHead title="Support & Help" />
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        <div style={{ background: "linear-gradient(135deg,#4b5cf0,#7b5cf0)", color: "#fff", borderRadius: 16, padding: "18px 16px", marginBottom: 14 }}>
          <LifeBuoy size={26} style={{ opacity: 0.9 }} />
          <div style={{ fontFamily: "Bricolage Grotesque", fontWeight: 800, fontSize: 17, marginTop: 8 }}>Need help?</div>
          <div style={{ fontSize: 12.5, opacity: 0.9, marginTop: 4, lineHeight: 1.5 }}>
            Something not working, or an idea to make the app better? Raise a ticket here and it reaches the developer directly.
          </div>
        </div>

        {sent && (
          <div style={{ background: "#e8f7ee", border: "1px solid #b7e3c7", color: "#1a6b3c", borderRadius: 12, padding: "12px 14px", marginBottom: 12, fontSize: 13, fontWeight: 700 }}>
            ✅ Ticket sent{sent !== "sent" ? <> — <b>{sent}</b></> : ""}. You will be contacted on {CU().mobile || CU().phone || "your registered number"}.
          </div>
        )}

        <div style={{ background: "#fff", borderRadius: 14, padding: 14, boxShadow: "var(--shadow)", marginBottom: 16 }}>
          <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 10, fontFamily: "Bricolage Grotesque" }}>Raise a Ticket</div>
          <label style={{ fontWeight: 800, fontSize: 12.5 }}>Subject <b style={{ color: "var(--red)" }}>*</b></label>
          <input value={subject} onChange={(e) => { setSubject(e.target.value); setSent(false); }}
            placeholder="e.g. Attendance not starting"
            style={{ width: "100%", padding: "12px", borderRadius: 11, border: "1.5px solid #d7dcef", fontSize: 14, marginTop: 5, marginBottom: 11, background: "#fff" }} />
          <label style={{ fontWeight: 800, fontSize: 12.5 }}>Priority</label>
          <div style={{ display: "flex", gap: 8, margin: "7px 0 11px" }}>
            {["Low", "Medium", "High"].map((p) => (
              <button key={p} onClick={() => setPriority(p)}
                style={{ flex: 1, padding: "9px 0", borderRadius: 10, fontWeight: 800, fontSize: 12.5, cursor: "pointer",
                  border: priority === p ? "1.5px solid var(--accent)" : "1.5px solid #d7dcef",
                  background: priority === p ? "var(--accent-soft)" : "#fff",
                  color: priority === p ? "var(--accent)" : "var(--muted)" }}>{p}</button>
            ))}
          </div>
          <label style={{ fontWeight: 800, fontSize: 12.5 }}>Description</label>
          <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={4}
            placeholder="What happened, and on which screen?"
            style={{ width: "100%", padding: "12px", borderRadius: 11, border: "1.5px solid #d7dcef", fontSize: 14, marginTop: 5, marginBottom: 12, background: "#fff", resize: "vertical" }} />

          <label style={{ fontWeight: 800, fontSize: 12.5 }}>Screenshots <span style={{ color: "var(--muted)", fontWeight: 700 }}>(up to 3)</span></label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "8px 0 12px" }}>
            {shots.map((u, i) => (
              <div key={i} style={{ position: "relative" }}>
                <img src={u} alt={`Screenshot ${i + 1}`} onClick={() => setShotView(u)}
                  style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 10, border: "1.5px solid #d7dcef", cursor: "pointer" }} />
                <button onClick={() => setShots((s) => s.filter((_, k) => k !== i))} aria-label="Remove"
                  style={{ position: "absolute", top: -6, right: -6, width: 22, height: 22, borderRadius: "50%", border: "none", background: "#d64545", color: "#fff", fontSize: 13, lineHeight: 1, cursor: "pointer", fontWeight: 800 }}>×</button>
              </div>
            ))}
            {shots.length < 3 && (
              <label style={{ width: 72, height: 72, borderRadius: 10, border: "1.5px dashed #b9c2e0", display: "grid", placeItems: "center", cursor: "pointer", color: "var(--muted)", fontSize: 11, fontWeight: 700, textAlign: "center", background: "#fff" }}>
                {upBusy ? "…" : <><Camera size={18} /><div>Add</div></>}
                <input type="file" accept="image/*" hidden disabled={upBusy}
                  /* The input is only cleared once the picture has been read.
                     Clearing it straight away — which is what this did — throws
                     away the phone's handle on the file while it is still being
                     read, so the attachment quietly came to nothing. The input
                     still has to be cleared afterwards, or picking the same
                     screenshot twice raises no event at all. */
                  onChange={async (e) => {
                    const input = e.target;
                    const file = input.files && input.files[0];
                    await addShot(file);
                    try { input.value = ""; } catch {}
                  }} />
              </label>
            )}
          </div>

          <button className="f-submit" style={{ width: "100%" }} disabled={busy || upBusy} onClick={submit}>
            <Send size={15} style={{ verticalAlign: -2, marginRight: 6 }} />{busy ? "Sending…" : "Send Ticket"}
          </button>
        </div>

        <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 8, fontFamily: "Bricolage Grotesque" }}>My Tickets</div>
        {mine === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : mine.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--muted)", padding: 24, fontSize: 13 }}>You have not raised any tickets.</div>
        ) : mine.slice(0, 20).map((t, i) => (
          <div key={i} style={{ background: "#fff", borderRadius: 12, padding: "12px 14px", marginBottom: 8, boxShadow: "var(--shadow)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, flex: 1 }}>{t.subject}</div>
              <span style={{ color: statusColor(t.status), fontWeight: 800, fontSize: 11.5, whiteSpace: "nowrap" }}>{t.status || "Pending"}</span>
            </div>
            <div style={{ color: "var(--muted)", fontSize: 11.5, marginTop: 4 }}>
              {t.id ? t.id + " · " : ""}{t.priority || "Medium"} · {t.createdAt || ""}
            </div>
            {t.desc && <div style={{ fontSize: 12.5, marginTop: 6, color: "#475569", lineHeight: 1.5 }}>{t.desc}</div>}
            {Array.isArray(t.shots) && t.shots.length > 0 && (
              <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                {t.shots.map((u, k) => (
                  <img key={k} src={u} alt={`Screenshot ${k + 1}`} onClick={() => setShotView(u)}
                    style={{ width: 54, height: 54, objectFit: "cover", borderRadius: 8, border: "1px solid #e2e8f5", cursor: "pointer" }} />
                ))}
              </div>
            )}
            {t.remark && <div style={{ fontSize: 12.5, marginTop: 6, background: "#f4f6ff", borderRadius: 9, padding: "8px 10px" }}><b>Reply:</b> {t.remark}</div>}
          </div>
        ))}

        <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 11.5, fontWeight: 700, marginTop: 20, lineHeight: 1.7 }}>
          <div style={{ fontSize: 12.5, color: "var(--navy)", fontWeight: 700 }}>
            Designed &amp; Developed by <b style={{ fontWeight: 900 }}>Karthik G</b>
          </div>
          <div>Eurobond CRM v{__APP_VERSION__}</div>
        </div>
      </div>

      {shotView && (
        <div onClick={() => setShotView(null)}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.92)", zIndex: 9500, display: "grid", placeItems: "center", padding: 16 }}>
          <button onClick={() => setShotView(null)} aria-label="Close"
            style={{ position: "absolute", top: "calc(14px + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))", right: 16, width: 40, height: 40, borderRadius: "50%", background: "rgba(255,255,255,.15)", border: "none", color: "#fff", fontSize: 22, cursor: "pointer" }}>×</button>
          <img src={shotView} alt="Screenshot" onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: "100%", maxHeight: "88vh", borderRadius: 8 }} />
        </div>
      )}
    </>
  );
}

function FieldProjectNew() {
  const nav = useNavigate();
  /* projects already saved against this person's customers — picking one fills
     the customer details in so nothing has to be retyped */
  const [myProjects, setMyProjects] = useState([]);
  const [projCust, setProjCust] = useState({});
  useEffect(() => {
    api.customers("", true).then((d) => {
      const names = [];
      const map = {};
      (d.customers || []).forEach((c) => {
        const list = Array.isArray(c.projects) && c.projects.length
          ? c.projects
          : String(c.projectName || "").split(",").map((x) => x.trim()).filter(Boolean);
        list.forEach((p2) => { if (p2 && !names.includes(p2)) { names.push(p2); map[p2] = c; } });
      });
      setMyProjects(names.sort());
      setProjCust(map);
    }).catch(() => {});
  }, []);
  const isSpec = `${CU().role || ""} ${CU().designation || ""}`.toLowerCase().includes("spec");
  const edRef = useRef(undefined);
  if (edRef.current === undefined) { edRef.current = PROJ_EDIT.data || null; PROJ_EDIT.data = null; }
  const ed = edRef.current;

  const [f, setF] = useState(ed || {
    visitDate: "", projectName: "", projectType: "", city: "",
    approvalStatus: "In Process", expectedMonth: "", specPerson: "", helpNeeded: "", photo: "",
    category: "", categoryFirm: "", salesPerson: "",
  });
  const [contacts, setContacts] = useState(ed?.contacts?.length ? ed.contacts : [{ category: "", firmName: "", people: [{ person: "", designation: "", number: "", email: "" }] }]);
  const setContact = (ci, k, v) => setContacts((cs) => cs.map((c, j) => j === ci ? { ...c, [k]: v } : c));
  const setPerson = (ci, pi, k, v) => setContacts((cs) => cs.map((c, j) => j === ci ? { ...c, people: c.people.map((p, m) => m === pi ? { ...p, [k]: v } : p) } : c));
  const CONTACT_CATS = ["Architect", "Builder", "Fabricator", "Contractor", "Facade Consultant", "End User"];
  const [rows, setRows] = useState(ed?.items?.length ? ed.items : [{ grade: "", colour: "", colourCode: "", qty: "" }]);
  const [gradeNames, setGradeNames] = useState([]);
  const [colourMap, setColourMap] = useState({});
  const [specPersons, setSpecPersons] = useState([]);
  const [salesPersons, setSalesPersons] = useState([]);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.productNames && api.productNames().then((d) => setGradeNames(d.names || [])).catch(() => {});
    api.listUsers().then((d) => {
      const us = (d.users || []).filter((u) => u.status == 1);
      setSpecPersons(us.filter((u) => `${u.role || ""} ${u.designation || ""}`.toLowerCase().includes("spec")).map((u) => u.name));
      setSalesPersons(us.filter((u) => `${u.role || ""} ${u.designation || ""}`.toLowerCase().includes("sales")).map((u) => u.name));
    }).catch(() => {});
  }, []);
  const loadColours = async (name) => { if (!name || colourMap[name]) return; try { const d = await api.productsByName(name); setColourMap((m) => ({ ...m, [name]: d.rows || [] })); } catch {} };
  useEffect(() => { rows.forEach((r) => r.grade && loadColours(r.grade)); /* eslint-disable-next-line */ }, [gradeNames.length]);

  const inp = { width: "100%", marginBottom: 12 };
  const setRow = (i, k, v) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const CATS = ["Architect", "Consultant", "Builder", "Contractor", "Facade Consultant", "Govt", "Petroleum", "NA", "Agency", "Vendor", "Corporate"];

  /* A quick double tap used to fire two saves before the button disabled
     itself, leaving two copies — delete one in admin and the other looked like
     it had "come back". The ref blocks the second tap immediately. */
  const savingRef = useRef(false);
  const save = async () => {
    if (!f.visitDate) { alert("Visit Date required"); return; }
    if (!String(f.projectName || "").trim()) { alert("Project Name required"); return; }
    if (!String(f.projectType || "").trim()) { alert("Project Type required"); return; }
    if (!String(f.address || "").trim()) { alert("Address required"); return; }
    /* a contact block with a category but no firm name is of no use to anyone
       downstream, so it is not allowed through */
    const noFirm = contacts.find((c) => String(c.category || "").trim() && !String(c.firmName || "").trim());
    if (noFirm) { alert(`Firm Name is required for the ${noFirm.category} contact.`); return; }
    if (savingRef.current) return;
    savingRef.current = true;
    setBusy(true);
    try {
      const payload = {
        ...f, contacts, items: rows, createdBy: CU().name, isSpec,
        status: "Open", createdAt: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
      };
      let r;
      if (ed && ed._id) {
        /* EDIT mode — update the existing project, don't create a duplicate */
        await api.update("projectProjection", ed._id, { ...ed, ...payload });
        r = { id: ed._id };
        setOk(true); setTimeout(() => nav("/app/m/projectProjection"), 900);
        return;
      }
      r = await api.create("projectProjection", payload);
      const projId = r.id;
      /* Route it to each person mentioned, one record each.

         The form lets you name several specification people and keeps them as
         one piece of text — "Ramesh, Suresh". That whole string was written into
         a single record as the spec person, and every screen looks for a record
         whose spec person IS that person, so "Ramesh, Suresh" matched neither of
         them and the project reached nobody. Tagging someone afterwards worked
         because that dropdown takes one name. The list is split here and each
         person gets their own record and their own notification. */
      const namesOf = (v) => String(v || "").split(",").map((x) => x.trim()).filter(Boolean);
      const stamp = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
      const shared = {
        projId, projectName: f.projectName, items: rows, contacts, city: f.city,
        projectType: f.projectType, expectedMonth: f.expectedMonth,
        helpNeeded: f.helpNeeded, photo: f.photo,
        ...(Array.isArray(f.photos) && f.photos.length ? { photos: f.photos } : {}),
        status: "Pending", createdBy: CU().name, createdAt: stamp,
      };
      if (!isSpec) {
        for (const who of namesOf(f.specPerson)) {
          await api.create("salesToSpec", { ...shared, salesPerson: CU().name, specPerson: who });
          try { await api.create("notification", { title: "New Project for Specs", message: `${CU().name} sent project "${f.projectName}"`, to: who, link: "/app/m/salesToSpec", at: new Date().toISOString() }); } catch {}
        }
      } else {
        for (const who of namesOf(f.salesPerson)) {
          await api.create("specToSales", {
            ...shared, specPerson: CU().name, salesPerson: who,
            category: f.category, categoryFirm: f.categoryFirm,
          });
          try { await api.create("notification", { title: "New Project from Specs", message: `${CU().name} sent project "${f.projectName}"`, to: who, link: "/app/m/specToSales", at: new Date().toISOString() }); } catch {}
        }
      }
      setOk(true); setTimeout(() => nav("/app/m/projectProjection"), 900);
    } catch (e) { alert(e.message); setBusy(false); savingRef.current = false; }
  };

  /* the project's position, taken once when the form opens and again whenever
     the button below is pressed */
  const [projLocBusy, setProjLocBusy] = useState(false);
  /* reading and shrinking a few files takes a moment — say so, or it looks
     like nothing happened */
  const [attBusy, setAttBusy] = useState(false);
  const captureProjectAddress = async () => {
    if (!navigator.geolocation) { alert("Location is not available on this device."); return; }
    setProjLocBusy(true);
    let pos;
    try { pos = await getBestPosition({ timeout: 15000, wantAccuracy: 30 }); }
    catch { setProjLocBusy(false); return; }
    const la = pos.coords.latitude, ln = pos.coords.longitude, acc = Math.round(pos.coords.accuracy || 0);
    setF((x) => ({ ...x, lat: la, lng: ln, accuracy: acc }));
    try {
      const addr = await placeName(la, ln);
      if (addr && addr !== "—") setF((x) => ({ ...x, address: addr, city: x.city || addr }));
    } catch {}
    setProjLocBusy(false);
  };
  useEffect(() => { if (!ed && !f.address) captureProjectAddress(); /* eslint-disable-next-line */ }, []);

  return (
    <>
      <ScreenHead title={ed ? "Edit Project Projection" : "Add Project Projection"} />
      <div className="f-form">
        <label>Visit Date <b>*</b></label>
        <input type="date" value={f.visitDate} onChange={(e) => set("visitDate", e.target.value)} style={inp} />

        {/* specs-only extra columns */}
        {isSpec && (<>
          <label>Category</label>
          <select value={f.category} onChange={(e) => set("category", e.target.value)} style={inp}>
            <option value="">Select…</option>{CATS.map((c) => <option key={c}>{c}</option>)}
          </select>
          <label>Category Firm Name</label>
          <input value={f.categoryFirm} onChange={(e) => set("categoryFirm", e.target.value)} style={inp} />
        </>)}

        <label>Project Name <b>*</b></label>
        {/* pick one of the projects already saved against your customers, or type a new one */}
        <select value={myProjects.includes(f.projectName) ? f.projectName : ""}
          onChange={(e) => {
            const v = e.target.value;
            if (!v) { set("projectName", ""); return; }
            const c = projCust[v];
            setF((x) => ({
              ...x, projectName: v,
              city: c?.place || c?.city || x.city,
              category: c?.category || x.category,
              categoryFirm: c?.name || x.categoryFirm,
            }));
            /* contacts live in their own state and use a different shape, which is
               why they were not being filled in before */
            if (c && Array.isArray(c.contacts) && c.contacts.length) {
              setContacts([{
                category: c.category || "",
                firmName: c.name || "",
                people: c.contacts.map((p3) => ({
                  person: p3.name || "",
                  number: p3.mobile || p3.whatsapp || "",
                  email: p3.email || "",
                })),
              }]);
            } else if (c) {
              setContacts([{
                category: c.category || "", firmName: c.name || "",
                people: [{ person: c.contactName || "", number: c.mobile || "", email: c.email || "" }],
              }]);
            }
          }} style={inp}>
          <option value="">— Select from my customers —</option>
          {myProjects.map((p2) => <option key={p2}>{p2}</option>)}
        </select>
        <input value={f.projectName} onChange={(e) => set("projectName", e.target.value)}
          placeholder="…or type a project name" style={inp} />

        <label>Project Type <b>*</b></label>
        <select value={f.projectType} onChange={(e) => set("projectType", e.target.value)} style={inp}>
          <option value="">Select…</option>{PROJ_TYPES.map((t) => <option key={t}>{t}</option>)}
        </select>

        {/* Where the project is. It was a city typed by hand, which is no use for
            finding what is near you — a position is taken as well, so the
            project turns up under Near By Projects for whoever is standing
            there. The line can still be corrected by hand. */}
        <label>Address (auto — current location) <b>*</b></label>
        <div style={{ ...inp, background: "#f1f4fb", border: "1.5px solid #d7dcef", borderRadius: 10,
          padding: "10px 12px", fontSize: 13, color: projLocBusy ? "var(--muted)" : "#33406b", minHeight: 42 }}>
          {projLocBusy ? "📍 Getting your location…" : (f.address ? `📍 ${f.address}` : "⚠️ Location unavailable — turn on GPS")}
        </div>
        {(f.lat || f.lng) ? (
          <div style={{ fontSize: 11.5, color: "var(--muted)", margin: "4px 2px 8px", fontWeight: 600 }}>
            🧭 {Number(f.lat).toFixed(6)}, {Number(f.lng).toFixed(6)}{f.accuracy ? ` · ±${f.accuracy} m` : ""}
          </div>
        ) : null}
        <input value={f.address || ""} onChange={(e) => set("address", e.target.value)}
          placeholder="Type or correct the address" style={{ ...inp, marginBottom: 8 }} />
        <button type="button" onClick={captureProjectAddress} disabled={projLocBusy}
          style={{ width: "100%", marginBottom: 12, padding: "9px 0", borderRadius: 10, border: "1.5px solid var(--navy)",
            background: "#fff", color: "var(--navy)", fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}>
          {projLocBusy ? "Updating…" : "📍 Update address to my current location"}
        </button>

        {/* contact details — multiple category blocks; each has firm + multiple person/number/email */}
        <div style={{ fontWeight: 800, fontSize: 13, margin: "10px 0 8px", color: "var(--navy)" }}>Contact Details</div>
        {contacts.map((c, ci) => (
          <div key={ci} style={{ background: "#f4f6fc", borderRadius: 12, padding: 12, marginBottom: 10, border: "1px solid #e3e8f5" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontWeight: 800, fontSize: 12, color: "var(--muted)" }}>Contact {ci + 1}</span>
              {contacts.length > 1 && <button onClick={() => setContacts((cs) => cs.filter((_, j) => j !== ci))} style={{ background: "#fdecec", color: "#c03636", border: "none", borderRadius: 7, padding: "4px 10px", fontWeight: 700, fontSize: 11, cursor: "pointer" }}>Remove</button>}
            </div>
            <label>Category</label>
            <select value={c.category} onChange={(e) => setContact(ci, "category", e.target.value)} style={{ width: "100%", marginBottom: 8 }}>
              <option value="">Select…</option>{CONTACT_CATS.map((x) => <option key={x}>{x}</option>)}
            </select>
            {c.category && (<>
              {/* A contact with a category but no firm cannot be matched to
                  anything later, and such rows were being saved — so it is
                  required once a category is chosen, and marked while empty. */}
              <label style={{ color: !String(c.firmName || "").trim() ? "#c0392b" : undefined }}>
                Firm Name <b style={{ color: "#c0392b" }}>*</b>
              </label>
              <input value={c.firmName} onChange={(e) => setContact(ci, "firmName", e.target.value)}
                style={{ width: "100%", marginBottom: 8, ...(String(c.firmName || "").trim() ? {} : { borderColor: "#e5484d", background: "#fff6f6" }) }} />
              {c.people.map((p, pi) => (
                <div key={pi} style={{ background: "#fff", borderRadius: 9, padding: 9, marginBottom: 8 }}>
                  {c.people.length > 1 && <div style={{ textAlign: "right" }}><button onClick={() => setContacts((cs) => cs.map((cc, j) => j === ci ? { ...cc, people: cc.people.filter((_, k) => k !== pi) } : cc))} style={{ background: "none", border: "none", color: "#c03636", fontWeight: 700, fontSize: 11, cursor: "pointer" }}>✕ remove person</button></div>}
                  <label>Contact Person</label>
                  <input value={p.person} onChange={(e) => setPerson(ci, pi, "person", e.target.value)} style={{ width: "100%", marginBottom: 6 }} />
                  <label>Designation</label>
                  <input value={p.designation || ""} onChange={(e) => setPerson(ci, pi, "designation", e.target.value)} placeholder="e.g. Project Manager" style={{ width: "100%", marginBottom: 6 }} />
                  <label>Contact Number</label>
                  <input inputMode="numeric" value={p.number} onChange={(e) => setPerson(ci, pi, "number", e.target.value)} style={{ width: "100%", marginBottom: 6 }} />
                  <label>Email ID</label>
                  <input value={p.email} onChange={(e) => setPerson(ci, pi, "email", e.target.value)} style={{ width: "100%" }} />
                </div>
              ))}
              <button onClick={() => setContacts((cs) => cs.map((cc, j) => j === ci ? { ...cc, people: [...cc.people, { person: "", designation: "", number: "", email: "" }] } : cc))} style={{ background: "#eef1ff", color: "var(--navy)", border: "none", borderRadius: 8, padding: "6px 12px", fontWeight: 700, fontSize: 11.5, cursor: "pointer" }}>+ Add Person</button>
            </>)}
          </div>
        ))}
        <button onClick={() => setContacts((cs) => [...cs, { category: "", firmName: "", people: [{ person: "", designation: "", number: "", email: "" }] }])} style={{ background: "var(--navy)", color: "#fff", border: "none", borderRadius: 9, padding: "8px 14px", fontWeight: 700, fontSize: 12.5, cursor: "pointer", marginBottom: 14 }}>+ Add Contact (another category)</button>

        <label>Approval Status</label>
        <select value={f.approvalStatus} onChange={(e) => set("approvalStatus", e.target.value)} style={inp}>
          <option>In Process</option><option>Approved</option>
        </select>

        {/* products (same source as quotation) */}
        <div style={{ fontWeight: 800, fontSize: 13, margin: "6px 0 8px", color: "var(--navy)" }}>Products</div>
        {rows.map((r, i) => (
          <div key={i} style={{ background: "#f7f9ff", borderRadius: 11, padding: 11, marginBottom: 10 }}>
            <label>Grade Name (Product)</label>
            <SearchSelect value={r.grade} onChange={(v) => { setRow(i, "grade", v); loadColours(v); }} options={gradeNames} placeholder="Search product…" />
            <div style={{ height: 8 }} />
            <label>Colour Code</label>
            <SearchSelect value={r.colourCode} onChange={(v) => setRow(i, "colourCode", v)} options={(colourMap[r.grade] || []).map((c) => c.colourCode || c.code || c.colour)} placeholder="Search colour…" disabled={!r.grade} />
            <div style={{ height: 8 }} />
            <label>QTY (Sq meter)</label>
            <input inputMode="numeric" value={r.qty} onChange={(e) => setRow(i, "qty", e.target.value.replace(/\D/g, ""))} style={{ width: "100%" }} />
            {rows.length > 1 && <button onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} style={{ marginTop: 8, background: "#fdecec", color: "#c03636", border: "none", borderRadius: 8, padding: "6px 12px", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>Remove</button>}
          </div>
        ))}
        <button onClick={() => setRows((rs) => [...rs, { grade: "", colour: "", colourCode: "", qty: "" }])} style={{ background: "#eef1ff", color: "var(--navy)", border: "none", borderRadius: 9, padding: "8px 14px", fontWeight: 700, fontSize: 12.5, cursor: "pointer", marginBottom: 14 }}>+ Add Product</button>

        <label>Expected by Month</label>
        <select value={f.expectedMonth} onChange={(e) => set("expectedMonth", e.target.value)} style={inp}>
          <option value="">Select…</option>{EXPECTED_MONTHS.map((m) => <option key={m}>{m}</option>)}
        </select>

        {/* mention person: sales -> spec person; specs -> sales person */}
        {!isSpec ? (<>
          <label>Specification Person(s) — you can add more than one</label>
          <select value="" onChange={(e) => {
            const v = e.target.value; if (!v) return;
            const cur = String(f.specPerson || "").split(",").map((x) => x.trim()).filter(Boolean);
            if (!cur.includes(v)) set("specPerson", [...cur, v].join(", "));
          }} style={inp}>
            <option value="">Add person…</option>
            {specPersons.filter((p) => !String(f.specPerson || "").includes(p)).map((p) => <option key={p}>{p}</option>)}
          </select>
          {String(f.specPerson || "").trim() ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
              {String(f.specPerson).split(",").map((x) => x.trim()).filter(Boolean).map((n) => (
                <span key={n} style={{ background: "#eef2ff", color: "#3949ab", borderRadius: 999, padding: "5px 10px", fontSize: 12, fontWeight: 700 }}>
                  {n} <span style={{ cursor: "pointer", marginLeft: 4 }} onClick={() => {
                    const left = String(f.specPerson).split(",").map((y) => y.trim()).filter((y) => y && y !== n);
                    set("specPerson", left.join(", "));
                  }}>×</span>
                </span>
              ))}
            </div>
          ) : null}
          <label>What specification help is needed?</label>
          <textarea value={f.helpNeeded} onChange={(e) => set("helpNeeded", e.target.value)} rows={3} style={inp} />
        </>) : (<>
          <label>Sales Person</label>
          <select value={f.salesPerson} onChange={(e) => set("salesPerson", e.target.value)} style={inp}>
            <option value="">Select…</option>{salesPersons.map((p) => <option key={p}>{p}</option>)}
          </select>
          <label>What work to be Done</label>
          <textarea value={f.helpNeeded} onChange={(e) => set("helpNeeded", e.target.value)} rows={3} style={inp} />
        </>)}

        {/* Several photos, not one.

            The picker took only the first file chosen and kept only that, so a
            project with four site photos could carry one. They are collected
            into a list; the first also stays in the single `photo` field, which
            is what the older screens read. */}
        <label>Attachments (optional) <span style={{ color: "var(--muted)", fontWeight: 600 }}>— up to 5 photos or PDFs</span></label>
        <input type="file" accept="image/*,application/pdf" multiple disabled={attBusy} style={inp}
          onChange={async (e) => {
            const picked = Array.from(e.target.files || []);
            e.target.value = "";
            if (!picked.length) return;
            const already = Array.isArray(f.photos) ? f.photos.length : (f.photo ? 1 : 0);
            const room = MAX_ATTACH - already;
            if (room <= 0) { alert(`You can attach up to ${MAX_ATTACH} files.`); return; }
            if (picked.length > room) alert(`Only ${room} more can be attached — the rest were left out.`);
            setAttBusy(true);
            /* UPLOAD each file and keep only its URL — never the file's bytes.
               Embedding photos/PDFs (base64) inside the record made one record
               several MB; a few of them and the row was too big to save whole,
               so it came back blank ("black"). A link is a few hundred bytes, so
               the record stays tiny no matter how many files are attached. */
            const urls = [];
            for (const file of picked.slice(0, room)) {
              const isPdf = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name || "");
              try {
                const small = isPdf ? file : await compressImageLazy(file);  // a photo is shrunk first
                const u = await api.uploadPhoto(small, "projectProjection");
                if (u && u.url) urls.push(u.url);
              } catch (err) { alert("Could not attach " + (file.name || "file") + ": " + (err.message || err)); }
            }
            setAttBusy(false);
            if (!urls.length) return;
            setF((x) => {
              const all = [...(Array.isArray(x.photos) ? x.photos : (x.photo ? [x.photo] : [])), ...urls].slice(0, MAX_ATTACH);
              return { ...x, photos: all, photo: all[0] };
            });
          }} />
        {attBusy && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: -6, marginBottom: 10, fontSize: 12.5, color: "var(--accent)", fontWeight: 700 }}>
            <span className="eb-spin" style={{ width: 13, height: 13, borderWidth: 2 }} /> Attaching…
          </div>
        )}
        {Array.isArray(f.photos) && f.photos.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: -4, marginBottom: 12 }}>
            {f.photos.map((u, i) => (
              <div key={i} style={{ position: "relative" }}>
                {isPdfUrl(u) ? (
                  <div onClick={() => openAppPhoto(u)}
                    style={{ width: 64, height: 64, borderRadius: 9, border: "1px solid #d7dcef", background: "#fdf2f2", color: "#c0392b", display: "grid", placeItems: "center", cursor: "pointer", fontSize: 11, fontWeight: 800 }}>
                    📄 PDF
                  </div>
                ) : (
                  <img src={u} alt={`Attachment ${i + 1}`} onClick={() => openAppPhoto(u)}
                    style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 9, border: "1px solid #d7dcef", cursor: "pointer" }} />
                )}
                <button type="button" aria-label="Remove"
                  onClick={() => setF((x) => {
                    const all = (x.photos || []).filter((_, k) => k !== i);
                    return { ...x, photos: all, photo: all[0] || "" };
                  })}
                  style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: "50%", border: "none", background: "#d64545", color: "#fff", fontSize: 12, lineHeight: 1, cursor: "pointer", fontWeight: 800 }}>×</button>
              </div>
            ))}
          </div>
        )}
        {f.photo && <img src={f.photo} alt="" style={{ width: 90, height: 90, objectFit: "cover", borderRadius: 10, marginBottom: 12 }} />}

        {ok && <div style={{ background: "#e8f7ee", color: "#1f9d55", borderRadius: 10, padding: "10px 12px", fontSize: 12.5, fontWeight: 700, margin: "12px 0" }}>✔ Project saved</div>}
        <button className="f-submit" style={{ width: "100%", marginTop: 10 }} disabled={busy || !f.projectName} onClick={save}>{busy ? "Saving…" : "Save Project"}</button>
      </div>
    </>
  );
}

/* ============================================================================
   TARGET & PERFORMANCE
   Admin target set chestaru; sales/spec person achievements add chestaru
   (date + project/customer + sq.feet + amount + invoice attach optional).
   Performance colors: 100%+ green · 60%+ amber · below red.
============================================================================ */
const pcColor = (pc) => (pc >= 100 ? "#1f9d55" : pc >= 60 ? "#e8a020" : "#d64545");

/* #boot — true once the app has fully loaded ONCE this session, so the logo
   loader shows only on a cold app open, never on back-navigation. Resets only
   on a full app reload. */
let homeBootedOnce = false;

/* Full-screen logo-only splash (nothing else — no top bar, nav, Chitra or any
   flash) shown while the app does its first load on a cold open. */
function BootSplash() {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 2147483600, background: "#0b1a3a", display: "grid", placeItems: "center" }}>
      <div style={{ background: "#fff", borderRadius: 20, padding: "18px 22px", boxShadow: "0 10px 30px rgba(0,0,0,.25)" }}>
        <img src={logoImg} alt="Eurobond" style={{ height: 52, display: "block" }} />
      </div>
    </div>
  );
}

/* Target period parsing — handles "Aug 2026", "Aug-26", "Mar-27", "2026" etc.
   (month name in any separator, 4-digit OR 2-digit year). */
const TGT_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const tgtMonthIdx = (p) => { const m = String(p || "").toLowerCase().match(/jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec/); return m ? TGT_MONTHS.indexOf(m[0]) : -1; };
const tgtYearOf = (p) => { const s = String(p || ""); let m = s.match(/\b(20\d{2})\b/); if (m) return m[1]; m = s.match(/[-/\s'"](\d{2})\b/); if (m) return "20" + m[1]; m = s.match(/(\d{2})\s*$/); if (m) return "20" + m[1]; return ""; };
const tgtQKey = (p) => { const mi = tgtMonthIdx(p), y = tgtYearOf(p); if (mi < 0 || !y) return ""; const q = Math.floor(((mi + 9) % 12) / 3); return `Q${q + 1} ${y}`; };

function FieldTarget() {
  const [targets, setTargets] = useState(null);
  const [filter, setFilter] = useState("Month");   // Month / Quarter / Year / All
  const isSpec = `${CU().role || ""} ${CU().designation || ""}`.toLowerCase().includes("spec");

  useEffect(() => {
    api.list("target", false)
      .then((t) => setTargets((t.records || []).map((r) => r.data).filter((x) => x.user === CU().name)))
      .catch(() => setTargets([]));
  }, []);

  return <TargetView targets={targets} filter={filter} setFilter={setFilter} isSpec={isSpec} title="My Target" />;
}

/* shared target view — used by the field user AND the HOD (per member) */
function TargetView({ targets, filter, setFilter, isSpec, title }) {
  /* Period parsing that accepts BOTH "Aug 2026" and "Aug-26" / "Mar-27" (2-digit
     year, any separator). Quarter is the financial quarter (Apr-Jun=Q1 ... Jan-Mar=Q4). */
  const monthIdx = tgtMonthIdx;
  const yearOf = tgtYearOf;
  const now = new Date();
  const curYear = String(now.getFullYear());
  const curQ = Math.floor(((now.getMonth() + 9) % 12) / 3); // FY quarter 0..3
  const qKeyOf = (p) => { const mi = monthIdx(p); const y = yearOf(p); if (mi < 0 || !y) return ""; const q = Math.floor(((mi + 9) % 12) / 3); return `Q${q + 1} ${y}`; };
  const monthSort = (a, b) => { const ya = yearOf(a), yb = yearOf(b); if (ya !== yb) return yb.localeCompare(ya); return monthIdx(b) - monthIdx(a); };

  const [pick, setPick] = useState(null);   // which month/quarter/year is being viewed (null = default/current)
  const periods = [...new Set((targets || []).map((t) => t.period).filter(Boolean))];
  const monthOpts = periods.filter((p) => monthIdx(p) >= 0).sort(monthSort);
  const quarterOpts = [...new Set(periods.map(qKeyOf).filter(Boolean))];
  const yearOpts = [...new Set(periods.map(yearOf).filter(Boolean))].sort().reverse();
  const opts = filter === "Month" ? monthOpts : filter === "Quarter" ? quarterOpts : filter === "Year" ? yearOpts : [];
  const defaultPick =
    filter === "Month" ? (monthOpts.find((p) => monthIdx(p) === now.getMonth() && yearOf(p) === curYear) || monthOpts[0]) :
    filter === "Quarter" ? (quarterOpts.find((q) => q === `Q${curQ + 1} ${curYear}`) || quarterOpts[0]) :
    filter === "Year" ? (yearOpts.includes(curYear) ? curYear : yearOpts[0]) : null;
  const sel = pick || defaultPick;

  const matches = (t) => {
    if (filter === "All") return true;
    if (!sel) return false;
    if (filter === "Month") return t.period === sel;
    if (filter === "Year") return yearOf(t.period) === sel;
    if (filter === "Quarter") return qKeyOf(t.period) === sel;
    return true;
  };

  const filtered = (targets || []).filter(matches);
  /* split by type so Sales (₹) and Specs (Sq.Mtr) don't mix */
  const sumFor = (type) => {
    const list = filtered.filter((t) => String(t.targetType || "").toLowerCase() === type);
    const tgt = list.reduce((s, t) => s + Number(t.target || 0), 0);
    const ach = list.reduce((s, t) => s + Number(t.achieved || 0), 0);
    const pc = tgt > 0 ? Math.round((ach / tgt) * 100) : 0;
    return { tgt, ach, pc, count: list.length };
  };
  const salesSum = sumFor("sales");
  const specsSum = sumFor("specs");
  const showSales = salesSum.count > 0 || !isSpec;
  const showSpecs = specsSum.count > 0 || isSpec;

  const Box = ({ label, value, color }) => (
    <div style={{ flex: 1, background: "#fff", borderRadius: 12, padding: "12px 8px", textAlign: "center", boxShadow: "var(--shadow)" }}>
      <div style={{ fontSize: 10.5, color: "var(--muted)", fontWeight: 700, textTransform: "uppercase", letterSpacing: .3 }}>{label}</div>
      <div style={{ fontSize: 16, fontWeight: 800, color: color || "var(--navy)", marginTop: 3 }}>{value}</div>
    </div>
  );

  const Summary = ({ s, unit }) => (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <Box label="Target" value={(unit === "₹" ? "₹" : "") + s.tgt.toLocaleString("en-IN") + (unit === "Sq.Mtr" ? " Sq.Mtr" : "")} />
        <Box label="Achieved" value={(unit === "₹" ? "₹" : "") + s.ach.toLocaleString("en-IN") + (unit === "Sq.Mtr" ? " Sq.Mtr" : "")} />
        <Box label="Achievement" value={s.pc + "%"} color={pcColor(s.pc)} />
      </div>
      <div className="bar"><i style={{ width: Math.min(100, s.pc) + "%", background: pcColor(s.pc) }} /></div>
    </div>
  );

  return (
    <>
      <ScreenHead title={title || "Target"} right={null} />
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        {/* filter chips */}
        <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
          {["Month", "Quarter", "Year", "All"].map((f) => (
            <button key={f} onClick={() => { setFilter(f); setPick(null); }} style={{ flex: 1, padding: "8px 0", borderRadius: 9, border: "none", fontWeight: 700, fontSize: 12.5, cursor: "pointer", background: filter === f ? "var(--navy)" : "#eef1ff", color: filter === f ? "#fff" : "var(--navy)" }}>{f}</button>
          ))}
        </div>
        {filter !== "All" && opts.length > 0 && (
          <select value={sel || ""} onChange={(e) => setPick(e.target.value)} style={{ width: "100%", marginBottom: 14, padding: "9px 11px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 13, fontWeight: 700, background: "#fff" }}>
            {opts.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}

        {targets === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : filtered.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--muted)", padding: 26, fontSize: 13 }}>
            <Target size={32} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div style={{ fontWeight: 700 }}>No targets for this {filter.toLowerCase()}</div>
          </div>
        ) : (
          <>
            {showSales && salesSum.count > 0 && (<><div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 8, color: "var(--navy)" }}>Sales (₹)</div><Summary s={salesSum} unit="₹" /></>)}
            {showSpecs && specsSum.count > 0 && (<><div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 8, color: "var(--navy)" }}>Specs (Sq.Mtr)</div><Summary s={specsSum} unit="Sq.Mtr" /></>)}

            {/* per-period breakdown */}
            <div style={{ fontWeight: 800, fontSize: 13, margin: "6px 0 8px", color: "var(--muted)" }}>Breakdown</div>
            {filtered.map((t, i) => {
              const isSalesT = String(t.targetType || "").toLowerCase() === "sales";
              const tgt = Number(t.target || 0), ach = Number(t.achieved || 0);
              const pc = tgt > 0 ? Math.round((ach / tgt) * 100) : 0;
              const u = isSalesT ? "₹" : "";
              return (
                <div key={i} className="card-3d" style={{ marginBottom: 10, borderLeft: `5px solid ${pcColor(pc)}`, background: "#fff", borderRadius: 12, padding: "11px 13px", boxShadow: "var(--shadow)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontWeight: 800, fontSize: 13 }}>{t.period} · {isSalesT ? "Sales" : "Specs"}</span>
                    <span style={{ background: pcColor(pc), color: "#fff", padding: "2px 9px", borderRadius: 8, fontSize: 12, fontWeight: 800 }}>{pc}%</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, fontWeight: 700, marginTop: 6 }}>
                    <span style={{ color: pcColor(pc) }}>{u}{ach.toLocaleString("en-IN")} / {u}{tgt.toLocaleString("en-IN")}{isSalesT ? "" : " Sq.Mtr"}</span>
                  </div>
                  <div className="bar"><i style={{ width: Math.min(100, pc) + "%", background: pcColor(pc) }} /></div>
                  {t.note && <small style={{ color: "var(--muted)" }}>{t.note}</small>}
                </div>
              );
            })}
          </>
        )}
      </div>
    </>
  );
}

function AddSaleEntry({ isSpec, onClose, onSaved }) {
  const [f, setF] = useState({ date: new Date().toISOString().slice(0, 10), project: "", sqft: "", amount: "" });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const inp = { width: "100%", marginBottom: 12 };
  return (
    <div className="f-sheet-mask" style={{ zIndex: 70 }} onClick={busy ? undefined : onClose}>
      <div className="f-sheet sheet-3d" onClick={(e) => e.stopPropagation()}>
        <div style={{ fontFamily: "Bricolage Grotesque", fontWeight: 800, fontSize: 16, marginBottom: 12 }}>Add {isSpec ? "Approval" : "Sale"} Entry</div>
        <label>Date <b>*</b></label>
        <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} style={inp} />
        <label>Project / Customer Name <b>*</b></label>
        <input value={f.project} onChange={(e) => setF({ ...f, project: e.target.value })} style={inp} />
        <label>Sq.Feet {isSpec ? "Approved" : "Sold"} <b>*</b></label>
        <input type="number" value={f.sqft} onChange={(e) => setF({ ...f, sqft: e.target.value })} style={inp} />
        {!isSpec && (<><label>Amount (₹)</label>
        <input type="number" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} style={inp} /></>)}
        <label>Invoice / Document (optional)</label>
        <input type="file" accept="image/*,.pdf" onChange={(e) => setFile(e.target.files[0])} style={{ marginBottom: 14 }} />
        <button className="f-submit" style={{ width: "100%", opacity: busy ? 0.6 : 1 }} disabled={busy || !f.project || !f.sqft}
          onClick={async () => {
            setBusy(true);
            try {
              let invoice = "";
              if (file) { const u = await api.uploadPhoto(file, "salesEntry"); invoice = u.url; }
              await api.create("salesEntry", {
                id: "SLE-" + String(Date.now()).slice(-4),
                ...f, invoice, entryType: isSpec ? "Specs" : "Sales",
                createdBy: CU().name,
                createdAt: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
              });
              onSaved();
            } catch (e) { alert(e.message); setBusy(false); }
          }}>
          {busy ? "Saving…" : "Save Entry"}
        </button>
      </div>
    </div>
  );
}

/* ---- HOD: Team Tracking (live location of team, today only, map + points) ---- */
/* Local, Outstation or ExStation, written the way it reads on a report.

   The line under a person's name used to be their home city and the area they
   were working — the city never changes and told nobody anything useful, while
   the one thing a manager wants to know at a glance, whether this is a local
   day or a tour, was not there at all. */
function visitLabel(t) {
  const v = String(t || "").replace(/[\s_-]/g, "").toLowerCase();
  if (v === "outstation") return { text: "Outstation", bg: "#fff1e6", fg: "#b2560d" };
  if (v === "exstation") return { text: "ExStation", bg: "#efe7fd", fg: "#5b3bb3" };
  if (v === "local") return { text: "Local", bg: "#e8f7ee", fg: "#1f7a44" };
  return v ? { text: String(t), bg: "#eef2ff", fg: "#3949ab" } : null;
}
function VisitTag({ type }) {
  const k = visitLabel(type);
  if (!k) return null;
  return (
    <span style={{ background: k.bg, color: k.fg, borderRadius: 6, padding: "1px 6px", fontSize: 10.5, fontWeight: 800, marginLeft: 6, whiteSpace: "nowrap" }}>
      {k.text}
    </span>
  );
}

function FieldTeamTracking() {
  const [sessions, setSessions] = useState(null);
  const [sel, setSel] = useState(null);        // selected session for map
  const [pts, setPts] = useState([]);
  const [hodAddr, setHodAddr] = useState({});
  /* one stop every five minutes; first and last always kept */
  const keepIdx = useMemo(() => {
    const tOf = (x) => (x && x.recorded_at ? Date.parse(String(x.recorded_at).replace(" ", "T")) : 0);
    const keep = [];
    let lastT = 0;
    pts.forEach((p, idx) => {
      const t = tOf(p);
      if (idx === 0 || idx === pts.length - 1 || !lastT || t - lastT >= 5 * 60 * 1000) { keep.push(idx); lastT = t; }
    });
    return keep;
  }, [pts]);
  /* The whole timeline's addresses, in parallel batches rather than one at a
     time — the same way the admin panel has always done it. Keyed to four
     decimal places so it matches the phone's own store of answers. */
  useEffect(() => {
    let stop = false;
    (async () => {
      /* only the stops actually drawn; the dense track underneath is not listed */
      const shown = (keepIdx || []).map((i) => pts[i]).filter(Boolean);
      await ebResolvePlaces(shown, (found) => { if (!stop) setHodAddr((m) => ({ ...m, ...found })); }, 150);
    })();
    return () => { stop = true; };
  }, [pts, keepIdx]);
  const mapRef = useRef(null);
  const mapObj = useRef(null);
  const teamLayerRef = useRef(null);
  const teamFitRef = useRef(false);
  const today = new Date().toISOString().slice(0, 10);

  const isHodFull = /^hod /i.test(CU().role || "");

  const load = () => {
    api.attList(today, today).then((d) => {
      const me = CU().name;
      let team = (d.sessions || []);
      if (isHodFull) {
        /* HOD → direct reports + sub-hod reports */
        api.listUsers().then((uu) => {
          const all = (uu.users || []);
          const subHods = all.filter((x) => x.manager === me && /^sub hod/i.test(x.role || "")).map((x) => x.name);
          setSessions(team.filter((s) => s.manager === me || subHods.includes(s.manager)));
        }).catch(() => setSessions(team.filter((s) => s.manager === me)));
      } else {
        /* Sub HOD → only direct team */
        setSessions(team.filter((s) => s.manager === me));
      }
    }).catch(() => setSessions([]));
  };
  useVisiblePoll(load, 60000);

  const [revs, setRevs] = useState([]);
  /* open a member's timeline points (LIST, no map) */
  const openTrack = async (s) => {
    setSel(s);
    setPts([]);
    setRevs([]);
    try {
      const d = await api.attTrack(s.id);
      setPts((d.points || []).map((p) => ({ lat: +p.lat, lng: +p.lng, accuracy: +p.accuracy || null, recorded_at: p.recorded_at, battery: p.battery, online: p.online, address: p.address })));
    } catch { setPts([]); }
    /* this member's located customer visits today — new customers and revisits
       alike, each tagged, exactly like the admin "Customer Visits" list. Read
       straight from the follow-up records (reliable, no aggregate). */
    try {
      const fd = await api.list("followup", false);
      const list = (fd.records || []).map((r) => ({ _id: r.id, ...r.data }))
        .filter((r) => (r.createdBy === s.name) && String(r.date || "").slice(0, 10) === today && r.lat && r.lng);
      setRevs(list);
    } catch { setRevs([]); }
  };

  /* the open member's points, re-read every 30s while the screen is on show */
  useVisiblePoll(async () => {
    if (!sel) return;
    try { const d = await api.attTrack(sel.id); setPts((d.points || []).map((p) => ({ lat: +p.lat, lng: +p.lng, accuracy: +p.accuracy || null, recorded_at: p.recorded_at, battery: p.battery, online: p.online, address: p.address }))); } catch {}
  }, 30000);

  /* Kilometres, measured the same way the admin panel measures them.

     trackDistanceKm drops the vague fixes a phone produces while somebody is
     standing still, so a morning in one office does not quietly add up to a
     few kilometres of travel. cumKm[i] is how far they had come by the time
     of point i, so each stop on the timeline can say it. */
  const cumKm = useMemo(() => {
    const out = {};
    /* only the stops the timeline actually draws — a day is six hundred odd
       fixes but a hundred-odd stops, and measuring from the start for every
       single fix would be six hundred passes over the whole track for rows
       nobody sees */
    keepIdx.forEach((i) => { out[i] = trackDistanceKm(pts.slice(0, i + 1)); });
    return out;
  }, [pts, keepIdx]);
  const totalKm = pts.length ? trackDistanceKm(pts) : 0;

  /* ---- Map for the open member: created when the timeline opens, destroyed on
     close. Map sits ABOVE the timeline list so the route is seen first, then the
     stop-by-stop timeline below it. ---- */
  useEffect(() => {
    if (!sel || !mapRef.current) return;
    teamFitRef.current = false;
    const m = L.map(mapRef.current, {
      attributionControl: true, preferCanvas: true, markerZoomAnimation: false,
      zoomSnap: 0.5, wheelPxPerZoomLevel: 120,
    }).setView([19.076, 72.8777], 12);
    m.attributionControl.setPrefix("Gonti");
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "© GK", maxZoom: 19, keepBuffer: 4, updateWhenIdle: true, updateWhenZooming: false,
    }).addTo(m);
    mapObj.current = m;
    teamLayerRef.current = L.layerGroup().addTo(m);
    setTimeout(() => m.invalidateSize(), 80);
    return () => { m.remove(); mapObj.current = null; teamLayerRef.current = null; };
  }, [sel && sel.id]);

  /* draw / refresh the route when points arrive (every ~30s poll); keep the
     user's zoom after the first fit so a poll doesn't jump the map */
  useEffect(() => {
    const m = mapObj.current, lg = teamLayerRef.current;
    if (!m || !lg) return;
    lg.clearLayers();
    const gp = pts.filter((p) => p.accuracy == null || p.accuracy <= 60).map((p) => [p.lat, p.lng]);
    if (!gp.length) return;
    const svgPin = (color) => `<div class="pin"><svg width="30" height="38" viewBox="0 0 24 32"><path d="M12 0C5.4 0 0 5.4 0 12c0 8.4 12 20 12 20s12-11.6 12-20C24 5.4 18.6 0 12 0z" fill="${color}"/><circle cx="12" cy="12" r="5" fill="#fff"/></svg></div>`;
    if (gp.length > 1) L.polyline(gp, { color: "#8854d0", weight: 5, opacity: 0.9 }).addTo(lg);
    /* purple travel dots on the same five-minute thinning the timeline uses */
    keepIdx.forEach((i) => {
      if (i === 0 || i === pts.length - 1) return;
      const p = pts[i]; if (!p) return;
      L.circleMarker([p.lat, p.lng], { radius: 5, color: "#fff", weight: 2, fillColor: "#7b2d8b", fillOpacity: 1 })
        .bindPopup(`Point ${i + 1}${p.recorded_at ? " · " + String(p.recorded_at).slice(11, 16) : ""}`).addTo(lg);
    });
    L.marker(gp[0], { icon: L.divIcon({ className: "", html: svgPin("#20bf6b"), iconSize: [34, 42], iconAnchor: [17, 42] }) }).bindPopup("Start").addTo(lg);
    const last = gp[gp.length - 1];
    const live = sel && sel.app_status === "Live";
    L.marker(last, {
      icon: live
        ? L.divIcon({ className: "", html: '<div class="gmaps-bluedot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] })
        : L.divIcon({ className: "", html: svgPin("#eb3b5a"), iconSize: [34, 42], iconAnchor: [17, 42] }),
    }).bindPopup(live ? "Live location" : "End").addTo(lg);
    if (!teamFitRef.current) {
      if (gp.length > 1) m.fitBounds(gp, { padding: [40, 40], maxZoom: 17 });
      else m.setView(gp[0], 16);
      teamFitRef.current = true;
    }
  }, [pts, keepIdx, sel && sel.id]);

  const statusColor = (s) => s === "Live" ? "#12a150" : (s === "GPS Off" || s === "App Closed") ? "#e08600" : "#8894a8";
  const gpsLabel = (s) => s === "Live" ? "GPS On" : s === "Completed" ? "Completed" : "GPS Off";

  if (sel) {
    return (
      <>
        <div className="f-screen-head">
          <button onClick={() => { setSel(null); setPts([]); }} style={{ background: "none", border: "none", cursor: "pointer", color: "inherit" }}><ChevronLeft size={22} /></button>
          <h2>{sel.name}</h2>
        </div>
        <div style={{ padding: "0 0 calc(110px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))" }}>
          {/* map first — the route on a map, then the timeline list below it */}
          <div className="map-box" ref={mapRef} style={{ marginTop: 6 }} />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 16px" }}>
            <div>
              <div style={{ fontWeight: 800 }}>{sel.name}</div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>
                {sel.visit_name || "Field"}<VisitTag type={sel.visit_type || "Local"} />
                <span style={{ marginLeft: 6, fontWeight: 800, color: "#1f3a68" }}>{totalKm.toFixed(2)} km</span>
              </div>
            </div>
            <span style={{ fontWeight: 800, fontSize: 12.5, color: statusColor(sel.app_status) }}>● {gpsLabel(sel.app_status)}</span>
          </div>
          <div style={{ padding: "4px 16px 12px" }}>
            {/* this member's located customer visits today — New / Revisit tagged */}
            {revs.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontWeight: 800, fontSize: 12.5, color: "#8854d0", margin: "2px 0 8px" }}>Customer Visits ({revs.length})</div>
                {revs.map((r, i) => (
                  <div key={i} style={{ borderLeft: "3px solid #8854d0", background: "#f7f4fd", borderRadius: 8, padding: "8px 11px", marginBottom: 6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
                      <span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}>
                        <span style={{ fontSize: 10, fontWeight: 800, color: "#8854d0", background: "#efe7fb", padding: "1px 7px", borderRadius: 6 }}>Visit {i + 1}</span>
                        {r.revisit
                          ? <span style={{ fontSize: 9.5, fontWeight: 800, color: "#8854d0", background: "#efe7fb", padding: "1px 7px", borderRadius: 6 }}>Revisit</span>
                          : <span style={{ fontSize: 9.5, fontWeight: 800, color: "#1f7a44", background: "#e4f7ea", padding: "1px 7px", borderRadius: 6 }}>New</span>}
                      </span>
                      <span style={{ fontSize: 12, fontWeight: 700 }}>{r.customer || r.partyName || "Customer"}</span>
                    </div>
                    {r.address && <div style={{ fontSize: 11, color: "var(--ink)", marginTop: 2 }}>{r.address}</div>}
                    {r.notes && <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>{r.notes}</div>}
                    <a href={`https://www.google.com/maps?q=${r.lat},${r.lng}`} target="_blank" rel="noreferrer"
                      style={{ fontSize: 11, color: "#2f4ad0", fontWeight: 700, marginTop: 3, display: "inline-block" }}>📍 View location</a>
                  </div>
                ))}
              </div>
            )}
            {/* points arrive every ~30 s now; the old "newest 100" cut the Start off */}
            <div style={{ fontWeight: 800, fontSize: 12.5, color: "var(--muted)", margin: "6px 0 8px" }}>
              Timeline ({keepIdx.length} stops · {pts.length} points · {totalKm.toFixed(2)} km)
            </div>
            {pts.length === 0 ? (
              <div style={{ textAlign: "center", color: "var(--muted)", padding: 20, fontSize: 13 }}>No location points yet today.</div>
            ) : keepIdx.slice().reverse().map((i, ri) => {
              const p = pts[i];
              const isStart = i === 0, isEnd = i === pts.length - 1;
              const label = isStart ? "Start" : isEnd ? (sel.app_status === "Live" ? "Live" : "End") : "Point " + (i + 1);
              return (
                <div key={ri} style={{ borderLeft: `3px solid ${isStart ? "#20bf6b" : isEnd ? (sel.app_status === "Live" ? "#2f6fed" : "#e8422e") : "#c5cae0"}`, background: "#fff", borderRadius: 8, padding: "8px 11px", marginBottom: 6, boxShadow: "var(--shadow)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 10.5, fontWeight: 800, color: "var(--muted)" }}>{label}</span>
                    <span style={{ fontSize: 10, color: "var(--muted)" }}>🔋 {p.battery != null ? p.battery + "%" : "NA"} {p.online === 1 || p.online === true ? "🟢" : ""}</span>
                  </div>
                  {(() => {
                    /* show the full address once captured; until then a skeleton
                       shimmer (never the "Finding address…" text) */
                    const addr = p.address || hodAddr[`${Number(p.lat).toFixed(4)},${Number(p.lng).toFixed(4)}`] || ebCachedPlace(p.lat, p.lng) || "";
                    return addr
                      ? <div style={{ fontSize: 11.5, color: "var(--ink)", marginTop: 2, fontWeight: 500 }}>{addr}</div>
                      : <div style={{ marginTop: 5, height: 11, width: "82%", borderRadius: 6, background: "#e8ecf5", animation: "pulse 1.2s ease-in-out infinite" }} />;
                  })()}
                  <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 1, display: "flex", justifyContent: "space-between" }}>
                    <span>{p.recorded_at ? String(p.recorded_at).slice(11, 16) : ""}</span>
                    {/* how far they had come by this stop */}
                    <span style={{ fontWeight: 800, color: "#1f3a68" }}>{(cumKm[i] || 0).toFixed(2)} km</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <ScreenHead title="Team Tracking" />
      <div style={{ padding: "8px 16px", fontSize: 12, color: "var(--muted)" }}>Live location of your team — today only.</div>
      <div className="f-list-pad">
        {sessions === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : sessions.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--muted)", padding: 30 }}>No team members have started tracking today.</div>
        ) : sessions.map((s) => (
          <div key={s.id} onClick={() => openTrack(s)} style={{ background: "#fff", borderRadius: 12, padding: "13px 15px", marginBottom: 9, boxShadow: "var(--shadow)", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ fontWeight: 800, fontSize: 14 }}>{s.name}</div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                {s.visit_name || "Field"}<VisitTag type={s.visit_type || "Local"} />
                {/* No KM here any more.

                    distance_km is only written when the day is closed, so a
                    running day read 0.00 on this card while the timeline
                    inside worked the real figure out from the points and said
                    3.48. Two numbers for the same day, and the wrong one first.
                    The timeline is where the distance is counted, so that is
                    the only place it is shown. */}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontWeight: 800, fontSize: 12, color: statusColor(s.app_status) }}>● {gpsLabel(s.app_status)}</div>
              <div style={{ fontSize: 11, color: "var(--accent)", fontWeight: 700, marginTop: 4 }}>View timeline →</div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---- HOD: Team Customers Tracking (which customers each team member added) ---- */
function FieldTeamCustomers() {
  const nav = useNavigate();
  const [data, setData] = useState(null);      // [{name, customers:[...]}]
  const [openMember, setOpenMember] = useState(null);
  /* the whole history, not only what was added today — "All" is where this
     opens, because an HOD looking at a person's customers wants the list, not
     this morning's slice of it */
  const [when, setWhen] = useState("all");
  const [viewOne, setViewOne] = useState(null);
  /* a person's customer list runs to hundreds once the old data is in, so it
     is searched and read a page at a time like every other list in the app */
  const [cq, setCq] = useState("");
  const [copying, setCopying] = useState("");
  /* a note from the HOD to the person who owns this customer */
  const [msgTo, setMsgTo] = useState(null);
  const [msgText, setMsgText] = useState("");
  const [msgBusy, setMsgBusy] = useState(false);
  const isHodFull = /^hod /i.test(CU().role || "");

  const dayKey = (v) => {
    const t = String(v || "").trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
    const d = new Date(t);
    if (isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const todayKey = dayKey(new Date());

  /* Take a team member's customer into your own list. The same details are
     saved as a follow-up entry under your name, which is how every customer of
     yours is held, so it shows up in Customers straight away. */
  const addToMine = async (c) => {
    if (!window.confirm(`Add ${c.name} to your own customers?`)) return;
    setCopying(c.name);
    try {
      await api.create("followup", {
        customer: c.name, partyName: c.name, category: c.category || "",
        mobile: c.mobile || "", contactName: c.contactName || "",
        email: c.email || "", address: c.address || "", place: c.place || "",
        state: c.state || "", lat: c.lat ?? null, lng: c.lng ?? null,
        projects: c.projects || [], projectName: c.projectName || "",
        contacts: c.contacts || [], type: "Visit", status: "",
        notes: `Taken over from ${c.by || c.createdBy || "a colleague"}`,
        date: todayKey, createdBy: CU().name,
        createdAt: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
      });
      alert(`${c.name} is now in your customers.`);
    } catch (e) { alert(e.message); }
    setCopying("");
  };

  const loadTeam = () => {
    (async () => {
      try {
        const me = CU().name;
        const uu = await api.listUsers();
        const all = (uu.users || []);
        let teamNames;
        if (isHodFull) {
          const subHods = all.filter((x) => x.manager === me && /^sub hod/i.test(x.role || "")).map((x) => x.name);
          teamNames = all.filter((x) => x.manager === me || subHods.includes(x.manager)).map((x) => x.name);
        } else {
          teamNames = all.filter((x) => x.manager === me).map((x) => x.name);
        }
        const custs = await api.customers("");
        const list = custs.customers || [];
        const grouped = teamNames.map((n) => ({
          name: n,
          /* a customer stays under the person who entered them even after a
             colleague takes a copy — everyone with an entry is matched */
          customers: list.filter((c) => {
            const all = Array.isArray(c.byAll) && c.byAll.length ? c.byAll : [c.by || c.createdBy || ""];
            return all.includes(n);
          }),
        })).sort((a, b) => b.customers.length - a.customers.length);
        setData(grouped);
      } catch { setData([]); }
    })();
  };
  useEffect(() => { loadTeam(); /* eslint-disable-next-line */ }, []);
  useAppRefresh(() => { setData(null); loadTeam(); });

  if (openMember) {
    return (
      <>
        <div className="f-screen-head">
          <button onClick={() => setOpenMember(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "inherit" }}><ChevronLeft size={22} /></button>
          <h2>{openMember.name}</h2>
        </div>
        <div className="f-list-pad">
          <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
            {[["all", "All"], ["today", "Today"]].map(([k, lbl]) => (
              <button key={k} onClick={() => setWhen(k)}
                style={{ flex: 1, padding: "7px 0", borderRadius: 9, fontSize: 12.5, fontWeight: 700, cursor: "pointer",
                  border: "1px solid " + (when === k ? "var(--navy)" : "#d7dcef"),
                  background: when === k ? "var(--navy)" : "#fff", color: when === k ? "#fff" : "var(--muted)" }}>
                {lbl}
              </button>
            ))}
          </div>
          <div style={{ position: "relative", marginBottom: 10 }}>
            <input value={cq} onChange={(e) => setCq(e.target.value)}
              placeholder="Search name, mobile, place, project…"
              style={{ width: "100%", padding: "10px 34px 10px 12px", borderRadius: 10, border: "1px solid #d7dcef", fontSize: 13, boxSizing: "border-box", background: "#fff" }} />
            {cq ? (
              <span onClick={() => setCq("")} style={{ position: "absolute", right: 11, top: "50%", transform: "translateY(-50%)", cursor: "pointer", color: "#94a3b8", fontWeight: 800 }}>✕</span>
            ) : (
              <span style={{ position: "absolute", right: 11, top: "50%", transform: "translateY(-50%)", color: "#94a3b8", pointerEvents: "none" }}>🔍</span>
            )}
          </div>
          {(() => {
            const byDay = when === "today"
              ? openMember.customers.filter((c) => dayKey(c.last_followup || c.createdAt || c.date) === todayKey)
              : openMember.customers;
            /* name, number, place or any of their projects */
            const ql = cq.trim().toLowerCase();
            const shown = !ql ? byDay : byDay.filter((c) => {
              const projects = Array.isArray(c.projects) ? c.projects.join(" ") : (c.projectName || "");
              return [c.name, c.mobile, c.place, c.address, c.category, c.contactName, projects]
                .some((v) => String(v || "").toLowerCase().includes(ql));
            });
            return (<>
          <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 10 }}>
            {shown.length} customer{shown.length !== 1 ? "s" : ""} {ql ? "found" : when === "today" ? "today" : "added"}
            {ql && byDay.length !== shown.length ? ` of ${byDay.length}` : ""}
          </div>
          {shown.length === 0 ? (
            <div style={{ textAlign: "center", color: "var(--muted)", padding: 30 }}>
              {ql ? `No customer matches "${cq.trim()}".` : `No customers ${when === "today" ? "today" : "added yet"}.`}
            </div>
          ) : <CustPage rows={shown} resetKey={when + "|" + ql}>{(c, i) => (
            <div key={(c.mobile || "") + "|" + (c.name || "") + "|" + i} style={{ background: "#fff", borderRadius: 11, padding: "11px 13px", marginBottom: 8, boxShadow: "var(--shadow)" }}>
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>{c.name}</div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3, display: "flex", gap: 8, flexWrap: "wrap" }}>
                {c.category && <span style={{ background: "var(--accent-soft)", color: "var(--accent)", fontWeight: 700, padding: "1px 7px", borderRadius: 6, fontSize: 10.5 }}>{c.category}</span>}
                {c.mobile && <span>📞 {c.mobile}</span>}
                {(c.place || c.address) && <span>📍 {c.place || c.address}</span>}
              </div>
              {(c.projectName || (c.projects && c.projects.length)) && <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 3 }}>Projects: {c.projectName || (c.projects || []).join(", ")}</div>}
              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 3 }}>{c.followups || 0} follow-up{(c.followups || 0) !== 1 ? "s" : ""}</div>
              <div style={{ display: "flex", gap: 5, marginTop: 8, flexWrap: "wrap" }}>
                {c.mobile && <button onClick={() => (window.location.href = `tel:${c.mobile}`)}
                  style={{ ...actBtn("#1f9d55"), padding: "6px 10px", fontSize: 11 }}>📞 Call</button>}
                <button onClick={() => setViewOne(c)}
                  style={{ ...actBtn("#3949ab"), background: "#eef1ff", color: "#3949ab", padding: "6px 10px", fontSize: 11 }}>👁 View</button>
                <button disabled={copying === c.name} onClick={() => addToMine(c)}
                  style={{ ...actBtn("#0b3c8c"), background: "#e8f0ff", color: "#0b3c8c", padding: "6px 10px", fontSize: 11 }}>
                  {copying === c.name ? "Adding…" : "➕ Add to Customers"}
                </button>
              </div>
            </div>
          )}</CustPage>}
            </>);
          })()}
        </div>

        {msgTo && (
          <div onClick={() => setMsgTo(null)} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", zIndex: 9100, display: "grid", placeItems: "center", padding: 20 }}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 18, width: "100%", maxWidth: 380, boxShadow: "0 24px 60px rgba(0,0,0,.3)" }}>
              <div style={{ padding: "16px 18px", borderBottom: "1px solid #eef1f8" }}>
                <h3 style={{ margin: 0, fontSize: 16, color: "var(--navy)" }}>Message {msgTo.member}</h3>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>About {msgTo.customer}</div>
              </div>
              <div style={{ padding: "14px 18px" }}>
                <textarea value={msgText} onChange={(e) => setMsgText(e.target.value)} rows={4}
                  placeholder="e.g. Please meet them this week and share the rates."
                  style={{ width: "100%", padding: "10px 12px", borderRadius: 10, border: "1px solid #d7dcef", fontSize: 13, boxSizing: "border-box", resize: "vertical" }} />
              </div>
              <div style={{ padding: "0 18px 18px", display: "flex", gap: 8 }}>
                <button className="f-submit" style={{ flex: 1 }} disabled={msgBusy || !msgText.trim()}
                  onClick={async () => {
                    setMsgBusy(true);
                    try {
                      await api.create("notification", {
                        /* which customer this is about, in the title.

                           It was kept in a field of its own that the
                           notifications screen does not show, so all the
                           recipient saw was "Message from <name>" and the text —
                           with nothing to say which of their customers it
                           concerned. */
                        title: `Message from ${CU().name}${msgTo.customer ? " · " + msgTo.customer : ""}`,
                        message: msgTo.customer ? `About ${msgTo.customer}\n\n${msgText.trim()}` : msgText.trim(),
                        note: msgText.trim(),
                        about: msgTo.customer,
                        to: msgTo.member,
                        link: "/app/notifications",
                        at: new Date().toISOString(),
                      });
                      setMsgTo(null); setMsgText("");
                      alert("Sent.");
                    } catch (e) { alert(e.message); }
                    setMsgBusy(false);
                  }}>{msgBusy ? "Sending…" : "Send"}</button>
                <button onClick={() => setMsgTo(null)} style={{ flex: 1, padding: "11px 0", borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, fontSize: 13 }}>Cancel</button>
              </div>
            </div>
          </div>
        )}

        {viewOne && (
          <div onClick={() => setViewOne(null)} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", zIndex: 9000, display: "grid", placeItems: "center", padding: 20 }}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 18, width: "100%", maxWidth: 380, maxHeight: "80vh", overflowY: "auto", boxShadow: "0 24px 60px rgba(0,0,0,.3)" }}>
              <div style={{ padding: "16px 18px", borderBottom: "1px solid #eef1f8", display: "flex", justifyContent: "space-between", gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 16, color: "var(--navy)" }}>{viewOne.name}</h3>
                <button onClick={() => setViewOne(null)} style={{ background: "none", border: "none", fontSize: 20, lineHeight: 1, cursor: "pointer", color: "#94a3b8" }}>×</button>
              </div>
              <div style={{ padding: "14px 18px" }}>
                {[
                  ["Category", viewOne.category],
                  ["Contact", viewOne.contactName],
                  ["Mobile", viewOne.mobile],
                  ["Email", viewOne.email],
                  ["Place", viewOne.place],
                  ["Address", viewOne.address],
                  ["Projects", viewOne.projectName || (viewOne.projects || []).join(", ")],
                  ["Added by", viewOne.by || viewOne.createdBy],
                  ["Follow-ups", String(viewOne.followups || 0)],
                  ["Next meeting", [viewOne.nextMeetingDate, viewOne.nextMeetingTime].filter(Boolean).join(" · ")],
                ].filter(([, v]) => v).map(([k, v]) => (
                  <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12.5, padding: "4px 0", borderBottom: "1px solid #f4f6fc" }}>
                    <span style={{ color: "var(--muted)" }}>{k}</span>
                    <b style={{ color: "#334155", textAlign: "right" }}>{v}</b>
                  </div>
                ))}
              </div>
              <div style={{ padding: "0 18px 18px", display: "flex", gap: 8 }}>
                {/* Taking a copy is already offered on the row itself, so this is
                    the place for the other thing an HOD wants here: a word to the
                    person who owns the customer. */}
                <button className="f-submit" style={{ flex: 1 }} onClick={() => { setMsgTo({ member: openMember.name, customer: viewOne.name }); setViewOne(null); }}>✉ Message</button>
                <button onClick={() => setViewOne(null)} style={{ flex: 1, padding: "11px 0", borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, fontSize: 13 }}>Close</button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <ScreenHead title="Team Customers Tracking" />
      <div style={{ padding: "8px 16px", fontSize: 12, color: "var(--muted)" }}>Customers added by each team member.</div>
      <div className="f-list-pad">
        {data === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : data.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--muted)", padding: 30 }}>No team members found.</div>
        ) : data.map((m, i) => (
          <div key={i} onClick={() => setOpenMember(m)} style={{ background: "#fff", borderRadius: 12, padding: "13px 15px", marginBottom: 9, boxShadow: "var(--shadow)", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ fontWeight: 800, fontSize: 14 }}>{m.name}</div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>{m.customers.length} customer{m.customers.length !== 1 ? "s" : ""} added</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontFamily: "Bricolage Grotesque", fontWeight: 800, fontSize: 20, color: "var(--accent)" }}>{m.customers.length}</span>
              <ChevronRight size={18} style={{ color: "var(--muted)" }} />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---- HOD: Team Performance (Sales HOD -> sales team, Spec HOD -> spec team) ---- */
function FieldTeamPerformance() {
  const [data, setData] = useState(null);
  const [q, setQ] = useState("");
  const [sortBy, setSortBy] = useState("performance");
  const [filter, setFilter] = useState("Month");
  const [pick, setPick] = useState(null);   // chosen month/quarter/year (null = current)
  const isSpecHod = `${CU().role || ""} ${CU().designation || ""}`.toLowerCase().includes("spec");

  const now = new Date();
  const curYear = String(now.getFullYear());
  const curQ = Math.floor(((now.getMonth() + 9) % 12) / 3);
  const monthIdx = tgtMonthIdx;
  const yearOf = tgtYearOf;
  const qKeyOf = tgtQKey;
  const monthSort = (a, b) => { const ya = yearOf(a), yb = yearOf(b); if (ya !== yb) return yb.localeCompare(ya); return monthIdx(b) - monthIdx(a); };

  /* period options built from the team's own targets, so Quarter/Year are
     pickable (not stuck on the current one) */
  const allPeriods = [...new Set(((data && data.targets) || []).map((t) => t.period).filter(Boolean))];
  const monthOpts = allPeriods.filter((p) => monthIdx(p) >= 0).sort(monthSort);
  const quarterOpts = [...new Set(allPeriods.map(qKeyOf).filter(Boolean))];
  const yearOpts = [...new Set(allPeriods.map(yearOf).filter(Boolean))].sort().reverse();
  const opts = filter === "Month" ? monthOpts : filter === "Quarter" ? quarterOpts : filter === "Year" ? yearOpts : [];
  const defaultPick =
    filter === "Month" ? (monthOpts.find((p) => monthIdx(p) === now.getMonth() && yearOf(p) === curYear) || monthOpts[0]) :
    filter === "Quarter" ? (quarterOpts.find((q) => q === `Q${curQ + 1} ${curYear}`) || quarterOpts[0]) :
    filter === "Year" ? (yearOpts.includes(curYear) ? curYear : yearOpts[0]) : null;
  const sel = pick || defaultPick;

  const inFilter = (t) => {
    if (filter === "All") return true;
    if (!sel) return false;
    if (filter === "Month") return t.period === sel;
    if (filter === "Year") return yearOf(t.period) === sel;
    if (filter === "Quarter") return qKeyOf(t.period) === sel;
    return true;
  };

  useEffect(() => {
    Promise.all([api.listUsers(), api.list("target", false)])
      .then(([u, t]) => {
        const me = CU().name;
        const myRole = (CU().role || "").toLowerCase();
        const allUsers = (u.users || []).filter((x) => x.status == 1);
        let team;
        if (/^hod /.test(myRole)) {
          const subHods = allUsers.filter((x) => x.manager === me && /^sub hod/.test((x.role || "").toLowerCase())).map((x) => x.name);
          team = allUsers.filter((x) => x.manager === me || subHods.includes(x.manager));
        } else {
          team = allUsers.filter((x) => x.manager === me);
        }
        const targets = (t.records || []).map((r) => r.data);
        setData({ team, targets });
      })
      .catch(() => setData({ team: [], targets: [] }));
  }, []);

  const rows = useMemo(() => {
    if (!data) return null;
    return data.team.map((m) => {
      const tg = data.targets.filter((x) => x.user === m.name && inFilter(x));
      const salesT = tg.filter((x) => String(x.targetType || "").toLowerCase() === "sales");
      const specsT = tg.filter((x) => String(x.targetType || "").toLowerCase() === "specs");
      const tgtA = salesT.reduce((s, x) => s + Number(x.target || 0), 0);
      const achA = salesT.reduce((s, x) => s + Number(x.achieved || 0), 0);
      const tgtS = specsT.reduce((s, x) => s + Number(x.target || 0), 0);
      const achS = specsT.reduce((s, x) => s + Number(x.achieved || 0), 0);
      const pc = isSpecHod
        ? (tgtS > 0 ? Math.round((achS / tgtS) * 100) : 0)
        : (tgtA > 0 ? Math.round((achA / tgtA) * 100) : (tgtS > 0 ? Math.round((achS / tgtS) * 100) : 0));
      return { m, tgtS, tgtA, achS, achA, pc };
    });
  }, [data, filter, sel]);

  return (
    <>
      <ScreenHead title="Team Performance" />
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
          {["Month", "Quarter", "Year", "All"].map((f) => (
            <button key={f} onClick={() => { setFilter(f); setPick(null); }} style={{ flex: 1, padding: "8px 0", borderRadius: 9, border: "none", fontWeight: 700, fontSize: 12.5, cursor: "pointer", background: filter === f ? "var(--navy)" : "#eef1ff", color: filter === f ? "#fff" : "var(--navy)" }}>{f}</button>
          ))}
        </div>
        {filter !== "All" && opts.length > 0 && (
          <select value={sel || ""} onChange={(e) => setPick(e.target.value)} style={{ width: "100%", marginBottom: 12, padding: "9px 11px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 13, fontWeight: 700, background: "#fff" }}>
            {opts.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <div style={{ position: "relative", flex: 1 }}>
            <Search size={15} color="var(--muted)" style={{ position: "absolute", left: 11, top: 11 }} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search team member…" style={{ width: "100%", padding: "9px 12px 9px 33px", borderRadius: 11, border: "1.5px solid #d7dcef", fontSize: 13, background: "#fff" }} />
          </div>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} style={{ padding: "9px 12px", borderRadius: 11, border: "1.5px solid #d7dcef", fontSize: 13, background: "#fff" }}>
            <option value="performance">Top performers</option>
            <option value="lowest">Lowest first</option>
            <option value="name">Name</option>
          </select>
        </div>
        {rows === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : rows.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--muted)", padding: 40, fontSize: 13 }}>
            <Users size={32} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div style={{ fontWeight: 700 }}>No team members mapped to you</div>
          </div>
        ) : rows
          .filter(({ m }) => !q.trim() || m.name.toLowerCase().includes(q.toLowerCase()))
          .sort((a, b) => sortBy === "name" ? a.m.name.localeCompare(b.m.name) : sortBy === "lowest" ? a.pc - b.pc : b.pc - a.pc)
          .map(({ m, tgtS, tgtA, achS, achA, pc }, i) => (
          <div key={i} className="card-3d" style={{ background: "#fff", borderRadius: 14, padding: "13px 15px", marginBottom: 10, borderLeft: `5px solid ${pcColor(pc)}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontWeight: 800, fontSize: 13.5 }}>{m.name}<div style={{ fontSize: 10.5, color: "var(--muted)", fontWeight: 600 }}>{m.designation || m.role} {m.city ? "· " + m.city : ""}</div></div>
              <span style={{ background: pcColor(pc), color: "#fff", fontWeight: 800, fontSize: 12, padding: "3px 10px", borderRadius: 9 }}>{pc}%</span>
            </div>
            <div className="bar" style={{ marginTop: 8 }}><i style={{ width: Math.min(100, pc) + "%", background: pcColor(pc) }} /></div>
            <div style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5, color: "var(--muted)", marginTop: 6, fontWeight: 600 }}>
              {tgtA > 0 && <span>Sales: ₹{achA.toLocaleString("en-IN")} / ₹{tgtA.toLocaleString("en-IN")}</span>}
              {tgtS > 0 && <span>Specs: {achS.toLocaleString("en-IN")} / {tgtS.toLocaleString("en-IN")} Sq.Mtr</span>}
              {tgtA === 0 && tgtS === 0 && <span>No target for this period</span>}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---- HOD: Leave Approval (team leave requests approve/reject) ---- */
function FieldLeaveApproval() {
  const nav = useNavigate();
  const [rows, setRows] = useState(null);
  const [team, setTeam] = useState([]);
  const [photoView, setPhotoView] = useState(null);

  const load = () => {
    Promise.all([api.listUsers(), api.list("leave", false)])
      .then(([u, l]) => {
        const me = CU().name;
        const myRole = (CU().role || "").toLowerCase();
        const allUsers = (u.users || []).filter((x) => x.status == 1 || x.status === undefined);
        let teamList;
        if (/^hod /.test(myRole)) {
          const subHods = allUsers.filter((x) => x.manager === me && /^sub hod/.test((x.role || "").toLowerCase())).map((x) => x.name);
          teamList = allUsers.filter((x) => x.manager === me || subHods.includes(x.manager));
        } else {
          teamList = allUsers.filter((x) => x.manager === me);
        }
        const myTeam = teamList.map((x) => x.name);
        setTeam(myTeam);
        setRows((l.records || []).map((r) => ({ _id: r.id, ...r.data }))
          .filter((x) => myTeam.includes(x.createdBy || x.appliedBy || x.user)));
      })
      .catch(() => setRows([]));
  };
  useEffect(load, []);
  useAppRefresh(load);

  /* HOD ee page open chesinapudu pending leaves ki 30-min reminders trigger (backend 30-min gap check chestundi) */
  useEffect(() => {
    api.leaveReminders && api.leaveReminders().catch(() => {});
    const id = setInterval(() => { api.leaveReminders && api.leaveReminders().catch(() => {}); }, 5 * 60 * 1000);
    return () => clearInterval(id);
  }, []);

  const act = async (row, status) => {
    try {
      const data = { ...row, status, approvedBy: CU().name, approvedAt: new Date().toLocaleString("en-IN") };
      delete data._id;
      await api.update("leave", row._id, data);
      const who = row.createdBy || row.appliedBy || row.user;
      try { await api.notify({ to: who, title: `Leave ${status}`, message: `${row.type || "Leave"} (${row.from}${row.to ? " → " + row.to : ""}) — ${status} by ${CU().name}`, link: "/app/leave", createdAt: new Date().toLocaleString("en-IN") }); } catch {}
      load();
    } catch (e) { alert(e.message); }
  };

  const pending = (rows || []).filter((r) => (r.status || "").toLowerCase() === "pending" || !r.status);
  const done = (rows || []).filter((r) => (r.status || "").toLowerCase() !== "pending" && r.status);

  const Card = ({ r, actions }) => (
    <div className="card-3d" style={{ background: "#fff", borderRadius: 13, padding: "12px 14px", marginBottom: 9 }}>
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <div style={{ fontWeight: 800, fontSize: 13.5 }}>{r.createdBy || r.appliedBy || r.user}</div>
        <span style={{ fontSize: 11, fontWeight: 800, padding: "2px 9px", borderRadius: 7, background: (r.status || "Pending") === "Approved" ? "#e8f7ee" : (r.status || "Pending") === "Rejected" ? "#fdecec" : "#fff7e0", color: (r.status || "Pending") === "Approved" ? "#1f7a44" : (r.status || "Pending") === "Rejected" ? "#c03636" : "#9a7500" }}>{r.status || "Pending"}</span>
      </div>
      <div style={{ fontSize: 12.5, marginTop: 3 }}><b>{r.type || "Leave"}</b> · {r.from}{r.to && r.to !== r.from ? " → " + r.to : ""} {r.mode ? "· " + r.mode : ""}</div>
      {r.reason && <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>{r.reason}</div>}
      {r.photo && (
        <div onClick={() => setPhotoView(r.photo)} style={{ display: "inline-block", marginTop: 6, cursor: "pointer" }}>
          {String(r.photo).match(/\.pdf$/i)
            ? <span style={{ fontSize: 12, color: "var(--accent)", fontWeight: 700 }}>📄 View Attachment</span>
            : <img src={r.photo} alt="attachment" style={{ width: 60, height: 60, objectFit: "cover", borderRadius: 8, border: "1px solid #dfe4f0" }} />}
        </div>
      )}
      <button onClick={() => nav(`/app/thread/leave/${r._id}`)} style={{ width: "100%", marginTop: 8, padding: "8px", borderRadius: 9, border: "1px solid var(--accent)", background: "#eef1ff", color: "var(--accent)", fontWeight: 700, fontSize: 12 }}>💬 Chat with applicant</button>
      {actions && (
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button onClick={() => act(r, "Approved")} style={{ flex: 1, padding: "9px", borderRadius: 10, border: "none", background: "#1f9d55", color: "#fff", fontWeight: 800, fontSize: 12.5 }}>✓ Approve</button>
          <button onClick={() => act(r, "Rejected")} style={{ flex: 1, padding: "9px", borderRadius: 10, border: "none", background: "#d64545", color: "#fff", fontWeight: 800, fontSize: 12.5 }}>✕ Reject</button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <ScreenHead title="Leave Approval" />
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        {rows === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : (
          <>
            <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 8, fontFamily: "Bricolage Grotesque" }}>Pending ({pending.length})</div>
            {pending.length === 0 && <div style={{ color: "var(--muted)", fontSize: 12.5, marginBottom: 14 }}>No pending requests from your team.</div>}
            {pending.map((r, i) => <Card key={i} r={r} actions />)}
            {done.length > 0 && <div style={{ fontWeight: 800, fontSize: 13.5, margin: "14px 0 8px", fontFamily: "Bricolage Grotesque" }}>History</div>}
            {done.slice(0, 20).map((r, i) => <Card key={i} r={r} />)}
          </>
        )}
      </div>

      {photoView && (
        <div onClick={() => setPhotoView(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.9)", zIndex: 300, display: "grid", placeItems: "center", padding: 16 }}>
          <button onClick={() => setPhotoView(null)} style={{ position: "absolute", top: 16, right: 16, background: "rgba(255,255,255,.15)", border: "none", color: "#fff", width: 40, height: 40, borderRadius: "50%", fontSize: 22, cursor: "pointer" }}>×</button>
          {String(photoView).match(/\.pdf($|\?)/i)
            ? (
              /* a PDF lives on the API host, which blocks cross-origin framing,
                 so an iframe showed "refused to connect" — open it directly */
              <div onClick={(e) => e.stopPropagation()} style={{ textAlign: "center", color: "#fff" }}>
                <div style={{ fontSize: 48, marginBottom: 10 }}>📄</div>
                <div style={{ fontSize: 14, marginBottom: 16 }}>PDF attachment</div>
                <button onClick={() => window.open(photoView, "_blank", "noopener")} style={{ background: "#4285F4", color: "#fff", border: "none", padding: "11px 22px", borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: "pointer" }}>Open PDF</button>
              </div>
            )
            : <img src={photoView} alt="attachment" style={{ maxWidth: "100%", maxHeight: "90vh", borderRadius: 8 }} onClick={(e) => e.stopPropagation()} />}
        </div>
      )}
    </>
  );
}
function FieldProfile({ onLogout }) {
  const [u, setU] = useState(() => CU() || {});
  const [flip, setFlip] = useState(false);   // #6 — swipe photo sideways to flip to the QR
  /* click = open full screen; a sideways swipe flips between photo and QR */
  const touchStart = useRef(null);
  const didSwipe = useRef(false);
  /* refresh from server; keep showing cached data meanwhile so it never goes blank */
  useEffect(() => {
    let alive = true;
    api.me().then((usr) => {
      if (alive && usr && (usr.name || usr.mobile)) {
        const merged = { ...(CU() || {}), ...usr };
        auth.user = merged;
        setU(merged);
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const row = (ic, k, v) => (
    <div key={k} style={{ display: "flex", gap: 12, alignItems: "center", background: "#fff", borderRadius: 12, padding: "12px 14px", marginBottom: 8, boxShadow: "var(--shadow)", fontSize: 13 }}>
      <span style={{ width: 34, height: 34, borderRadius: 10, background: "var(--accent-soft)", color: "var(--accent)", display: "grid", placeItems: "center" }}>{ic}</span>
      <div style={{ flex: 1 }}>
        <div style={{ color: "var(--muted)", fontSize: 11, fontWeight: 700 }}>{k}</div>
        <div style={{ fontWeight: 700 }}>{v}</div>
      </div>
    </div>
  );
  return (
    <>
      <ScreenHead title="Profile" refresh={false} />
      <div style={{ textAlign: "center", padding: "18px 18px 6px" }}>
        {/* #6 — a flip card: SWIPE the photo sideways and it turns to show the
            visiting-card QR on the back (Instagram-style), if the admin uploaded
            one. A plain CLICK/tap opens whichever side is showing at full size. */}
        <div style={{ width: 78, height: 78, margin: "0 auto 12px", perspective: 600, cursor: "pointer", WebkitTouchCallout: "none" }}
          data-nozoom="1"
          onClick={() => { if (didSwipe.current) { didSwipe.current = false; return; } openAppPhoto(flip ? u.qr : u.photo); }}
          onTouchStart={(e) => { const t = e.touches[0]; touchStart.current = { x: t.clientX, y: t.clientY }; didSwipe.current = false; }}
          onTouchEnd={(e) => {
            const s = touchStart.current; if (!s) return;
            const t = e.changedTouches[0];
            const dx = t.clientX - s.x, dy = t.clientY - s.y;
            if (u.qr && Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy)) { setFlip((f) => !f); didSwipe.current = true; }
            touchStart.current = null;
          }}>
          <div style={{ position: "relative", width: "100%", height: "100%", transition: "transform .5s", transformStyle: "preserve-3d", transform: flip ? "rotateY(180deg)" : "none" }}>
            <div style={{ position: "absolute", inset: 0, backfaceVisibility: "hidden" }}>
              <Avatar name={u.name} photo={u.photo} size={78} ring="#fff" />
              {u.qr && <div style={{ position: "absolute", bottom: -2, right: -2, background: "#1b3a8f", color: "#fff", borderRadius: "50%", width: 22, height: 22, display: "grid", placeItems: "center", fontSize: 12, border: "2px solid #fff" }}>▦</div>}
            </div>
            <div style={{ position: "absolute", inset: 0, backfaceVisibility: "hidden", transform: "rotateY(180deg)", borderRadius: "50%", overflow: "hidden", background: "#fff", border: "3px solid #fff", boxShadow: "0 0 0 2px #e3e9f5", display: "grid", placeItems: "center" }}>
              {u.qr ? <img src={fileUrl(u.qr)} alt="QR" style={{ width: "100%", height: "100%", objectFit: "contain", background: "#fff" }} /> : null}
            </div>
          </div>
        </div>
        <div style={{ fontFamily: "Bricolage Grotesque", fontWeight: 800, fontSize: 18 }}>{u.name || "—"}</div>
        <div style={{ color: "var(--muted)", fontSize: 12.5, fontWeight: 700 }}>{u.code} · {u.role}</div>
        <div style={{ margin: "12px auto 0", maxWidth: 260 }}>
          {(() => {
            const fields = [u.name, u.mobile || u.phone, u.email, u.code, u.role, u.city, u.state, u.manager, u.designation, u.grade];
            const filled = fields.filter((x) => x && String(x).trim() && String(x).trim() !== "—").length;
            const pct = Math.round((filled / fields.length) * 100);
            return (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, fontWeight: 700, color: "var(--muted)" }}>
                  <span>Profile completion</span><span>{pct}%</span>
                </div>
                <div style={{ height: 7, background: "#e8ebf6", borderRadius: 99, marginTop: 4 }}>
                  <div style={{ width: pct + "%", height: "100%", background: pct === 100 ? "#22a45d" : "var(--accent)", borderRadius: 99 }} />
                </div>
              </>
            );
          })()}
        </div>
      </div>
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        {row(<Phone size={15} />, "Mobile", u.mobile || u.phone || "—")}
        {row(<Mail size={15} />, "Email", u.email || "—")}
        {row(<MapPin size={15} />, "City", u.city)}
        {row(<User size={15} />, "Reporting Manager", u.manager || "—")}
        {row(<CalendarDays size={15} />, "Weekly Off", u.weekly_off || u.weeklyOff || "—")}
        {row(<Smartphone size={15} />, "Device", `CRM Eurobond v${__APP_VERSION__} · Android`)}
        {/* Signing out took one tap, which is easy to do by mistake and means
            typing a number and waiting for a code to get back in. */}
        <button className="f-submit" style={{ width: "100%", background: "#d64545", marginTop: 8 }}
          onClick={() => { if (window.confirm("Log out of Eurobond CRM?\n\nYou will need your mobile number and an OTP to sign in again.")) onLogout(); }}>
          <LogOut size={15} style={{ verticalAlign: -2, marginRight: 6 }} /> Logout
        </button>
      </div>
    </>
  );
}

/* How long is left on a task, in words.

   A task is now given a number of hours when it is handed over, and the
   moment that runs out is stored on it. A due date alone does not tell
   somebody they have forty minutes, so the strip says it plainly and turns
   amber inside the last hour, red once it is past. */
function taskLeft(r) {
  const row = r || {};
  if (/^(completed|close|closed)$/i.test(String(row.status || ""))) {
    if (!row.completedAt) return null;
    const took = Number(row.tookHours || 0);
    return {
      text: (took ? `Done in ${took} h` : "Done") + (row.onTime === false ? " · late" : row.onTime === true ? " · on time" : ""),
      bg: row.onTime === false ? "#fdecec" : "#e8f7ee",
      fg: row.onTime === false ? "#c03636" : "#1f7a44",
    };
  }
  if (!row.dueAt) return null;
  const left = new Date(row.dueAt).getTime() - Date.now();
  const abs = Math.abs(left);
  const d = Math.floor(abs / 86400000);
  const h = Math.floor((abs % 86400000) / 3600000);
  const m = Math.floor((abs % 3600000) / 60000);
  const txt = d > 0 ? `${d}d ${h}h` : `${h}h ${m}m`;
  if (left < 0) return { text: `Overdue by ${txt}`, bg: "#fdecec", fg: "#c03636" };
  if (left < 3600000) return { text: `${txt} left`, bg: "#fff4e5", fg: "#b0640a" };
  return { text: `${txt} left`, bg: "#eef2ff", fg: "#3949ab" };
}

function TaskClock({ row }) {
  /* re-drawn every half minute, so the figure on screen is not one from
     whenever the screen happened to open */
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);
  const k = taskLeft(row);
  if (!k) return null;
  return (
    <span style={{ background: k.bg, color: k.fg, borderRadius: 7, padding: "2px 8px", fontSize: 11, fontWeight: 800, whiteSpace: "nowrap" }}>
      ⏱ {k.text}
    </span>
  );
}

/* Two reminders per task, set on the phone itself.

   They are scheduled against the phone's own alarm clock rather than pushed
   from the server, so they still arrive with no signal, and they are keyed
   by the task's id so opening the list ten times does not set ten alarms. */
const TASK_ALARM_KEY = "eb_task_alarms";
async function ebScheduleTaskAlarms(tasks) {
  try {
    const Cap = typeof window !== "undefined" ? window.Capacitor : null;
    const LN = Cap && Cap.Plugins && Cap.Plugins.LocalNotifications;
    if (!LN || !LN.schedule) return;
    let done = {};
    try { done = JSON.parse(localStorage.getItem(TASK_ALARM_KEY) || "{}") || {}; } catch {}
    const list = [];
    const now = Date.now();
    for (const t of tasks || []) {
      if (!t || !t.dueAt) continue;
      if (/^(completed|close|closed|rejected)$/i.test(String(t.status || ""))) continue;
      const due = new Date(t.dueAt).getTime();
      if (!due || due <= now) continue;
      const key = String(t._id || t.id || t.dueAt);
      if (done[key] === t.dueAt) continue;          // already set for this deadline
      const title = String(t.title || t.task || "Task");
      /* a nudge with a quarter of the time left, and one when it runs out */
      const warnAt = due - Math.max(5 * 60000, Math.round((due - new Date(t.startedAt || t.dueAt).getTime()) * 0.25));
      const idOf = (n) => Math.abs(hashId(key + n)) % 1000000 + 3000000;
      if (warnAt > now + 60000) {
        list.push({ id: idOf("w"), title: "Task due soon", body: `${title} — time is nearly up.`,
          channelId: "eurobond_crm", smallIcon: "ic_stat_notify", schedule: { at: new Date(warnAt) },
          extra: { link: "/app/m/task" } });
      }
      list.push({ id: idOf("d"), title: "Task time is up", body: `${title} — the time given has run out.`,
        channelId: "eurobond_crm", smallIcon: "ic_stat_notify", schedule: { at: new Date(due) },
        extra: { link: "/app/m/task" } });
      done[key] = t.dueAt;
    }
    if (!list.length) return;
    await LN.schedule({ notifications: list });
    try { localStorage.setItem(TASK_ALARM_KEY, JSON.stringify(done)); } catch {}
  } catch {}
}
/* a small stable number from a string, so the same task always reuses the
   same notification id instead of piling up new ones */
function hashId(s) {
  let h = 0;
  for (let i = 0; i < String(s).length; i++) h = (h * 31 + String(s).charCodeAt(i)) | 0;
  return h;
}

/* Ten rows at a time, on the phone.

   These lists grew to hundreds of rows and every one of them was drawn at
   once. On a mid-range phone that is a second or two of nothing happening
   when the screen opens, and it gets worse every month as more is added. The
   rows that are not on screen are simply not drawn.

   usePhonePager returns the slice to draw; PhonePager is the strip of
   buttons that goes under it. The page resets whenever the filter or the
   search text changes, so narrowing a list never leaves you on page 7 of a
   list that now has two rows. */
/* Ten customers, then the pager — the hook cannot be called from inside the
   branch that draws this list, so the paging lives in a component of its own
   and the caller just hands it the rows and how to draw one. */
function CustPage({ rows, resetKey, children }) {
  const pager = usePhonePager(rows, 10, resetKey);
  return (
    <>
      {pager.slice.map((c, i) => children(c, i))}
      <PhonePager pager={pager} />
    </>
  );
}

export function usePhonePager(rows, size = 10, resetKey = "") {
  const list = rows || [];
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [resetKey, list.length]);
  const pages = Math.max(1, Math.ceil(list.length / size));
  const current = Math.min(page, pages);
  return {
    page: current, setPage, pages, size, total: list.length,
    slice: list.slice((current - 1) * size, current * size),
  };
}

export function PhonePager({ pager }) {
  const { page, setPage, pages, size, total } = pager;
  if (total <= size) return null;
  const up = () => { try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch { window.scrollTo(0, 0); } };
  const go = (n) => { setPage(n); up(); };
  const btn = (on) => ({
    padding: "8px 14px", borderRadius: 9, fontSize: 12.5, fontWeight: 800, cursor: "pointer",
    border: "1px solid " + (on ? "#d7dcef" : "#e8ebf6"),
    background: on ? "#fff" : "#f2f4fa", color: on ? "#1f3a68" : "#aab2c5",
  });
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "10px 2px 4px" }}>
      <button style={btn(page > 1)} disabled={page === 1} onClick={() => go(page - 1)}>‹ Prev</button>
      <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--muted)", textAlign: "center" }}>
        {(page - 1) * size + 1}–{Math.min(page * size, total)} of {total}
      </span>
      <button style={btn(page < pages)} disabled={page === pages} onClick={() => go(page + 1)}>Next ›</button>
    </div>
  );
}

/* ------------------------------------------------ MENU DRAWER ------------------------------------------------ */
function MenuDrawer({ open, close }) {
  const nav = useNavigate();
  const [access, setAccess] = useState(null);
  useEffect(() => {
    if (!open) return;
    api.list("teamAccess").then((d) => {
      const rec = (d.records || [])[0];
      setAccess(rec ? rec.data.map : {});
    }).catch(() => setAccess({}));
  }, [open]);
  if (!open) return null;
  /* Each drawer item carries its Team-Access KEY (4th element) — this must exactly
     match the keys used in admin TeamAccess. Access map is the ONLY control. */
  /* the exact App Team-Access label for this login, so the saved grid is read
     by the same key the admin ticked (not the raw, inconsistent role string) */
  const myRole = accessLabel();
  const canSee = (key) => {
    /* #6 — a resigned employee keeps attendance only; every other module is hidden */
    if (Number(CU().resigned) === 1) return !key || key === "attendance";
    if (!key) return true;                          // no key (Home) → always
    if (/admin|owner/i.test(CU().role || "") || CU().owner) return true;  // Admin/Owner → everything
    if (!access || !access[myRole]) return true;    // admin never saved a map → show all
    return access[myRole][key] !== false;           // saved map decides (admin's tick)
  };
  const rawGroups = [
    { h: "MAIN", items: [
      ["Home", <Home size={16} />, "/app", null],
      ["Customers", <Users size={16} />, "/app/customers", "customers"],
      ["Near By Customers", <MapPin size={16} />, "/app/nearby", "nearby"],
      ["Near By Projects", <Building2 size={16} />, "/app/nearby-projects", "nearbyProjects"],
    ] },
    { h: "WORK", items: [
      ["Enquiry", <FileText size={16} />, "/app/m/enquiry", "enquiry"],
      ["Quotation", <FileText size={16} />, "/app/m/quotation", "quotation"],
      ["Project Projection", <Building2 size={16} />, "/app/m/projectProjection", "projectProjection"],
      ["Export Projects", <Building2 size={16} />, "/app/m/exportProjects", "exportProjects"],
      ["Sales to Spec", <ClipboardList size={16} />, "/app/m/salesToSpec", "salesToSpec"],
      ["Spec to Sales", <ClipboardList size={16} />, "/app/m/specToSales", "specToSales"],
      /* Specs-Hub — one entry, controlled by the admin's "Specs-Hub" tick in App
         Team-Access (not a hard role regex, which missed an HOD stored as role
         "HOD" with the vertical only in the designation). The screen shown still
         follows the person's vertical: a specs person creates & mails approved
         specs; a sales person acts on the ones mentioned to them. */
      ["Specs-Hub", <ClipboardList size={16} />, (roleKey() === "hod-spec" || roleKey() === "spec") ? "/app/specs-hub" : "/app/sales-hub", "specsHub"],
      ["Expense", <Wallet size={16} />, "/app/m/expense", "expense"],
      ["Leave", <CalendarDays size={16} />, "/app/leave", "leave"],
      ["Special Working", <CalendarCheck size={16} />, "/app/off-day-work", "leave"],
    ] },
    { h: "MANAGEMENT", items: [
      ["Target", <Target size={16} />, "/app/target", "target"],
      ["Team Performance", <Users size={16} />, "/app/team", "teamPerformance"],
      ["Team Tracking", <MapPin size={16} />, "/app/team-tracking", "teamTracking"],
      ["Team Customers Tracking", <Users size={16} />, "/app/team-customers", "teamCustomers"],
      ["Leave Approval", <CalendarDays size={16} />, "/app/leave-approval", "leaveApproval"],
      ["Special Working Approval", <CalendarCheck size={16} />, "/app/off-day-approval", "leaveApproval"],
      ["Attendance", <CalendarCheck size={16} />, "/app/attendance", "attendance"],
      ["Task", <ClipboardList size={16} />, "/app/m/task", "task"],
      ["Beat Plan", <CalendarDays size={16} />, "/app/beat-plan", "beatPlan"],
      ["Biltrax", <Building2 size={16} />, "/app/biltrax", "biltrax"],
      ["Price List", <Wallet size={16} />, "/app/price-list", null],
      ["Resources & Links", <FileText size={16} />, "/app/resources", "resources"],
      /* last in the menu on purpose — it is where you go when something else
         on this list is not working */
      ["Support & Help", <LifeBuoy size={16} />, "/app/help", null],
    ] },
  ];
  const groups = rawGroups.map((g) => ({ ...g, items: g.items.filter(([, , , key]) => canSee(key)) })).filter((g) => g.items.length);
  return (
    <div className="f-sheet-mask" onClick={close} style={{ zIndex: 60 }}>
      <div className="f-menu" onClick={(e) => e.stopPropagation()}>
        <div className="f-menu-head">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
            <div>
              <div style={{ background: "#fff", borderRadius: 10, padding: "6px 10px", display: "inline-block", marginBottom: 10 }}>
                <img src={logoImg} alt="Eurobond" style={{ height: 26, display: "block" }} />
              </div>
              <div style={{ fontFamily: "Bricolage Grotesque", fontWeight: 800, fontSize: 16 }}>{CU().name}</div>
              <div style={{ fontSize: 11.5, opacity: 0.85 }}>{(CU().code || CU().mobile || "")} · {(CU().designation || CU().role || "Field")}</div>
            </div>
            <button onClick={close} style={{ background: "rgba(255,255,255,0.2)", border: "none", color: "#fff", width: 30, height: 30, borderRadius: 9, cursor: "pointer", display: "grid", placeItems: "center" }}><X size={16} /></button>
          </div>
        </div>
        <div style={{ padding: "10px 0", overflowY: "auto", flex: 1 }}>
          {groups.map((g) => (
            <div key={g.h}>
              <div style={{ padding: "10px 18px 4px", fontSize: 10.5, fontWeight: 800, letterSpacing: 1, color: "var(--muted)" }}>{g.h}</div>
              {g.items.map(([t, ic, to]) => (
                <button key={t} className="f-menu-item" onClick={() => { close(); nav(to); }}>
                  <span className="ic">{ic}</span> {t} <ChevronRight size={14} style={{ marginLeft: "auto", color: "var(--muted)" }} />
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}


/* ------------------------------------------------ GENERIC FIELD MODULES ------------------------------------------------ */
/* App modules read the SAME config as the admin backend, so fields match exactly.
   Only modules with app:true are exposed in the field app. */

const APP_MODS = Object.fromEntries(Object.entries(MODULES).filter(([, c]) => c.app));

/* ---- App Sales-to-Spec / Spec-to-Sales: View / Reply / Remention ---- */
function FieldSpecThreadList({ mod }) {
  const isS2S = mod === "salesToSpec";   // sales->spec (spec person replies Approved)
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState("All");
  const [viewRec, setViewRec] = useState(null);
  const [replyRec, setReplyRec] = useState(null);
  const [rementRec, setRementRec] = useState(null);
  const me = CU().name;

  /* Only the rows this person is named on, picked out by the database.

     This used to ask for every row in the module and then keep the ones that
     named this person — the whole company's records, with every message inside
     them, downloaded to show three. That is what made this screen slow to open,
     and other people's records had no business being on the phone at all. */
  /* a HOD / Sub HOD sees the whole TEAM's tasks here, not only their own — the
     team set comes from the server (created by OR assigned to a team member) and
     is merged with this person's own involved rows */
  const isHodUser = /hod/i.test(`${CU().role || ""} ${CU().designation || ""}`);
  const load = () => {
    const mine = api.list(mod, false, { involved: true }).then((d) => d.records || []).catch(() => []);
    if (mod === "task" && isHodUser) {
      const team = api.list("task", false, { team: true }).then((d) => d.records || []).catch(() => []);
      return Promise.all([mine, team]).then(([a, b]) => {
        const byId = {};
        [...a, ...b].forEach((r) => { byId[r.id] = { _id: r.id, ...r.data }; });
        setRows(Object.values(byId));
      }).catch(() => setRows([]));
    }
    return mine.then((recs) => setRows(recs.map((r) => ({ _id: r.id, ...r.data })))).catch(() => setRows([]));
  };
  useEffect(() => { load(); }, [mod]);
  useAppRefresh(load);

  const [q, setQ] = useState("");
  const STATUSES = isS2S ? ["All", "Pending", "Process", "Approved"] : ["All", "Pending", "Process", "Win"];
  const filtered = (rows || []).filter((r) => (filter === "All" || (r.status || "Pending") === filter) && rowHit(r, q));
  /* ten at a time — see usePhonePager */
  const pager = usePhonePager(filtered, 10, filter + q);
  const sColor = (s) => s === "Approved" || s === "Win" ? "#1f9d55" : s === "Process" ? "#e08600" : "#3949ab";

  return (
    <>
      <ScreenHead title={isS2S ? "Sales to Spec" : "Spec to Sales"} />
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        <FSearch value={q} onChange={setQ} placeholder="Search…" />
        <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
          {STATUSES.map((s) => (
            <button key={s} onClick={() => setFilter(s)} style={{ padding: "7px 13px", borderRadius: 8, border: "none", fontWeight: 700, fontSize: 12, cursor: "pointer", background: filter === s ? "var(--navy)" : "#eef1ff", color: filter === s ? "#fff" : "var(--navy)" }}>{s}</button>
          ))}
        </div>
        {rows === null ? <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        : filtered.length === 0 ? <div style={{ textAlign: "center", color: "var(--muted)", padding: 30, fontSize: 13 }}>Nothing here yet.</div>
        : pager.slice.map((r, i) => {
          const iAmReceiver = isS2S ? (r.specPerson === me) : (r.salesPerson === me);
          return (
          <div key={i} style={{ background: "#fff", borderRadius: 12, padding: "12px 14px", marginBottom: 8, boxShadow: "var(--shadow)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontWeight: 800, fontSize: 14 }}>{r.projectName || r.project || "Project"}</span>
              <span style={{ background: sColor(r.status), color: "#fff", padding: "2px 10px", borderRadius: 8, fontSize: 11.5, fontWeight: 800 }}>{r.status || "Pending"}</span>
            </div>
            <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 4 }}>
              {isS2S ? `From ${r.salesPerson || r.createdBy} → ${r.specPerson}` : `From ${r.specPerson || r.createdBy} → ${r.salesPerson}`}
              {r.city ? " · " + r.city : ""}
            </div>
            <div style={{ display: "flex", gap: 7, marginTop: 10, flexWrap: "wrap" }}>
              <button onClick={async () => {
                /* full record so several attachments don't come back blank */
                try { const d = await api.get(mod, r._id); setViewRec({ _id: d.record.id, ...d.record.data }); }
                catch { setViewRec(r); }
              }} style={pBtn("#3949ab")}>👁 View</button>
              {iAmReceiver && <button onClick={() => setReplyRec(r)} style={pBtn("#1f9d55")}>💬 Reply</button>}
              {iAmReceiver && <button onClick={() => setRementRec(r)} style={pBtn("#8854d0")}>🔁 Remention</button>}
            </div>
          </div>
          );
        })}
        <PhonePager pager={pager} />
      </div>
      {viewRec && <ProjectView rec={viewRec} mod={mod} onClose={() => setViewRec(null)} />}
      {replyRec && <SpecReply rec={replyRec} mod={mod} isS2S={isS2S} onClose={() => setReplyRec(null)} onSaved={() => { setReplyRec(null); load(); }} />}
      {rementRec && <SpecRemention rec={rementRec} mod={mod} isS2S={isS2S} onClose={() => setRementRec(null)} onSaved={() => { setRementRec(null); load(); }} />}
    </>
  );
}

function SpecReply({ rec, mod, isS2S, onClose, onSaved }) {
  /* S2S: In-process / Approved(grade+colour). SP2S: In-process / Win(sqm+sales) */
  const [status, setStatus] = useState("Process");
  const [remark, setRemark] = useState("");
  const [grade, setGrade] = useState(rec.colourApproved ? "" : "");
  const [colour, setColour] = useState(rec.colourApproved || "");
  const [gradeNames, setGradeNames] = useState([]);
  const [colourMap, setColourMap] = useState({});
  const [sqm, setSqm] = useState(rec.sqmApproved || "");
  const [sales, setSales] = useState(rec.salesDone || "");
  const [busy, setBusy] = useState(false);
  const [replyDoc, setReplyDoc] = useState("");     // optional attachment with the reply
  const [upBusy, setUpBusy] = useState(false);
  const doneLabel = isS2S ? "Approved" : "Win";

  useEffect(() => { api.productNames && api.productNames().then((d) => setGradeNames(d.names || [])).catch(() => {}); }, []);
  const loadColours = async (name) => { if (!name || colourMap[name]) return; try { const d = await api.productsByName(name); setColourMap((m) => ({ ...m, [name]: d.rows || [] })); } catch {} };

  const save = async () => {
    setBusy(true);
    try {
      const patch = { ...rec, status };
      patch.replies = [...(rec.replies || []), { by: CU().name, status, remark, attachment: replyDoc || "", at: new Date().toLocaleString("en-IN") }];
      if (replyDoc) patch.replyAttachment = replyDoc;
      if (status === "Approved") { patch.colourApproved = colour; patch.gradeApproved = grade; patch.sqmApproved = sqm; }
      if (status === "Win") { patch.sqmApproved = sqm; patch.salesDone = sales; }
      if (remark) patch.lastRemark = remark;
      await api.update(mod, rec._id, patch);
      /* notify the original sender */
      const notifyTo = isS2S ? (rec.salesPerson || rec.createdBy) : (rec.specPerson || rec.createdBy);
      try { await api.create("notification", { title: `Reply: ${status}`, message: `${CU().name} marked "${rec.projectName}" as ${status}${remark ? " - " + remark : ""}`, to: notifyTo, link: `/app/m/${mod}`, at: new Date().toISOString() }); } catch {}
      /* reflect status + approved product back on the project projection.
         MERGE with the existing project so we don't wipe createdBy/name/etc. */
      if (rec.projId) {
        try {
          const pd = await api.list("projectProjection", false);
          const proj = (pd.records || []).find((x) => String(x.id) === String(rec.projId));
          if (proj) {
            const merged = { ...proj.data, specReplyStatus: status, replyBy: CU().name, replyRemark: remark || "", replyAttachment: replyDoc || proj.data.replyAttachment || "" };
            if (status === "Approved") {
              /* add approved grade/colour straight into the project's products list */
              merged.items = [...(proj.data.items || []).filter((it) => it.grade), { grade, colourCode: colour, qty: sqm || "", approved: true, approvedBy: CU().name }];
              merged.sqmApproved = sqm;
            }
            await api.update("projectProjection", rec.projId, merged);
          }
        } catch {}
      }
      onSaved();
    } catch (e) { alert(e.message); setBusy(false); }
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.55)", zIndex: 9999, display: "grid", placeItems: "center", padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, maxWidth: 410, width: "100%", maxHeight: "88vh", overflowY: "auto", padding: 18 }}>
        <h3 style={{ marginTop: 0 }}>Reply</h3>
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          {["Process", doneLabel].map((s) => (
            <button key={s} onClick={() => setStatus(s)} style={{ flex: 1, padding: 10, borderRadius: 9, border: "none", fontWeight: 800, fontSize: 13, cursor: "pointer", background: status === s ? (s === "Process" ? "#e08600" : "#1f9d55") : "#eef1ff", color: status === s ? "#fff" : "var(--navy)" }}>{s === "Process" ? "In Process" : s}</button>
          ))}
        </div>
        {status === "Process" && (<>
          <label style={{ fontWeight: 700, fontSize: 13 }}>Remark</label>
          <textarea value={remark} onChange={(e) => setRemark(e.target.value)} rows={3} style={{ width: "100%", marginBottom: 10 }} />
        </>)}
        {status === "Approved" && (<>
          <label style={{ fontWeight: 700, fontSize: 13 }}>Grade Name (Product)</label>
          <SearchSelect value={grade} onChange={(v) => { setGrade(v); loadColours(v); }} options={gradeNames} placeholder="Search product…" />
          <div style={{ height: 8 }} />
          <label style={{ fontWeight: 700, fontSize: 13 }}>Colour Approved</label>
          <SearchSelect value={colour} onChange={setColour} options={(colourMap[grade] || []).map((c) => c.colourCode || c.code || c.colour)} placeholder="Search colour…" disabled={!grade} />
          <div style={{ height: 8 }} />
          <label style={{ fontWeight: 700, fontSize: 13 }}>Sq Meter Approved</label>
          <input inputMode="numeric" value={sqm} onChange={(e) => setSqm(e.target.value.replace(/\D/g, ""))} style={{ width: "100%", marginBottom: 8 }} />
          <label style={{ fontWeight: 700, fontSize: 13 }}>Remark (optional)</label>
          <textarea value={remark} onChange={(e) => setRemark(e.target.value)} rows={2} style={{ width: "100%", marginBottom: 10 }} />

          <label style={{ fontWeight: 700, fontSize: 13 }}>Attachment (optional)</label>
          <input type="file" accept="image/*,application/pdf" style={{ marginBottom: 6 }}
            onChange={async (e) => {
              const f = e.target.files && e.target.files[0]; if (!f) return;
              setUpBusy(true);
              try { const u = await api.uploadCompressed(f, "specReply"); setReplyDoc(u.url || u.path || ""); }
              catch (er) { alert("Upload failed: " + er.message); }
              setUpBusy(false);
            }} />
          {upBusy && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>Uploading…</div>}
          {replyDoc && <div style={{ fontSize: 12, color: "#1f9d55", marginBottom: 10 }}>✓ Attached <span onClick={() => openAppPhoto(replyDoc)} style={{ color: "var(--accent)", cursor: "pointer", marginLeft: 6 }}>View</span></div>}
        </>)}
        {status === "Win" && (<>
          <label style={{ fontWeight: 700, fontSize: 13 }}>Sq Meter</label>
          <input inputMode="numeric" value={sqm} onChange={(e) => setSqm(e.target.value.replace(/\D/g, ""))} style={{ width: "100%", marginBottom: 8 }} />
          <label style={{ fontWeight: 700, fontSize: 13 }}>Sales Done (₹)</label>
          <input inputMode="numeric" value={sales} onChange={(e) => setSales(e.target.value.replace(/\D/g, ""))} style={{ width: "100%", marginBottom: 8 }} />
          <label style={{ fontWeight: 700, fontSize: 13 }}>Remark (optional)</label>
          <textarea value={remark} onChange={(e) => setRemark(e.target.value)} rows={2} style={{ width: "100%", marginBottom: 10 }} />

          <label style={{ fontWeight: 700, fontSize: 13 }}>Attachment (optional)</label>
          <input type="file" accept="image/*,application/pdf" style={{ marginBottom: 6 }}
            onChange={async (e) => {
              const f = e.target.files && e.target.files[0]; if (!f) return;
              setUpBusy(true);
              try { const u = await api.uploadCompressed(f, "specReply"); setReplyDoc(u.url || u.path || ""); }
              catch (er) { alert("Upload failed: " + er.message); }
              setUpBusy(false);
            }} />
          {upBusy && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>Uploading…</div>}
          {replyDoc && <div style={{ fontSize: 12, color: "#1f9d55", marginBottom: 10 }}>✓ Attached <span onClick={() => openAppPhoto(replyDoc)} style={{ color: "var(--accent)", cursor: "pointer", marginLeft: 6 }}>View</span></div>}
        </>)}
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 11, borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, cursor: "pointer" }}>Cancel</button>
          <button onClick={save} disabled={busy} style={{ flex: 1, padding: 11, borderRadius: 10, border: "none", background: "var(--navy)", color: "#fff", fontWeight: 800, cursor: "pointer" }}>{busy ? "Sending…" : "Send"}</button>
        </div>
      </div>
    </div>
  );
}

function SpecRemention({ rec, mod, isS2S, onClose, onSaved }) {
  const [users, setUsers] = useState([]);
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const roleWord = isS2S ? "spec" : "sales";
  useEffect(() => {
    api.listUsers().then((d) => {
      const us = (d.users || []).filter((u) => u.status == 1);
      setUsers(us.filter((u) => `${u.role || ""} ${u.designation || ""}`.toLowerCase().includes(roleWord)).map((u) => u.name));
    }).catch(() => {});
  }, []);
  const save = async () => {
    if (!to) { alert("Select a person"); return; }
    setBusy(true);
    try {
      /* move to the new person + remove from current (change the tagged field) */
      const patch = { ...rec };
      if (isS2S) patch.specPerson = to; else patch.salesPerson = to;
      patch.rementionHistory = [...(rec.rementionHistory || []), { from: CU().name, to, at: new Date().toLocaleString("en-IN") }];
      await api.update(mod, rec._id, patch);
      /* reflect on project projection */
      if (rec.projId) { try { await api.update("projectProjection", rec.projId, isS2S ? { specPerson: to } : { salesPerson: to }); } catch {} }
      try { await api.create("notification", { title: "Project Re-mentioned to you", message: `${CU().name} moved "${rec.projectName}" to you`, to, link: `/app/m/${mod}`, at: new Date().toISOString() }); } catch {}
      onSaved();
    } catch (e) { alert(e.message); setBusy(false); }
  };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.55)", zIndex: 9999, display: "grid", placeItems: "center", padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, maxWidth: 400, width: "100%", padding: 18 }}>
        <h3 style={{ marginTop: 0 }}>Re-mention</h3>
        <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 10 }}>Move this to another {isS2S ? "specification" : "sales"} person. It will be removed from you.</div>
        <label style={{ fontWeight: 700, fontSize: 13 }}>{isS2S ? "Specification" : "Sales"} Person</label>
        <SearchSelect value={to} onChange={setTo} options={users} placeholder="Search person…" />
        <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 11, borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, cursor: "pointer" }}>Cancel</button>
          <button onClick={save} disabled={busy || !to} style={{ flex: 1, padding: 11, borderRadius: 10, border: "none", background: "var(--navy)", color: "#fff", fontWeight: 800, cursor: "pointer" }}>{busy ? "Moving…" : "Re-mention"}</button>
        </div>
      </div>
    </div>
  );
}


function FieldModule({ mod }) {
  const cfg = APP_MODS[mod];
  const nav = useNavigate();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  /* Tasks split into Received (assigned to me by someone) and Sent (I created
     and assigned to others) — they used to be mixed in one list */
  const [taskTab, setTaskTab] = useState("Received");
  const meName = CU().name;
  const vrows = (rows || []).filter((r) => rowHit(r, q)).filter((r) => {
    if (mod !== "task") return true;
    const mine = (r.createdBy || "") === meName;
    return taskTab === "Sent" ? mine : !mine;
  });
  /* ten at a time — see usePhonePager */
  const pager = usePhonePager(vrows, 10, mod + q + taskTab);
  /* the phone's own reminders for anything with time still running */
  useEffect(() => {
    if (mod !== "task" || !rows || !rows.length) return;
    ebScheduleTaskAlarms(rows);
  }, [mod, rows]);
  /* the whole load, kept in one place so Refresh can run it again */
  const loadModule = () => {
    setRows(null);
    if (cfg.salesView) {
      api.list(mod, false).then((d) => {
        let list = (d.records || []).map((r) => ({ _id: r.id, ...r.data }));
        const myCity = (CU().city || "").toLowerCase();
        list = list.filter((r) => (r.city || "").toLowerCase() === myCity);
        setRows(list);
      }).catch(() => setRows([]));
    } else if (mod === "salesToSpec" || mod === "specToSales" || mod === "task") {
      /* The person who made the entry and the person it names both see it.
         The database picks those rows; the phone used to fetch the module whole
         and sift it, which is why these screens were the slow ones. */
      api.list(mod, false, { involved: true }).then((d) => {
        setRows((d.records || []).map((r) => ({ _id: r.id, ...r.data })));
      }).catch(() => setRows([]));
    } else {
      api.list(mod, true).then((d) => setRows((d.records || []).map((r) => ({ _id: r.id, ...r.data })))).catch(() => setRows([]));
    }
  };
  useEffect(() => { loadModule(); /* eslint-disable-next-line */ }, [mod]);
  useAppRefresh(loadModule);

  if (!cfg) return <><ScreenHead title="Not found" /></>;
  const primary = cfg.columns.find((c) => !["id", "createdAt", "createdBy", "status"].includes(c.key))?.key || "id";
  const subCols = cfg.columns.filter((c) => !["id", "createdAt", "createdBy", "status", primary].includes(c.key)).slice(0, 2);

  return (
    <>
      <ScreenHead title={cfg.appLabel || cfg.crumb} right={(cfg.appReadOnly || mod === "salesToSpec" || mod === "specToSales" || mod === "projectProjection") ? null : <button className="f-submit" style={{ padding: "8px 14px", fontSize: 12.5 }} onClick={() => nav(`/app/m/${mod}/new`)}>+ Add</button>} />
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        {mod === "task" && (
          <div style={{ display: "flex", gap: 6, background: "#eef1ff", borderRadius: 10, padding: 4, marginBottom: 12 }}>
            {["Received", "Sent"].map((t) => {
              const on = taskTab === t;
              return (
                <button key={t} onClick={() => setTaskTab(t)}
                  style={{ flex: 1, padding: "8px 6px", borderRadius: 7, border: "none", fontWeight: 800, fontSize: 12.5,
                    background: on ? "var(--navy)" : "transparent", color: on ? "#fff" : "var(--navy)" }}>
                  {t}
                </button>
              );
            })}
          </div>
        )}
        {rows !== null && rows.length > 0 && <FSearch value={q} onChange={setQ} placeholder={"Search " + (cfg.appLabel || cfg.crumb || "") + "…"} />}
        {rows === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : vrows.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--muted)", padding: 30, fontSize: 13 }}>{q ? "No matches." : "No records yet. Tap + Add to create one."}</div>
        ) : pager.slice.map((r, i) => (
          <div key={i} onClick={() => {
            if (mod === "task" || mod === "projectProjection" || cfg.isSpecThread) nav(`/app/thread/${mod}/${r._id}`);
          }} style={{ background: "#fff", borderRadius: 12, padding: "12px 14px", marginBottom: 8, boxShadow: "var(--shadow)", cursor: (cfg.isSpecThread || mod === "task" || mod === "projectProjection") ? "pointer" : "default" }}>
            {r.photo && <img src={r.photo} alt="" style={{ width: "100%", borderRadius: 10, marginBottom: 8, maxHeight: 180, objectFit: "cover" }} />}
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 13.5, gap: 8 }}>
              <span>{r[primary] || cfg.appLabel}</span>
              <span style={{ color: "#c99400", fontSize: 12, whiteSpace: "nowrap" }}>{r.status || ""}</span>
            </div>
            {mod === "task" && <div style={{ marginTop: 6 }}><TaskClock row={r} /></div>}
            <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 4 }}>
              {r.id ? r.id + " · " : ""}{subCols.map((c) => r[c.key]).filter(Boolean).join(" · ") || r.createdAt || ""}
            </div>
            {(cfg.salesView || r.mobile || r.contact) && (
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                {r.mobile && <button onClick={(e) => { e.stopPropagation(); window.location.href = `tel:${r.mobile}`; }} style={actBtn("#1f9d55")}>📞 Call</button>}
                {r.mobile && <button onClick={(e) => { e.stopPropagation(); window.open(`https://wa.me/91${r.mobile}`, "_blank"); }} style={actBtn("#25d366")}>💬 WhatsApp</button>}
                {r.attachment && <button onClick={(e) => { e.stopPropagation(); openAppPhoto(r.attachment); }} style={actBtn("#3949ab")}>📎 File</button>}
              </div>
            )}
          </div>
        ))}
        <PhonePager pager={pager} />
      </div>
    </>
  );
}

function FieldModuleNew({ mod }) {
  const cfg = APP_MODS[mod];
  const nav = useNavigate();
  const [f, setF] = useState({});
  const [busy, setBusy] = useState(false);
  const [userOpts, setUserOpts] = useState([]);
  const [specOpts, setSpecOpts] = useState([]);
  const [photo, setPhoto] = useState(null);
  const [photoUrl, setPhotoUrl] = useState("");
  const [upBusy, setUpBusy] = useState(false);

  /* the whole person is kept, so a people field can be narrowed by their state */
  const [people, setPeople] = useState([]);
  useEffect(() => {
    if ((cfg?.form || []).some((x) => ["users", "specUsers", "userStates"].includes(x.optionsSource))) {
      api.listUsers().then((d) => {
        const act = (d.users || []).filter((u) => u.status == 1);
        setPeople(act);
        setUserOpts(act.map((u) => u.name));
        setSpecOpts(act.filter((u) => `${u.role || ""} ${u.designation || ""}`.toLowerCase().includes("spec")).map((u) => u.name));
      }).catch(() => {});
    }
  }, [mod]);

  const doUpload = async (file) => {
    if (!file) return;
    setPhoto(file); setUpBusy(true);
    try { const r = await api.uploadPhoto(file, mod); setPhotoUrl(r.url); }
    catch (e) { alert("Photo upload failed: " + e.message); }
    setUpBusy(false);
  };

  if (!cfg) return <><ScreenHead title="Not found" /></>;
  const fields = cfg.form || [];
  const missing = fields.filter((x) => x.required && !f[x.name]);
  const firstTab = cfg.tabs?.[0]?.key || "Pending";

  return (
    <>
      <ScreenHead title={"Add " + (cfg.appLabel || cfg.crumb)} />
      <div className="f-form">
        {fields.map((x) => {
          /* A State field offers the states the people are in; a people field
             below it then lists only that state's people. This renderer knew
             only "users" and "specUsers", so a State field fell through to a
             plain text box and had to be typed by hand. */
          const states = [...new Set(people.map((u) => (u.state || "").trim()).filter(Boolean))].sort();
          const pickedState = String(f.assignState || "").trim();
          const inState = pickedState ? people.filter((u) => (u.state || "").trim() === pickedState) : people;
          const opts = x.optionsSource === "users" ? inState.map((u) => u.name).filter(Boolean).sort()
            : x.optionsSource === "specUsers" ? specOpts
            : x.optionsSource === "userStates" ? states
            : x.options;
          return (
            <div key={x.name}>
              {/* a required field still empty is marked, so it is obvious which
                  one is holding the Submit button rather than just greyed out */}
              <label style={{ color: x.required && !f[x.name] ? "#c0392b" : undefined }}>
                {x.label} {x.required && <b style={{ color: "#c0392b" }}>*</b>}
              </label>
              {x.type === "multiuser" ? (
                <div style={{ marginBottom: 12 }}>
                  <MultiPeople value={f[x.name]} listValue={f[x.name + "List"]}
                    options={opts || []}
                    onChange={(line, list) => setF({ ...f, [x.name]: line, [x.name + "List"]: list })} />
                </div>
              ) : x.type === "files" ? (
                <div style={{ marginBottom: 12 }}>
                  <MultiFiles value={f[x.name]} onChange={(list) => setF({ ...f, [x.name]: list })} />
                </div>
              ) : opts ? (
                <select value={f[x.name] || ""}
                  /* the state only narrows the names on offer — anyone already
                     picked stays, so a task can hold people from two states */
                  onChange={(e) => setF({ ...f, [x.name]: e.target.value })}
                  style={{ width: "100%", marginBottom: 12 }}>
                  <option value="">{x.optionsSource === "userStates" ? "All states" : "Select"}</option>
                  {opts.map((o) => <option key={o}>{o}</option>)}
                </select>
              ) : x.type === "textarea" ? (
                <textarea rows={3} value={f[x.name] || ""} onChange={(e) => setF({ ...f, [x.name]: e.target.value })} style={{ width: "100%", marginBottom: 12 }} />
              ) : (
                <input type={x.type || "text"} value={f[x.name] || ""} onChange={(e) => setF({ ...f, [x.name]: e.target.value })} style={{ width: "100%", marginBottom: 12 }} />
              )}
            </div>
          );
        })}

        <label>Photo (optional)</label>
        <input type="file" accept="image/*" capture="environment" onChange={(e) => doUpload(e.target.files[0])} style={{ marginBottom: 6 }} />
        {upBusy && <div style={{ fontSize: 12, color: "var(--muted)" }}>Uploading photo…</div>}
        {photoUrl && <img src={photoUrl} alt="uploaded" style={{ width: "100%", borderRadius: 10, marginBottom: 8 }} />}

        {missing.length > 0 && (
          <div style={{ color: "#c0392b", fontSize: 12.5, fontWeight: 700, marginBottom: 8 }}>
            Please fill: {missing.map((x) => x.label).join(", ")}
          </div>
        )}
        <button
          className="f-submit" style={{ width: "100%", marginTop: 4, opacity: busy ? 0.7 : 1 }}
          /* Submit stays live so pressing it says what is missing — greyed
             out, it looked broken and nobody could tell which field held it */
          disabled={busy || upBusy}
          onClick={async () => {
            if (missing.length) {
              const names = missing.map((x) => x.label);
              alert(names.length === 1
                ? `${names[0]} is required.`
                : `Please fill these fields:\n\n• ${names.join("\n• ")}`);
              return;
            }
            setBusy(true);
            try {
              const seq = String(Date.now()).slice(-4);
              const autoId = cfg.idPrefix ? `${cfg.idPrefix}-${seq}` : undefined;
              const created = await api.create(mod, {
                ...(autoId ? { id: autoId } : {}),
                ...f,
                ...(photoUrl ? { photo: photoUrl } : {}),
                status: f.status || firstTab,
                createdBy: CU().name,
                createdAt: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
              });
              /* Site Project entry -> Project Projection record; spec mention unte
                 salesToSpec "Revert" record kuda create + spec person ki notification */
              if (mod === "projectProjection" && f.specPerson) {
                try {
                  const sts = await api.create("salesToSpec", {
                    id: "STS-" + String(Date.now()).slice(-4),
                    project: f.name, firm: f.firm, city: f.city, value: f.value,
                    help: f.specHelp || "", specPerson: f.specPerson,
                    ...(photoUrl ? { photo: photoUrl } : {}),
                    source: "Revert", projectionId: created && created.id ? created.id : "",
                    status: "Pending", createdBy: CU().name,
                    createdAt: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
                  });
                  await api.notify({ to: f.specPerson, title: "Sales to Spec — " + (f.name || ""), message: `${CU().name} tagged you: ${f.specHelp || ""}`, link: `/app/thread/salesToSpec/${sts && sts.id ? sts.id : ""}`, createdAt: new Date().toLocaleString("en-IN") });
                } catch {}
              }
              // sales to spec → notify tagged spec person, with link to open the thread
              if (mod === "salesToSpec" && f.specPerson) {
                try { await api.notify({ to: f.specPerson, title: "Sales to Spec — " + (f.project || ""), message: `${CU().name} tagged you: ${f.help || ""}`, link: `/app/thread/salesToSpec/${created && created.id ? created.id : ""}`, createdAt: new Date().toLocaleString("en-IN") }); } catch {}
              }
              // spec to sales → notify the sales person
              if (mod === "specToSales" && f.salesPerson) {
                try {
                  /* Only auto-create the paired Project Projection when there is a
                     real project name. Without this, a Spec→Sales entry with no
                     project typed was still writing a blank projectProjection row
                     (showed as an empty "--" project in admin). The sales person is
                     still notified either way. */
                  if (String(f.project || "").trim()) {
                    /* spec direct visit: projection record + sales person ki "Direct" entry */
                    const pj = await api.create("projectProjection", {
                      parentProjectId: rec._id,   // so deleting one removes the pair
                      id: "PPJ-" + String(Date.now()).slice(-4),
                      projectName: f.project, name: f.project,
                      firmName: f.firm || "", firm: f.firm || "",
                      city: f.city || "", value: f.value || "",
                      helpNeeded: f.help || "", details: f.help || "",
                      visitDate: new Date().toISOString().slice(0, 10),
                      isSpec: true, salesPerson: f.salesPerson || "",
                      status: "Open", source: "Direct",
                      ...(photoUrl ? { photo: photoUrl } : {}),
                      createdBy: CU().name,
                      createdAt: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
                    });
                    await api.create("salesToSpec", {
                      id: "STS-" + String(Date.now()).slice(-4),
                      project: f.project, help: f.help || "", specPerson: CU().name, salesPerson: f.salesPerson,
                      ...(photoUrl ? { photo: photoUrl } : {}),
                      source: "Direct", projectionId: pj && pj.id ? pj.id : "",
                      status: "Approved", createdBy: CU().name,
                      createdAt: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
                    });
                  }
                  await api.notify({ to: f.salesPerson, title: "Spec to Sales — " + (f.project || ""), message: `${CU().name}: ${f.help || ""}`, link: `/app/thread/specToSales/${created && created.id ? created.id : ""}`, createdAt: new Date().toLocaleString("en-IN") });
                } catch {}
              }
              // site project with specification help → notify spec person
              if (false) {
                try { await api.notify({ to: f.specPerson, title: "Specification help — " + (f.name || "Project"), message: `${CU().name} needs spec help on "${f.name}": ${f.specHelp}`, link: "/app/m/salesToSpec", createdAt: new Date().toLocaleString("en-IN") }); } catch {}
              }
              // task → notify the assignee
              if (mod === "task" && f.assignee) {
                try { await api.notify({ to: f.assignee, title: "New task assigned", message: `${CU().name} assigned you: ${f.title || "a task"}`, link: "/app/m/task", createdAt: new Date().toLocaleString("en-IN") }); } catch {}
              }
              nav(`/app/m/${mod}`);
            } catch (e) { alert(e.message); setBusy(false); }
          }}
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </>
  );
}

/* Which notices carry a face.

   A notice one person sent another shows that person's photo; everything else —
   a holiday, an announcement, anything the system raised — keeps the Eurobond
   logo it has always had. The two are told apart by where the notice points,
   not by its wording: an announcement that happens to mention a task is still
   an announcement. */
const PERSON_NOTIF = /^\/app\/(m\/(task|projectProjection|salesToSpec|specToSales|quotation)|thread\/|leave-approval|leave$)/i;
/* A birthday wish is person to person as well, and it points at this screen —
   which is where the holidays and announcements point too — so it cannot be
   told apart by its address. Its title is what names it. */
const WISH_TITLE = /(birthday|anniversary) wishes/i;
function notifSender(n) {
  if (!n || n._bday || n._anniv) return "";
  const from = String(n.from || "").trim();
  if (!from) return "";
  if (WISH_TITLE.test(String(n.title || ""))) return from;
  return PERSON_NOTIF.test(String(n.link || "")) ? from : "";
}

function FieldNotifications() {
  const nav = useNavigate();
  const people = useDirectory();
  const [bday, setBday] = useState(null);
  const [anniv, setAnniv] = useState(null);
  const [rows, setRows] = useState(null);
  const [read, setRead] = useState(() => getReadIds());
  const [dismissed, setDismissed] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem("eb_notif_dismissed") || "[]")); } catch { return new Set(); }
  });

  const loadNotifs = () => api.myNotifications().then((d) => {
      const me = CU();
      const mine = (d.records || [])
        .map((r) => ({ _id: String(r.id), ...r.data }))
        .filter((n) => isMine(n, me))
        .filter((n) => !(Array.isArray(n.dismissedBy) && n.dismissedBy.includes(me.name)));
      setRows(mine);
      if (mine.length) markRead(mine.map((n) => n._id));
    }).catch(() => setRows([]));
  useEffect(() => { loadNotifs(); /* eslint-disable-next-line */ }, []);
  useAppRefresh(() => { setRows(null); loadNotifs(); });

  const [detail, setDetail] = useState(null);

  const open = (n) => {
    /* a birthday opens the full-screen greeting, and is left in the list so it
       can be opened again for the rest of the day */
    if (n._bday || n._anniv) {
      if (n._bday) setBday(n._bday); else setAnniv(n._anniv);
      /* read, so the bell stops counting it — but left in the list, so the
         greeting can be opened again for the rest of the day */
      markRead(n._id);
      setRead(getReadIds());
      return;
    }
    markRead(n._id);
    setRead(getReadIds());
    /* Opening a notice marks it READ (the bell stops counting it) but leaves it
       in the list, shown as read, so it stays visible for a while instead of
       vanishing the moment it is tapped once. It auto-hides after a few days
       (see `visible` below); "Clear" / "Clear all" still remove it at once. */
    /* a Chitra-prepared report (weekend report) opens the Chitra chat with the
       full report shown, instead of navigating to a screen */
    if (n.openChitra && (n.report || n.reportHtml)) { window.dispatchEvent(new CustomEvent("eb-open-chitra", { detail: { report: n.report, reportHtml: n.reportHtml } })); return; }
    const raw = String(n.link || "");

    /* A message in a conversation opens that conversation — leave, project
       projection, sales to spec, spec to sales, task, whichever it belongs to.

       This is checked first, and the address is used exactly as it came. The
       mapping below matches on words found anywhere in the address, and
       "/app/thread/leave/12" contains the word "leave", so a message about a
       leave request used to open the leave list instead of the conversation it
       was about. */
    const thread = raw.match(/^\/app\/thread\/[^/]+\/[^/?#]+/);
    if (thread) { nav(thread[0]); return; }

    /* never open the admin panel from the field app — map admin links to app screens */
    let link = raw;
    if (link.includes("expense")) link = link.includes("/expense/format/") ? link : "/app/expense";
    else if (link.includes("enquiry")) link = "/app/m/enquiry";
    else if (link.includes("followup")) link = "/app/followup";
    /* The approval screen is matched before the plain leave list.
       "/app/leave-approval" contains the word "leave", so a HOD tapping a
       leave request was sent to their own leave list instead of the screen
       where the request is approved. */
    else if (link.includes("leave-approval")) link = "/app/leave-approval";
    else if (link.includes("leave")) link = "/app/leave";
    else if (link.includes("customer")) link = "/app/customers";
    /* a quotation notice carries the quotation with it, so it opens as a card
       here rather than dropping the person on the home screen with nothing */
    else if (link.includes("quotation")) { if (n.quotation) { setDetail(n); return; } link = "/app/m/quotation"; }
    else if (link.startsWith("/admin") || !link.startsWith("/app")) link = "";

    /* Nothing of its own to open — a holiday, an announcement, a note from the
       admin. The whole notice is shown here in full, the way a quotation notice
       is, rather than sending the reader to a screen that says nothing about it.
       Holidays were filed against the home screen and announcements against
       this screen, so neither address names a destination.

       Which notices these are is decided by the address alone. It used to also
       look for words like "holiday" or "announcement" anywhere in the title or
       message, so a real message that happened to mention a holiday was treated
       as a notice and the screen it pointed at never opened. */
    if (!link || link === "/app" || link === "/app/notifications") { setDetail(n); return; }
    nav(link);
  };

  const dismiss = (id) => {
    setDismissed((prev) => {
      const next = new Set(prev); next.add(String(id));
      localStorage.setItem("eb_notif_dismissed", JSON.stringify([...next]));
      return next;
    });
    /* remember it on the SERVER too, so a cleared notification does not come
       back after logging out and in again (or on another phone) */
    (async () => {
      try {
        if (String(id).startsWith("bday|")) return;   // worked out on the phone; there is no record to mark
        const rec = (rows || []).find((x) => String(x._id) === String(id));
        if (!rec) return;
        const by = new Set([...(rec.dismissedBy || []), CU().name]);
        await api.update("notification", id, { ...rec, dismissedBy: [...by] });
      } catch {}
    })();
    /* also mark read + seen so it never re-shows after re-login or re-fires as a phone notification */
    markRead(id);
    try {
      const seen = new Set(JSON.parse(localStorage.getItem("eb_seen_notif") || "[]"));
      seen.add(String(id));
      localStorage.setItem("eb_seen_notif", JSON.stringify([...seen].slice(-200)));
    } catch {}
  };

  /* Today's birthdays appear in this list as well, so the greeting can be
     opened again after the popup has been closed. They are worked out on the
     phone from the team directory rather than being written into the database:
     one record per person per reader would be thousands of rows a year, and
     everybody's phone already knows the dates. */
  const bdayRows = useMemo(() => {
    const today = new Date();
    return ebBirthdaysForMe(people, (CU() || {}).name, today).map((p) => ({
      _id: ebBdayId(p.name),
      _bday: p,
      title: p.isMe ? "Happy Birthday! 🎉" : `🎂 ${p.name}'s Birthday Today`,
      message: p.isMe
        ? "Wishing you a wonderful year ahead — from everyone at Eurobond."
        : `${p.name}${p.designation ? ` · ${p.designation}` : ""} — tap to send your wishes.`,
      link: "/app/notifications",
      createdAt: today.toLocaleDateString("en-GB"),
    }));
  }, [people]);

  /* and work anniversaries, read off the joining date the same way */
  const annivRows = useMemo(() => {
    const today = new Date();
    return ebAnnivsForMe(people, (CU() || {}).name, today).map((p) => ({
      _id: ebAnnivId(p.name),
      _anniv: p,
      title: p.isMe ? `Happy Work Anniversary! 🎊` : `🎊 ${p.name} — ${ebYearsText(p.years)} Today`,
      message: p.isMe
        ? `You complete ${ebYearsText(p.years)} at Eurobond today. Thank you for everything.`
        : `${p.name}${p.designation ? ` · ${p.designation}` : ""} completes ${ebYearsText(p.years)} — tap to send your wishes.`,
      link: "/app/notifications",
      createdAt: today.toLocaleDateString("en-GB"),
    }));
  }, [people]);

  /* how old a notice is, in days — read from its ISO stamp, else its createdAt
     (the app writes "12/10/2026, 3:00:32 pm", day first), else treat as new */
  const notifAgeDays = (n) => {
    const raw = String(n.at || n.createdAt || n.createdAt || "").trim();
    if (!raw) return 0;
    let d = null;
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) d = new Date(raw);
    else { const m = raw.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})/); if (m) d = new Date(+m[3], +m[2] - 1, +m[1]); else { const t = new Date(raw); d = isNaN(t) ? null : t; } }
    if (!d || isNaN(d)) return 0;
    return (Date.now() - d.getTime()) / 86400000;
  };
  const NOTIF_KEEP_DAYS = 7;
  /* show everything not explicitly cleared; a READ notice stays for a few days
     and then drops off on its own, so the list does not grow forever. Unread
     and birthday/anniversary notices always stay. */
  const visible = [...bdayRows, ...annivRows, ...(rows || [])]
    .filter((n) => !dismissed.has(String(n._id)))
    .filter((n) => n._bday || n._anniv || !read.has(String(n._id)) || notifAgeDays(n) <= NOTIF_KEEP_DAYS);

  const clearAll = () => {
    if (!visible.length) return;
    if (!window.confirm("Clear all notifications?")) return;
    const ids = visible.map((n) => String(n._id));
    /* Record the clear on the SERVER as well. Without this it lived only in the
       phone's storage, so reinstalling the app brought every old notification
       back (uninstall wipes local storage, the server records stay). */
    (async () => {
      for (const n of visible) {
        if (n._bday || n._anniv) continue;
        try {
          const by = new Set([...(n.dismissedBy || []), CU().name]);
          await api.update("notification", n._id, { ...n, dismissedBy: [...by] });
        } catch {}
      }
    })();
    setDismissed((prev) => {
      const next = new Set(prev); ids.forEach((id) => next.add(id));
      localStorage.setItem("eb_notif_dismissed", JSON.stringify([...next]));
      return next;
    });
    markRead(ids);
    try {
      const seen = new Set(JSON.parse(localStorage.getItem("eb_seen_notif") || "[]"));
      ids.forEach((id) => seen.add(id));
      localStorage.setItem("eb_seen_notif", JSON.stringify([...seen].slice(-200)));
    } catch {}
  };

  return (
    <>
      <ScreenHead title={`Notifications${visible.length ? ` (${visible.length})` : ""}`} />
      {visible.length > 0 && (
        <div style={{ padding: "8px 16px 0", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          {/* how many there are — the screen never said, so there was no way
              to tell at a glance without counting the cards by hand */}
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)" }}>
            {visible.length} notification{visible.length === 1 ? "" : "s"}
          </div>
          <button onClick={clearAll} style={{ background: "#fdecec", color: "#c0392b", border: "none", borderRadius: 8, padding: "6px 12px", fontWeight: 700, fontSize: 12 }}>Clear All</button>
        </div>
      )}
      <div className="f-list-pad" style={{ paddingTop: 14 }}>
        {rows === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : visible.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--muted)", padding: 40, fontSize: 13 }}>
            <Bell size={34} style={{ opacity: 0.4, marginBottom: 10 }} />
            <div style={{ fontWeight: 700 }}>No notifications yet</div>
          </div>
        ) : visible.map((n, i) => {
          const unread = !read.has(String(n._id));
          const sender = n._bday ? n._bday.name : n._anniv ? n._anniv.name : notifSender(n);
          return (
            <SwipeNotif key={n._id || i} n={n} unread={unread}
              sender={sender}
              senderPhoto={sender ? ebPhotoOf(people, sender) : ""}
              onOpen={() => open(n)}
              onInfo={() => (n._bday ? setBday(n._bday) : n._anniv ? setAnniv(n._anniv) : setDetail(n))}
              onDismiss={() => dismiss(n._id)} />
          );
        })}
      </div>

      {bday && <BirthdayCard person={bday} onClose={() => setBday(null)} />}
      {anniv && <AnniversaryCard person={anniv} onClose={() => setAnniv(null)} />}

      {/* full-detail popup — used for Holiday / Announcement / Resource notices */}
      {detail && (
        <div onClick={() => setDetail(null)} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", zIndex: 9000, display: "grid", placeItems: "center", padding: 20 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 18, width: "100%", maxWidth: 380, maxHeight: "80vh", overflowY: "auto", boxShadow: "0 24px 60px rgba(0,0,0,.3)" }}>
            <div style={{ padding: "16px 18px", borderBottom: "1px solid #eef1f8", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
              <h3 style={{ margin: 0, fontSize: 16, color: "var(--navy)" }}>{detail.title || "Notification"}</h3>
              <button onClick={() => setDetail(null)} style={{ background: "none", border: "none", fontSize: 20, lineHeight: 1, cursor: "pointer", color: "#94a3b8" }}>×</button>
            </div>
            <div style={{ padding: "16px 18px" }}>
              {detail.about && (
                <div style={{ marginBottom: 10, background: "#eef2ff", color: "#3949ab", borderRadius: 9, padding: "7px 10px", fontSize: 12.5, fontWeight: 700 }}>
                  About: {detail.about}
                </div>
              )}
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: "#334155", whiteSpace: "pre-wrap" }}>{detail.message || detail.body || "—"}</p>
              {/* a quotation notice carries its figures, so they are laid out
                  here instead of leaving the reader with only a number */}
              {detail.quotation && (
                <div style={{ marginTop: 12, background: "#f6f8fd", border: "1px solid #e3e8f5", borderRadius: 12, padding: "12px 14px" }}>
                  {[
                    ["Quotation No", detail.quotation.quoteNo],
                    ["Customer", detail.quotation.party],
                    ["Project", detail.quotation.project],
                    ["Contact", detail.quotation.contact],
                    ["Grade", detail.quotation.grade],
                    ["Colour", detail.quotation.colour],
                    ["Rate / Sq.Ft", detail.quotation.rate ? `₹ ${detail.quotation.rate}` : ""],
                    ["Quantity", detail.quotation.qty],
                    ["Created by", detail.quotation.by],
                  ].filter(([, v]) => v).map(([k, v]) => (
                    <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12.5, padding: "3px 0" }}>
                      <span style={{ color: "var(--muted)" }}>{k}</span>
                      <b style={{ color: "#334155", textAlign: "right" }}>{v}</b>
                    </div>
                  ))}
                </div>
              )}
              {detail.date ? <div style={{ marginTop: 12, fontSize: 12.5, color: "var(--muted)" }}><b>Date:</b> {detail.date}</div> : null}
              {detail.at ? <div style={{ marginTop: 4, fontSize: 11.5, color: "var(--muted)" }}>{new Date(detail.at).toLocaleString("en-GB")}</div> : null}
            </div>
            <div style={{ padding: "0 18px 18px" }}>
              <button className="f-submit" style={{ width: "100%" }} onClick={() => setDetail(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* Swipe-left to dismiss (phone-style), tap to open */
function SwipeNotif({ n, unread, onOpen, onInfo, onDismiss, sender = "", senderPhoto = "" }) {
  const [dx, setDx] = useState(0);
  const startX = useRef(null);
  const moved = useRef(false);

  const onStart = (e) => { startX.current = (e.touches ? e.touches[0].clientX : e.clientX); moved.current = false; };
  const onMove = (e) => {
    if (startX.current == null) return;
    const x = (e.touches ? e.touches[0].clientX : e.clientX);
    const d = x - startX.current;
    if (Math.abs(d) > 6) moved.current = true;
    if (d < 0) setDx(Math.max(d, -140));
  };
  const onEnd = () => {
    if (dx < -80) { setDx(-400); setTimeout(onDismiss, 150); }
    else setDx(0);
    startX.current = null;
  };

  return (
    <div style={{ position: "relative", marginBottom: 8, borderRadius: 12, overflow: "hidden" }}>
      <div style={{ position: "absolute", inset: 0, background: "#e5484d", display: "flex", alignItems: "center", justifyContent: "flex-end", paddingRight: 20, color: "#fff", fontWeight: 800, fontSize: 13 }}>Delete ✕</div>
      <div
        onTouchStart={onStart} onTouchMove={onMove} onTouchEnd={onEnd}
        onMouseDown={onStart} onMouseMove={(e) => startX.current != null && onMove(e)} onMouseUp={onEnd} onMouseLeave={() => startX.current != null && onEnd()}
        onClick={() => { if (!moved.current) onOpen(); }}
        style={{
          background: "#fff", borderRadius: 12, padding: "12px 14px",
          boxShadow: "var(--shadow)", borderLeft: `4px solid ${unread ? "var(--accent)" : "#d7dce5"}`,
          cursor: "pointer", opacity: unread ? 1 : 0.72,
          transform: `translateX(${dx}px)`, transition: startX.current == null ? "transform .18s" : "none",
        }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          {/* a notice somebody sent carries their face; everything else keeps
              the company mark, exactly as before */}
          {(n.icon === "chitra" || n.from === "Chitra")
            ? <div style={{ width: 38, height: 38, minWidth: 38, borderRadius: "50%", background: "linear-gradient(135deg,#1b3a8f,#6c5ce7,#00b894)", display: "grid", placeItems: "center", flexShrink: 0, color: "#fff", fontWeight: 900, fontSize: 18, fontFamily: "'Bricolage Grotesque',sans-serif" }}>C</div>
            : sender
            ? <Avatar name={sender} photo={senderPhoto} size={38} />
            : /* everything the company sends keeps the small hex mark it always
                 had — the full logo was too big and read as a different brand */
              <div style={{ width: 38, height: 38, minWidth: 38, borderRadius: "50%", overflow: "hidden", background: "#fff", border: "1px solid #e6eaf4", display: "grid", placeItems: "center", flexShrink: 0 }}>
                <img src={hexLogo} alt="Eurobond" style={{ width: "66%", height: "66%", objectFit: "contain" }} />
              </div>}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              {unread && <span style={{ width: 7, height: 7, borderRadius: 4, background: "#e5484d", flexShrink: 0 }} />}
              <div style={{ fontWeight: unread ? 700 : 600, fontSize: 13.5, flex: 1 }}>{n.title || "Notification"}</div>
              {/* info: open the full text in a popup */}
              <button onClick={(e) => { e.stopPropagation(); onInfo && onInfo(); }}
                title="View details"
                style={{ background: "#eef2ff", color: "#4f46e5", border: "none", borderRadius: 999, width: 24, height: 24, fontWeight: 800, fontSize: 13, cursor: "pointer", flexShrink: 0, lineHeight: 1 }}>i</button>
            </div>
            <div style={{ color: "var(--muted)", fontSize: 12.5, marginTop: 3, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{n.message}</div>
            {sender && <div style={{ color: "var(--muted)", fontSize: 11, marginTop: 4, fontWeight: 700 }}>{sender}</div>}
            {n.createdAt && <div style={{ color: "var(--muted)", fontSize: 11, marginTop: 5 }}>{n.createdAt}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}


/* ------------------------------------------------ BIRTHDAY ------------------------------------------------
   A full-screen greeting with the person's photo.

   It appears once — the first time the app is opened on the day — and not
   again, however many times the app is opened or whichever screen is visited
   afterwards. That is what the stamp in storage is for: the day it was shown
   is written down, and a day already written down is skipped. Closing it does
   not lose the greeting: it stays in the notifications list for the rest of
   the day and opens again from there. */
function BirthdayCard({ person, onClose }) {
  const p = person || {};
  const first = String(p.name || "").trim().split(/\s+/)[0] || "";
  /* "Send Wishes" used to only close the card, which is not what the words
     say. It now sends the person a notice from whoever tapped it, once a day,
     and then says so rather than offering to send again. */
  const [wished, setWished] = useState(() => ebWishedSet().has(String(p.name || "").toLowerCase()));
  const [sending, setSending] = useState(false);
  const sendWish = async () => {
    if (p.isMe || wished || sending) { onClose && onClose(); return; }
    setSending(true);
    try {
      await api.notify({
        to: p.name,
        title: "🎉 Birthday Wishes",
        message: `${CU().name || "A colleague"} wished you a very happy birthday!`,
        link: "/app/notifications",
        at: new Date().toISOString(),
        createdAt: new Date().toLocaleString("en-IN"),
      });
      ebMarkWished(p.name);
      setWished(true);
    } catch (e) {
      alert("Could not send wishes: " + (e && e.message ? e.message : e));
    }
    setSending(false);
  };
  return (
    <div onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 11000, background: "rgba(12,18,45,.72)", display: "grid", placeItems: "center", padding: 18 }}>
      <div onClick={(e) => e.stopPropagation()}
        style={{ background: "#fff", borderRadius: 22, width: "100%", maxWidth: 360, overflow: "hidden", boxShadow: "0 30px 70px rgba(0,0,0,.4)", textAlign: "center" }}>
        <div style={{ background: "linear-gradient(140deg,#4b5cf0,#9333ea)", padding: "26px 20px 20px", color: "#fff", position: "relative" }}>
          <div style={{ position: "absolute", inset: 0, opacity: 0.25, fontSize: 30, letterSpacing: 10, lineHeight: "40px", overflow: "hidden", userSelect: "none" }}>
            🎉🎊🎈🎁🎉🎊🎈🎁🎉🎊🎈🎁🎉🎊🎈🎁
          </div>
          <div style={{ position: "relative" }}>
            <div style={{ width: 118, margin: "0 auto 12px" }}>
              <Avatar name={p.name} photo={p.photo} size={118} ring="rgba(255,255,255,.85)" />
            </div>
            <div style={{ fontSize: 34, lineHeight: 1 }}>🎂</div>
            <h2 style={{ margin: "10px 0 2px", fontSize: 22, fontFamily: "Bricolage Grotesque", fontWeight: 800 }}>
              Happy Birthday{first ? `, ${first}!` : "!"}
            </h2>
            <div style={{ fontSize: 13, opacity: 0.92, fontWeight: 600 }}>
              {p.designation || p.role || ""}{p.city ? ` · ${p.city}` : ""}
            </div>
          </div>
        </div>
        <div style={{ padding: "18px 22px 20px" }}>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: "#334155" }}>
            {p.isMe
              ? "Wishing you a wonderful year ahead. Thank you for everything you do — from everyone at Euro Panel Products."
              : `Today is ${p.name}'s birthday. Do send your wishes!`}
          </p>
          {p.isMe ? (
            <button className="f-submit" style={{ width: "100%", marginTop: 16 }} onClick={onClose}>Thank you 🎉</button>
          ) : wished ? (
            <>
              <div style={{ marginTop: 14, background: "#e8f7ee", color: "#1f7a44", borderRadius: 10, padding: "10px 12px", fontSize: 13, fontWeight: 700, textAlign: "center" }}>
                ✓ Your wishes have been sent
              </div>
              <button className="f-submit" style={{ width: "100%", marginTop: 10, background: "#64748b" }} onClick={onClose}>Close</button>
            </>
          ) : (
            <>
              <button className="f-submit" style={{ width: "100%", marginTop: 16 }} disabled={sending} onClick={sendWish}>
                {sending ? "Sending…" : "Send Wishes 🎉"}
              </button>
              <button onClick={onClose}
                style={{ width: "100%", marginTop: 8, padding: 11, borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, cursor: "pointer" }}>
                Later
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* The work anniversary card.

   Built like the birthday one and deliberately not the same colour, so a
   glance tells the two apart: a birthday is the warm violet, a year completed
   at the company is the house blue with the number of years on it. */
function AnniversaryCard({ person, onClose }) {
  const p = person || {};
  const first = String(p.name || "").trim().split(/\s+/)[0] || "";
  const years = Number(p.years) || 1;
  const [wished, setWished] = useState(() => ebWishedSet(ANNIV_WISH_KEY).has(String(p.name || "").toLowerCase()));
  const [sending, setSending] = useState(false);
  const sendWish = async () => {
    if (p.isMe || wished || sending) { onClose && onClose(); return; }
    setSending(true);
    try {
      await api.notify({
        to: p.name,
        title: "🎊 Work Anniversary Wishes",
        message: `${CU().name || "A colleague"} congratulated you on completing ${ebYearsText(years)} at Eurobond!`,
        link: "/app/notifications",
        at: new Date().toISOString(),
        createdAt: new Date().toLocaleString("en-IN"),
      });
      ebMarkWished(p.name, ANNIV_WISH_KEY);
      setWished(true);
    } catch (e) {
      alert("Could not send wishes: " + (e && e.message ? e.message : e));
    }
    setSending(false);
  };
  return (
    <div onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 11000, background: "rgba(12,18,45,.72)", display: "grid", placeItems: "center", padding: 18 }}>
      <div onClick={(e) => e.stopPropagation()}
        style={{ background: "#fff", borderRadius: 22, width: "100%", maxWidth: 360, overflow: "hidden", boxShadow: "0 30px 70px rgba(0,0,0,.4)", textAlign: "center" }}>
        <div style={{ background: "linear-gradient(140deg,#0d366b,#2b6fb8)", padding: "26px 20px 20px", color: "#fff", position: "relative" }}>
          <div style={{ position: "absolute", inset: 0, opacity: 0.22, fontSize: 28, letterSpacing: 10, lineHeight: "40px", overflow: "hidden", userSelect: "none" }}>
            🎊🏆✨🎉🎊🏆✨🎉🎊🏆✨🎉🎊🏆✨🎉
          </div>
          <div style={{ position: "relative" }}>
            <div style={{ width: 118, margin: "0 auto 12px" }}>
              <Avatar name={p.name} photo={p.photo} size={118} ring="rgba(255,255,255,.85)" />
            </div>
            {/* the number is the point of this card, so it is the biggest thing on it */}
            <div style={{ display: "inline-block", background: "rgba(255,255,255,.16)", border: "1.5px solid rgba(255,255,255,.5)",
              borderRadius: 999, padding: "4px 16px", fontSize: 15, fontWeight: 800, letterSpacing: ".02em" }}>
              🎊 {ebYearsText(years)}
            </div>
            <h2 style={{ margin: "10px 0 2px", fontSize: 21, fontFamily: "Bricolage Grotesque", fontWeight: 800 }}>
              {p.isMe ? `Congratulations${first ? `, ${first}!` : "!"}` : `${ebYearsText(years)} with us!`}
            </h2>
            <div style={{ fontSize: 13, opacity: 0.92, fontWeight: 600 }}>
              {p.isMe ? (p.designation || p.role || "") : p.name}{!p.isMe && p.designation ? ` · ${p.designation}` : ""}
            </div>
          </div>
        </div>
        <div style={{ padding: "18px 22px 20px" }}>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: "#334155" }}>
            {p.isMe
              ? `Today you complete ${ebYearsText(years)} at Euro Panel Products. Thank you for everything you have built with us — here's to the years ahead.`
              : `Today ${p.name} completes ${ebYearsText(years)} at Eurobond. Do send your congratulations!`}
          </p>
          {p.isMe ? (
            <button className="f-submit" style={{ width: "100%", marginTop: 16 }} onClick={onClose}>Thank you 🎊</button>
          ) : wished ? (
            <>
              <div style={{ marginTop: 14, background: "#e8f1fd", color: "#184f95", borderRadius: 10, padding: "10px 12px", fontSize: 13, fontWeight: 700, textAlign: "center" }}>
                ✓ Your wishes have been sent
              </div>
              <button className="f-submit" style={{ width: "100%", marginTop: 10, background: "#64748b" }} onClick={onClose}>Close</button>
            </>
          ) : (
            <>
              <button className="f-submit" style={{ width: "100%", marginTop: 16 }} disabled={sending} onClick={sendWish}>
                {sending ? "Sending…" : "Send Wishes 🎊"}
              </button>
              <button onClick={onClose}
                style={{ width: "100%", marginTop: 8, padding: 11, borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, cursor: "pointer" }}>
                Later
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* Shown by the app shell. Holds the queue of today's birthdays and the stamp
   that keeps it to one appearance a day. */
const BDAY_SHOWN_KEY = "eb_bday_shown_on";
const BDAY_NOTIF_KEY = "eb_bday_notified_on";
function BirthdayGreeter() {
  const people = useDirectory();
  const [queue, setQueue] = useState([]);
  /* the date this already ran for, not a plain flag: a phone that is never
     closed would otherwise never greet anybody again after the first day */
  const firedFor = useRef("");
  useEffect(() => {
    if (!people || !people.length) return;
    const today = new Date();
    const stamp = today.toLocaleDateString("en-CA");
    if (firedFor.current === stamp) return;
    if (ebStampDone(BDAY_SHOWN_KEY)) { firedFor.current = stamp; return; }
    /* both kinds share one queue and one stamp, so a day that is somebody's
       birthday and somebody else's anniversary shows the two cards one after
       the other rather than fighting over which gets the screen */
    const mine = [
      ...ebBirthdaysForMe(people, (CU() || {}).name, today),
      ...ebAnnivsForMe(people, (CU() || {}).name, today).map((p) => ({ ...p, _kind: "anniv" })),
    ];
    if (!mine.length) return;        // nothing today — the stamp is left for a day there is
    firedFor.current = stamp;
    /* The stamp is NOT written here.

       It used to be written the moment the greeting was worked out, so if the
       screen was replaced before it was drawn — which is what navigating away
       during start-up does — the day was already marked and the greeting never
       appeared again. It is written when the person closes it, which is the
       point at which they have actually seen it. */
    setQueue(mine);
    /* and once in the phone's own notification tray, so it is noticed even if
       the app is not being looked at */
    if (!ebStampDone(BDAY_NOTIF_KEY)) {
      ebStampSet(BDAY_NOTIF_KEY);
      const bdays = mine.filter((x) => x._kind !== "anniv");
      const annivs = mine.filter((x) => x._kind === "anniv");
      const me = bdays.find((x) => x.isMe);
      const others = bdays.filter((x) => !x.isMe);
      if (me) {
        phoneNotify("🎉 Happy Birthday!", "Wishing you a wonderful year ahead — Euro Panel Products.",
          { notifId: ebBdayId(me.name), link: "/app/notifications" });
      }
      if (others.length) {
        const names = others.map((x) => x.name).join(", ");
        phoneNotify("🎂 Birthday today", `${names} — tap to send your wishes.`,
          { notifId: ebBdayId(others[0].name), link: "/app/notifications" });
      }
      const meA = annivs.find((x) => x.isMe);
      const otherA = annivs.filter((x) => !x.isMe);
      if (meA) {
        phoneNotify("🎊 Happy Work Anniversary!", `You complete ${ebYearsText(meA.years)} at Eurobond today.`,
          { notifId: ebAnnivId(meA.name), link: "/app/notifications" });
      }
      if (otherA.length) {
        const names = otherA.map((x) => `${x.name} (${ebYearsText(x.years)})`).join(", ");
        phoneNotify("🎊 Work anniversary today", `${names} — tap to send your wishes.`,
          { notifId: ebAnnivId(otherA[0].name), link: "/app/notifications" });
      }
    }
  }, [people]);
  const close = () => {
    setQueue((q) => {
      const rest = q.slice(1);
      if (!rest.length) ebStampSet(BDAY_SHOWN_KEY);
      return rest;
    });
  };
  if (!queue.length) return null;
  return queue[0]._kind === "anniv"
    ? <AnniversaryCard person={queue[0]} onClose={close} />
    : <BirthdayCard person={queue[0]} onClose={close} />;
}


function FieldSpecThread({ id }) {
  const nav = useNavigate();
  const [rec, setRec] = useState(null);
  const [text, setText] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => api.get("specApproval", id).then((d) => setRec({ _id: d.record.id, ...d.record.data })).catch(() => {});
  useEffect(() => { load(); }, [id]);

  const send = async () => {
    if (!text.trim() && !file) return;
    setBusy(true);
    try {
      let doc = "";
      if (file) { const u = await api.uploadPhoto(file, "specApproval"); doc = u.url; }
      const thread = [...(rec.thread || []), { by: CU().name, text: text.trim(), doc, at: new Date().toLocaleString("en-IN") }];
      const data = { ...rec, thread }; delete data._id;
      await api.update("specApproval", id, data);
      if (rec.specPerson) { try { await api.notify({ to: rec.specPerson, title: "Reply on spec " + (rec.id || ""), message: `${CU().name}: ${text.trim() || "sent a document"}`, link: "/app/thread/salesToSpec/" + id, createdAt: new Date().toLocaleString("en-IN") }); } catch {} }
      setText(""); setFile(null); load();
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  if (!rec) return <><ScreenHead title="Spec Approval" /><div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div></>;
  const thread = rec.thread || [];

  return (
    <>
      <ScreenHead title={rec.id || "Spec Approval"} />
      <div style={{ padding: "12px 16px", background: "#fff", borderBottom: "1px solid #eceff8" }}>
        <div style={{ fontWeight: 800, fontSize: 14 }}>{rec.project}</div>
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>Tagged: {rec.specPerson} · <b style={{ color: rec.status === "Approved" ? "#1f9d55" : rec.status === "Rejected" ? "#c03636" : "#c99400" }}>{rec.status || "Pending"}</b></div>
        <div style={{ fontSize: 13, marginTop: 6 }}>{rec.help}</div>
      </div>

      <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10, paddingBottom: "calc(var(--f-nav-total) + 78px)" }}>
        {thread.length === 0 && <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 13, padding: 20 }}>No replies yet.</div>}
        {thread.map((m, i) => {
          const mine = m.by === CU().name;
          return (
            <div key={i} style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "78%" }}>
              <div style={{ background: mine ? "var(--navy)" : "#fff", color: mine ? "#fff" : "var(--ink)", borderRadius: 12, padding: "9px 12px", fontSize: 13, boxShadow: "var(--shadow)" }}>
                {m.text}
                {m.doc && (String(m.doc).match(/\.pdf$/i)
                  ? <span onClick={() => openAppPhoto(m.doc)} style={{ display: "block", marginTop: 5, color: mine ? "#cfe0ff" : "var(--accent)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>📄 View PDF</span>
                  : <img src={m.doc} alt="" onClick={() => openAppPhoto(m.doc)} style={{ maxWidth: 160, borderRadius: 8, display: "block", marginTop: 5, cursor: "pointer" }} />)}
              </div>
              <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2, textAlign: mine ? "right" : "left" }}>{m.by} · {m.at}</div>
            </div>
          );
        })}
      </div>

      <div style={{ position: "fixed", bottom: "var(--f-nav-total)", left: 0, right: 0, maxWidth: 480, margin: "0 auto", display: "flex", gap: 8, alignItems: "center", padding: "10px 12px", background: "#fff", borderTop: "1px solid var(--line)", zIndex: 45 }}>
        <label style={{ display: "grid", placeItems: "center", cursor: "pointer", color: "var(--muted)", width: 38 }}>
          📎<input type="file" style={{ display: "none" }} onChange={(e) => setFile(e.target.files[0])} />
        </label>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={file ? file.name : "Type a reply…"}
          style={{ flex: 1, border: "1px solid var(--line)", borderRadius: 20, padding: "10px 14px", fontSize: 13, outline: "none" }} />
        <button className="f-submit" style={{ padding: "8px 16px", borderRadius: 20 }} disabled={busy} onClick={send}>Send</button>
      </div>
    </>
  );
}

function FieldProjectDetail({ id }) {
  const nav = useNavigate();
  const [rec, setRec] = useState(null);
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => api.get("projectProjection", id).then((d) => setRec({ _id: d.record.id, ...d.record.data })).catch(() => {});
  useEffect(() => { load(); }, [id]);

  const addVisit = async () => {
    if (!remark.trim()) return;
    setBusy(true);
    try {
      const month = new Date().toLocaleDateString("en-IN", { month: "short", year: "numeric" });
      const visits = [...(rec.visits || []), { month, remark: remark.trim(), by: CU().name, at: new Date().toLocaleString("en-IN") }];
      const data = { ...rec, visits }; delete data._id;
      await api.update("projectProjection", id, data);
      setRemark(""); load();
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  if (!rec) return <><ScreenHead title="Project" /><div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div></>;
  const visits = rec.visits || [];

  return (
    <>
      <ScreenHead title={rec.name || "Project"} />
      <div style={{ padding: 16 }}>
        {rec.photo && <img src={rec.photo} alt="" style={{ width: "100%", borderRadius: 12, marginBottom: 12, maxHeight: 200, objectFit: "cover" }} />}
        <div style={{ background: "#fff", borderRadius: 12, padding: 14, boxShadow: "var(--shadow)", marginBottom: 14 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>{rec.name}</div>
          <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>
            {rec.projectType || ""}{rec.city ? " · " + rec.city : ""}{rec.stage ? " · " + rec.stage : ""}
          </div>
          {rec.firm && <div style={{ fontSize: 12.5, marginTop: 3 }}>Firm: {rec.firm}</div>}
          {rec.value && <div style={{ fontSize: 12.5, marginTop: 3 }}>Value: ₹{Number(rec.value).toLocaleString("en-IN")}</div>}
        </div>

        <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 8 }}>Monthly Visit Log</div>
        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          <input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="Add this month's visit remark…" style={{ flex: 1, border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px", fontSize: 13 }} />
          <button className="f-submit" style={{ padding: "8px 16px" }} disabled={busy} onClick={addVisit}>Add</button>
        </div>

        {visits.length === 0 ? <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 13, padding: 16 }}>No visits logged yet.</div>
        : visits.slice().reverse().map((v, i) => (
          <div key={i} style={{ background: "#fff", borderRadius: 10, padding: "10px 12px", marginBottom: 8, boxShadow: "var(--shadow)", borderLeft: "3px solid var(--navy)" }}>
            <div style={{ fontSize: 11, color: "var(--accent)", fontWeight: 700 }}>{v.month}</div>
            <div style={{ fontSize: 13, marginTop: 2 }}>{v.remark}</div>
            <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 3 }}>{v.by} · {v.at}</div>
          </div>
        ))}
      </div>
    </>
  );
}

const ENQ_SOURCES = ["IndiaMart", "Social Media", "Direct Call", "Exhibition", "DCCHAT", "IndiaMart (ARCHER)", "Google AD (Eurobond)", "Google AD (Archer)", "Website Archer", "Website Eurobond", "Other"];

function FieldEnquiry() {
  const nav = useNavigate();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [src, setSrc] = useState("");
  const [view, setView] = useState(null);
  const [winFor, setWinFor] = useState(null);
  const [reassignFor, setReassignFor] = useState(null);

  const load = () => {
    api.list("enquiry", false, { involved: true }).then((d) => {
      const me = CU();
      /* the server has already narrowed this to rows naming this person; the
         test below is kept because this screen wants only the ones assigned to
         them, which is narrower still */
      const list = (d.records || []).map((r) => ({ _id: r.id, ...r.data }))
        .filter((r) => (r.assignedTo === me.name || r.assignedToId === me.id) && (r.status || "").toLowerCase() !== "spam");
      setRows(list);
    }).catch(() => setRows([]));
  };
  useEffect(load, []);

  const filtered = (rows || []).filter((r) =>
    (!src || (r.leadFrom || r.leadSource) === src) &&
    (!q || (r.company || r.customer || "").toLowerCase().includes(q.toLowerCase()) || (r.contact || r.phone || "").includes(q))
  );
  /* ten at a time — see usePhonePager */
  const pager = usePhonePager(filtered, 10, src + "|" + q);

  const markSpam = async (r) => {
    if (!window.confirm("Mark this enquiry as Spam? It will be removed from your list and sent to admin.")) return;
    try {
      await api.update("enquiry", r._id, { ...r, status: "Spam", spamBy: CU().name, spamAt: new Date().toLocaleString("en-IN") });
      try { await api.create("notification", { title: "Enquiry marked Spam", message: `${CU().name} marked ${r.company || r.customer} enquiry as spam.`, forRole: "Admin", link: "/admin/sfa/enquiry", at: new Date().toISOString() }); } catch {}
      load();
    } catch (e) { alert(e.message); }
  };

  return (
    <>
      <ScreenHead title="My Enquiries" />
      <div style={{ padding: "12px 16px 0" }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search company / number…" style={{ width: "100%", padding: "10px 12px", borderRadius: 10, border: "1px solid #d7dcef", fontSize: 13.5, marginBottom: 8 }} />
        <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 6 }}>
          <button onClick={() => setSrc("")} style={chip(!src)}>All</button>
          {ENQ_SOURCES.map((t) => <button key={t} onClick={() => setSrc(t)} style={chip(src === t)}>{t}</button>)}
        </div>
      </div>
      <div className="f-list-pad" style={{ paddingTop: 8 }}>
        {rows === null ? <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        : filtered.length === 0 ? <div style={{ textAlign: "center", color: "var(--muted)", padding: 30, fontSize: 13 }}>No enquiries assigned yet.</div>
        : pager.slice.map((r, i) => (
          <div key={i} style={{ background: "#fff", borderRadius: 10, padding: "10px 12px", marginBottom: 7, boxShadow: "var(--shadow)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 13 }}>
              <span>{r.company || r.customer || "Enquiry"}</span>
              <span style={{ color: r.status === "Win" ? "#059669" : r.status === "Processing" ? "#6c5ce7" : "#c99400", fontSize: 10.5 }}>{r.status || "Assigned"}</span>
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
              {(r.leadFrom || r.leadSource || "")}{r.product ? " · " + r.product : ""}{(r.area || r.state) ? " · " + [r.area, r.state].filter(Boolean).join(", ") : ""}
            </div>
            {r.contact || r.phone ? <div style={{ fontSize: 11.5, color: "var(--navy)", marginTop: 2, fontWeight: 600 }}>{r.contact || r.phone}</div> : null}

            {/* action buttons */}
            <div style={{ display: "flex", gap: 5, marginTop: 8, flexWrap: "wrap" }}>
              <button onClick={() => setView(r)} style={enqBtn("#3949ab", "#eef1ff")}>👁 View</button>
              {(r.contact || r.phone) && <a href={`tel:${r.contact || r.phone}`} style={{ ...enqBtn("#059669", "#e5f9f1"), textDecoration: "none", textAlign: "center" }}>📞 Call</a>}
              {r.status !== "Win" && <button onClick={() => markSpam(r)} style={enqBtn("#c0392b", "#fdecec")}>🚫 Spam</button>}
              {r.status !== "Win" && <button onClick={() => setReassignFor(r)} style={enqBtn("#6c5ce7", "#efeaff")}>↗ Reassign</button>}
              <button onClick={() => {
                /* carry the enquiry straight into a new customer entry */
                FOLLOWUP_PREFILL.data = {
                  name: r.company || r.customer || "",
                  mobile: r.contact || r.phone || "",
                  email: r.email || "",
                  address: r.area || r.city || "",
                  state: r.state || "",
                  notes: r.enquiryDetails || "",
                  enquiryFrom: r.leadFrom || r.leadSource || "",
                };
                nav("/app/followup/new");
              }} style={enqBtn("#0f7a44", "#e7f7ef")}>👤 Move to Customer</button>
              {/* stays after the win so a second invoice can be added later */}
              <button onClick={() => setWinFor(r)} style={r.status === "Loss" ? enqBtn("#c0392b", "#fdecec") : enqBtn("#0f7a44", "#e5f9f1")}>{r.status === "Win" ? "➕ Invoice" : r.status === "Loss" ? "⚑ Lost" : "⚑ Status"}</button>
            </div>
          </div>
        ))}
        <PhonePager pager={pager} />
      </div>

      {view && <EnquiryDetailView r={view} onClose={() => setView(null)} onDone={load} />}
      {winFor && <EnquiryWin r={winFor} onClose={() => setWinFor(null)} onDone={load} />}
      {reassignFor && <EnquiryReassign r={reassignFor} onClose={() => setReassignFor(null)} onDone={load} />}
    </>
  );
}


/* One-tap thank-you WhatsApp. It disables itself the moment it is pressed, and
   the server also records that the message went out for this record, so tapping
   it again (or saving the customer twice) never sends a second message. */
function WhatsAppOnce({ mobile, recordId, label = "Send WhatsApp to customer" }) {
  const [state, setState] = useState("idle");   // idle | sending | sent | failed
  const num = String(mobile || "").replace(/\D/g, "");
  if (!num) return null;
  const done = state === "sent";
  return (
    <button
      disabled={state !== "idle"}
      onClick={async () => {
        setState("sending");
        try {
          const r = await api.visitWhatsApp(num, recordId || 0);
          setState(r && (r.success || r.already) ? "sent" : "failed");
        } catch { setState("failed"); }
      }}
      style={{
        width: "100%", marginBottom: 10, padding: 11, borderRadius: 10, border: "none",
        background: done ? "#e7f7ef" : state === "failed" ? "#fdecec" : "#25d366",
        color: done ? "#0f7a44" : state === "failed" ? "#c0392b" : "#fff",
        fontWeight: 800, fontSize: 13.5, cursor: state === "idle" ? "pointer" : "default",
        opacity: state === "sending" ? 0.7 : 1,
      }}>
      {state === "sent" ? "✓ WhatsApp sent"
        : state === "sending" ? "Sending…"
        : state === "failed" ? "Could not send — tap Save and try from the list"
        : `💬 ${label}`}
    </button>
  );
}


/* Attachments on a record: how many, and telling a PDF from a picture.

   A data URL carries its own type, and an uploaded file keeps its extension, so
   both shapes are recognised. */
const MAX_ATTACH = 5;
const isPdfUrl = (u) => /^data:application\/pdf/i.test(String(u || "")) || /\.pdf($|\?)/i.test(String(u || ""));
const compressImageLazy = async (file) => {
  try {
    const { compressImage } = await import("../lib/api.js");
    return await compressImage(file, 1280, 0.7);
  } catch { return file; }
};

/* Re-run a loader whenever the app returns from the background. */
function useOnResume(fn) {
  useEffect(() => {
    const h = () => { try { fn(); } catch {} };
    window.addEventListener("eb-app-resumed", h);
    return () => window.removeEventListener("eb-app-resumed", h);
  }, [fn]);
}


/* Plan the next contact: call or visit, a date and time, and what it is about.
   Saving it puts the entry in the calendar and sets the reminders. */
/* A time that cannot lose its afternoon.

   The phone's own time field gave back "04:35" for half past four in the
   afternoon on some devices — the same text it gives for the small hours — so a
   meeting set for the evening was filed as one that had already happened and
   vanished off the calendar within the hour. Hour, minute and AM/PM are asked
   for separately here, and what is stored is always the twenty-four hour form. */
function TimePick({ value, onChange, disabled, style }) {
  const raw = String(value || "");
  const m = raw.match(/^(\d{1,2}):(\d{2})/);
  const h24 = m ? Number(m[1]) : null;
  const min = m ? m[2] : "00";
  const h12 = h24 == null ? "" : String(((h24 + 11) % 12) + 1);
  const ap = h24 == null ? "PM" : (h24 >= 12 ? "PM" : "AM");

  const write = (hh, mm, half) => {
    if (!hh) { onChange(""); return; }
    let H = Number(hh) % 12;
    if (half === "PM") H += 12;
    onChange(`${String(H).padStart(2, "0")}:${mm}`);
  };

  const cell = { ...style, flex: "1 1 0", minWidth: 0, padding: "8px 6px" };
  return (
    <div style={{ display: "flex", gap: 4, flex: 1 }}>
      <select value={h12} disabled={disabled} style={cell}
        onChange={(e) => write(e.target.value, min, ap)}>
        <option value="">Hr</option>
        {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{h}</option>)}
      </select>
      <select value={min} disabled={disabled || !h12} style={cell}
        onChange={(e) => write(h12, e.target.value, ap)}>
        {["00", "05", "10", "15", "20", "25", "30", "35", "40", "45", "50", "55"].map((mm) => <option key={mm} value={mm}>{mm}</option>)}
      </select>
      <select value={ap} disabled={disabled || !h12} style={cell}
        onChange={(e) => write(h12, min, e.target.value)}>
        <option>AM</option><option>PM</option>
      </select>
    </div>
  );
}

function NextMeetingFields({ value, onChange }) {
  const set = (k, v) => onChange({ ...value, [k]: v });
  const box = { width: "100%", padding: "8px 10px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 12.5 };
  return (
    <div style={{ background: "#fafbff", border: "1px solid #eef1f8", borderRadius: 11, padding: 11, marginBottom: 12 }}>
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        {["Call", "Visit"].map((t) => (
          <button key={t} type="button" onClick={() => set("type", t)}
            style={{ flex: 1, padding: "7px 0", borderRadius: 9, fontSize: 12.5, fontWeight: 700, cursor: "pointer",
              border: "1px solid " + (value.type === t ? "var(--navy)" : "#d7dcef"),
              background: value.type === t ? "var(--navy)" : "#fff", color: value.type === t ? "#fff" : "var(--muted)" }}>
            Next {t}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <input type="date" value={value.date} onChange={(e) => set("date", e.target.value)} style={{ ...box, flex: 1 }} />
        <TimePick value={value.time} onChange={(v) => set("time", v)} disabled={!value.date} style={box} />
      </div>
      {value.date && (
        <>
          <label style={{ fontSize: 12, fontWeight: 700 }}>Next Meeting Note</label>
          <input value={value.note} onChange={(e) => set("note", e.target.value)} placeholder="What is this meeting about?"
            style={{ ...box, margin: "4px 0 6px" }} />
          <div style={{ fontSize: 11, color: "var(--muted)" }}>
            Goes into your calendar. Reminders: evening before, that morning{value.time ? ", 1 hour and 10 minutes before" : ""}.
          </div>
        </>
      )}
    </div>
  );
}

function enqBtn(color, bg) {
  return { flex: "1 1 auto", minWidth: 58, padding: "6px 4px", borderRadius: 8, border: "none", background: bg, color, fontWeight: 700, fontSize: 11, cursor: "pointer" };
}

/* Enquiry full details */
function EnquiryDetailView({ r, onClose, onDone }) {
  /* Remarks the sales person adds while working the enquiry. The first one
     moves it to "Processing" in admin; each can plan the next call or visit,
     which then shows in the calendar and triggers reminders. */
  const [rec, setRec] = useState(r);
  const [remark, setRemark] = useState("");
  const [nextType, setNextType] = useState("Call");
  const [nextDate, setNextDate] = useState("");
  const [nextTime, setNextTime] = useState("");
  const [nextNote, setNextNote] = useState("");
  const [saving, setSaving] = useState(false);
  const saveRef = useRef(false);
  const remarks = Array.isArray(rec.remarks) ? rec.remarks : [];
  const chat = Array.isArray(rec.chat) ? rec.chat : [];

  const addRemark = async () => {
    if (!remark.trim() && !nextDate) { alert("Write a remark or plan the next call/visit."); return; }
    if (saveRef.current) return;
    saveRef.current = true; setSaving(true);
    const now = new Date();
    const entry = {
      remark: remark.trim(), by: CU().name, at: now.toLocaleString("en-IN"), ts: now.getTime(),
      ...(nextDate ? { nextType, nextDate, nextTime, nextNote } : {}),
    };
    const st = String(rec.status || "").toLowerCase();
    const next = {
      ...rec,
      remarks: [...remarks, entry],
      lastRemark: entry.remark, lastRemarkBy: entry.by, lastRemarkAt: entry.at,
      ...(nextDate ? { nextFollowType: nextType, nextFollowDate: nextDate, nextFollowTime: nextTime, nextFollowNote: nextNote } : {}),
      /* first remark moves it from Assigned to Processing (Win/Spam untouched) */
      status: (st === "win" || st === "spam") ? rec.status : "Processing",
    };
    try {
      await api.update("enquiry", rec._id, next);
      if (nextDate) scheduleMeetingReminder(rec.company || rec.customer || "Enquiry", nextDate, nextNote || entry.remark, nextTime, nextType);
      setRec(next); setRemark(""); setNextDate(""); setNextTime(""); setNextNote("");
      onDone && onDone();
    } catch (e) { alert(e.message); }
    saveRef.current = false; setSaving(false);
  };

  const row = (label, val) => val ? <div style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "7px 0", borderBottom: "1px solid #f0f2f8", fontSize: 13 }}><span style={{ color: "var(--muted)" }}>{label}</span><span style={{ fontWeight: 600, textAlign: "right" }}>{val}</span></div> : null;
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", zIndex: 300, display: "flex", alignItems: "flex-end" }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: "18px 18px 0 0", width: "100%", maxHeight: "88vh", overflowY: "auto", padding: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>{r.company || r.customer}</h3>
          <button onClick={onClose} style={{ background: "#f1f3fa", border: "none", width: 32, height: 32, borderRadius: "50%", fontSize: 18, cursor: "pointer" }}>×</button>
        </div>
        {row("Lead From", r.leadFrom || r.leadSource)}
        {row("Date", r.date)}
        {row("Contact Person", r.contactPerson)}
        {row("Contact Number", r.contact || r.phone)}
        {row("Email", r.email)}
        {row("State", r.state)}
        {row("Area", r.area || r.city)}
        {row("Product Request", r.product)}
        {row("Quantity", r.quantity ? `${r.quantity} ${r.uom || ""}` : "")}
        {row("Order Value", r.orderValue)}
        {row("Enquiry Details", r.enquiryDetails)}
        {row("HOD", r.hod)}
        {row("Status", rec.status)}
        {row("Assign Date", r.assignDate)}
        {rec.nextFollowDate && row("Next " + (rec.nextFollowType || "Call"), `${rec.nextFollowDate}${rec.nextFollowTime ? " · " + fmt12(rec.nextFollowTime) : ""}`)}

        {/* remarks + admin messages, newest last */}
        {(remarks.length > 0 || chat.length > 0) && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 7 }}>📋 Remarks & messages</div>
            {[...remarks.map((x) => ({ ...x, kind: "remark" })), ...chat.map((x) => ({ ...x, kind: "admin" }))]
              .sort((a, b) => (a.ts || 0) - (b.ts || 0))
              .map((x, i) => (
                <div key={i} style={{ background: x.kind === "admin" ? "#eef4ff" : "#f7f9fc", borderRadius: 9, padding: "8px 10px", marginBottom: 6 }}>
                  <div style={{ fontSize: 11, fontWeight: 800, color: x.kind === "admin" ? "#1f3a68" : "var(--navy)" }}>
                    {x.by}{x.kind === "admin" ? " · Admin" : ""}
                  </div>
                  <div style={{ fontSize: 12.5 }}>{x.remark || x.text}</div>
                  {x.nextDate && <div style={{ fontSize: 11, color: "#6c5ce7", fontWeight: 700, marginTop: 2 }}>
                    Next {x.nextType || "call"}: {x.nextDate}{x.nextTime ? " · " + fmt12(x.nextTime) : ""}
                  </div>}
                  <div style={{ fontSize: 10, color: "var(--muted)" }}>{x.at}</div>
                </div>
              ))}
          </div>
        )}

        {/* add a remark — not for won or spam enquiries */}
        {!["win", "spam"].includes(String(rec.status || "").toLowerCase()) && (
          <div style={{ marginTop: 14, background: "#fafbff", border: "1px solid #eef1f8", borderRadius: 12, padding: 12 }}>
            <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 7 }}>✍️ Add Remark</div>
            <textarea rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="What happened on this enquiry?"
              style={{ width: "100%", padding: "9px 10px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 13, marginBottom: 8 }} />
            <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
              {["Call", "Visit"].map((t) => (
                <button key={t} onClick={() => setNextType(t)}
                  style={{ flex: 1, padding: "7px 0", borderRadius: 9, fontSize: 12.5, fontWeight: 700, cursor: "pointer",
                    border: "1px solid " + (nextType === t ? "var(--navy)" : "#d7dcef"),
                    background: nextType === t ? "var(--navy)" : "#fff", color: nextType === t ? "#fff" : "var(--muted)" }}>
                  Next {t}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
              <input type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)}
                style={{ flex: 1, padding: "8px 9px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 12.5 }} />
              <input type="time" value={nextTime} onChange={(e) => setNextTime(e.target.value)} disabled={!nextDate}
                style={{ flex: 1, padding: "8px 9px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 12.5 }} />
            </div>
            {nextDate && (
              <>
                <label style={{ fontSize: 12, fontWeight: 700 }}>Next Meeting Note</label>
                <input value={nextNote} onChange={(e) => setNextNote(e.target.value)} placeholder="What is this meeting about?"
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 12.5, margin: "4px 0 8px" }} />
                <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 8 }}>
                  Shows in your calendar. Reminders: evening before, that morning{nextTime ? ", 1 hour and 10 minutes before" : ""}.
                </div>
              </>
            )}
            <button className="f-submit" style={{ width: "100%" }} disabled={saving} onClick={addRemark}>
              {saving ? "Saving…" : "Save Remark"}
            </button>
          </div>
        )}
        {r.status === "Win" && (
          <div style={{ marginTop: 14, background: "#e5f9f1", borderRadius: 12, padding: 14 }}>
            <div style={{ fontWeight: 800, color: "#0f7a44", marginBottom: 8 }}>🏆 Win Details</div>
            {row("Order (Sq. Meter)", r.winSqm)}
            {row("Amount", r.winAmount ? `₹${r.winAmount}` : "")}
            {row("Won At", r.winAt)}
            {r.winInvoice && (
              <div style={{ marginTop: 8 }}>
                {String(r.winInvoice).match(/\.pdf$/i)
                  ? <button onClick={() => openAppPhoto(r.winInvoice)} style={{ background: "#fff", border: "1px solid #cfe8d8", borderRadius: 8, padding: "8px 12px", fontWeight: 700, fontSize: 12.5, color: "#0f7a44" }}>📄 View Invoice PDF</button>
                  : <img src={r.winInvoice} alt="invoice" onClick={() => openAppPhoto(r.winInvoice)} style={{ width: "100%", borderRadius: 8, cursor: "pointer" }} />}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* Enquiry Win — Sq.Meter + invoice (photo/PDF), like quotation win */
function EnquiryWin({ r, onClose, onDone }) {
  /* one button, two outcomes: Win (order booked) or Loss (deal lost). Adding an
     invoice to an already-won enquiry keeps the Win side. */
  const [mode, setMode] = useState(r.status === "Loss" ? "Loss" : "Win");
  const [sqm, setSqm] = useState("");
  const [amount, setAmount] = useState("");
  const [file, setFile] = useState(null);
  const [lossRemark, setLossRemark] = useState(r.lossRemark || "");
  const [busy, setBusy] = useState(false);
  const alreadyWon = r.status === "Win";
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", zIndex: 300, display: "grid", placeItems: "center", padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 400, padding: 20 }}>
        <h3 style={{ marginTop: 0, fontSize: 16 }}>{alreadyWon ? "➕ Add Invoice" : "Update Status"}</h3>
        {!alreadyWon && (
          <div style={{ display: "flex", gap: 6, background: "#eef1ff", borderRadius: 9, padding: 3, marginBottom: 14 }}>
            {["Win", "Loss"].map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)}
                style={{ flex: 1, padding: "8px 6px", borderRadius: 7, border: "none", fontWeight: 800, fontSize: 12.5,
                  background: mode === m ? (m === "Win" ? "#0f7a44" : "#c0392b") : "transparent", color: mode === m ? "#fff" : "var(--navy)" }}>
                {m === "Win" ? "🏆 Win" : "⚑ Loss"}
              </button>
            ))}
          </div>
        )}
        {mode === "Win" ? (
          <>
            <WinEntries rec={r} />
            <label style={{ fontSize: 12.5, fontWeight: 700 }}>Order (Sq. Meter)</label>
            <input inputMode="decimal" value={sqm} onChange={(e) => setSqm(e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 250" style={{ width: "100%", marginBottom: 12, padding: "9px 11px", borderRadius: 9, border: "1px solid #d7dcef" }} />
            <label style={{ fontSize: 12.5, fontWeight: 700 }}>Amount (₹)</label>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 875000" style={{ width: "100%", marginBottom: 12, padding: "9px 11px", borderRadius: 9, border: "1px solid #d7dcef" }} />
            <label style={{ fontSize: 12.5, fontWeight: 700 }}>Invoice / PO (photo or PDF)</label>
            <input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files[0])} style={{ width: "100%", marginBottom: 14, fontSize: 12.5 }} />
          </>
        ) : (
          <>
            <label style={{ fontSize: 12.5, fontWeight: 700 }}>Reason for loss</label>
            <textarea rows={4} value={lossRemark} onChange={(e) => setLossRemark(e.target.value)} placeholder="Why was this lost? (price, competitor, no response…)" style={{ width: "100%", marginBottom: 14, padding: "9px 11px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 13 }} />
          </>
        )}
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 10, borderRadius: 9, border: "1px solid #d7dcef", background: "#fff", fontWeight: 700 }}>Cancel</button>
          {mode === "Win" ? (
            <button disabled={busy || !sqm} onClick={async () => {
              setBusy(true);
              try {
                let invoiceUrl = "";
                if (file) invoiceUrl = (await api.uploadPhoto(file, "enquiry")).url;
                await api.update("enquiry", r._id, { ...r, status: "Win", ...winAppend(r, { sqm, amount, url: invoiceUrl }) });
                try { await api.create("notification", { title: "Enquiry Won 🎉", message: `${CU().name} won ${r.company || r.customer} (${sqm} Sq.Mtr${amount ? ", ₹" + amount : ""})`, forRole: "Admin", link: "/admin/sfa/enquiry", at: new Date().toISOString() }); } catch {}
                onDone(); onClose();
              } catch (e) { alert(e.message); setBusy(false); }
            }} style={{ flex: 1, padding: 10, borderRadius: 9, border: "none", background: "#0f7a44", color: "#fff", fontWeight: 700 }}>{busy ? "Saving…" : (alreadyWon ? "Add Invoice" : "Save Win")}</button>
          ) : (
            <button disabled={busy || !lossRemark.trim()} onClick={async () => {
              setBusy(true);
              try {
                await api.update("enquiry", r._id, { ...r, status: "Loss", lossRemark: lossRemark.trim(), lostBy: CU().name, lostAt: new Date().toLocaleString("en-IN") });
                try { await api.create("notification", { title: "Enquiry Lost", message: `${CU().name} marked ${r.company || r.customer} as Lost: ${lossRemark.trim()}`, forRole: "Admin", link: "/admin/sfa/enquiry", at: new Date().toISOString() }); } catch {}
                onDone(); onClose();
              } catch (e) { alert(e.message); setBusy(false); }
            }} style={{ flex: 1, padding: 10, borderRadius: 9, border: "none", background: "#c0392b", color: "#fff", fontWeight: 700 }}>{busy ? "Saving…" : "Mark Loss"}</button>
          )}
        </div>
      </div>
    </div>
  );
}

/* Enquiry Reassign — own STATE team + admin users (admin needs a remark) */
function EnquiryReassign({ r, onClose, onDone }) {
  const [team, setTeam] = useState([]);
  const [admins, setAdmins] = useState([]);
  const [q, setQ] = useState("");
  const [pick, setPick] = useState(null);      // chosen admin -> ask for a remark
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.listUsers().then((d) => {
      const me = CU();
      const all = (d.users || d.records || []).map((u) => (u.data ? { id: u.id, ...u.data } : u));
      const isAdmin = (u) => /admin/i.test(String(u.role || ""));
      /* Only people from MY state, plus the admin users.

         The extra states an admin can give a HOD deliberately do NOT widen
         this list: handing an enquiry straight to somebody is a decision about
         one area, and the extra states are only meant to open up the areas on
         the beat plan and in the area picker. */
      setTeam(all.filter((u) => u.name !== me.name && !isAdmin(u)
        && String(u.state || "").toLowerCase() === String(me.state || "").toLowerCase()));
      setAdmins(all.filter((u) => u.name !== me.name && isAdmin(u)));
    }).catch(() => {});
  }, []);

  const ql = q.trim().toLowerCase();
  const match = (u) => !ql || (u.name || "").toLowerCase().includes(ql) || String(u.empCode || u.code || u.id).toLowerCase().includes(ql);
  const teamList = team.filter(match);
  const adminList = admins.filter(match);

  const doReassign = async (u, rmk) => {
    setBusy(true);
    try {
      await api.update("enquiry", r._id, {
        ...r, assignedTo: u.name, assignedToId: u.id, passto: u.name,
        /* the HOD must follow the new person, exactly like the admin re-assign —
           otherwise the lead kept showing the previous assignee's manager */
        hod: u.manager || u.manager_name || u.hod || u.reportingManager || (u.data && u.data.manager) || "",
        reassigned: true, reassignedBy: CU().name,
        reassignAt: new Date().toLocaleString("en-IN"),
        reassignRemark: rmk || "",
        assignDate: new Date().toLocaleDateString("en-GB"),
        assignTime: new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
      });
      try {
        await api.create("notification", { title: "Enquiry Assigned",
          message: `${r.company || r.customer} enquiry assigned to you by ${CU().name}.${rmk ? " Remark: " + rmk : ""}`,
          to: u.name, forUser: u.id, link: "/app/m/enquiry", at: new Date().toISOString() });
      } catch {}
      try {
        await api.create("notification", { title: "Enquiry Reassigned",
          message: `${CU().name} reassigned ${r.company || r.customer} to ${u.name}.${rmk ? " Remark: " + rmk : ""}`,
          forRole: "Admin", link: "/admin/sfa/enquiry", at: new Date().toISOString() });
      } catch {}
      onDone(); onClose();
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  const choose = (u, isAdmin) => {
    if (isAdmin) { setPick(u); return; }                 // admin -> remark first
    if (!window.confirm(`Reassign this enquiry to ${u.name}?`)) return;
    doReassign(u, "");
  };

  const Row = ({ u, isAdmin }) => (
    <div onClick={() => choose(u, isAdmin)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 12px", borderRadius: 10, border: "1px solid #eef1f8", cursor: "pointer" }}>
      <div>
        <div style={{ fontWeight: 700, fontSize: 13 }}>{u.name}</div>
        <div style={{ fontSize: 11.5, color: "var(--muted)" }}>{u.empCode || u.code || u.id}{u.grade ? ` · ${u.grade}` : ""}</div>
      </div>
      <span style={{ fontSize: 12, color: "var(--accent)", fontWeight: 700 }}>{isAdmin ? "Remark →" : "Assign →"}</span>
    </div>
  );

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", zIndex: 300, display: "grid", placeItems: "center", padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 400, padding: 20, maxHeight: "82vh", overflowY: "auto" }}>
        {pick ? (
          <>
            <h3 style={{ marginTop: 0, fontSize: 16 }}>Remark for {pick.name}</h3>
            <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 0 }}>A remark is required when sending to an admin.</p>
            <textarea rows={4} value={remark} onChange={(e) => setRemark(e.target.value)}
              placeholder="Why are you sending this to admin?"
              style={{ width: "100%", padding: "10px 11px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 13, marginBottom: 12 }} />
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn" style={{ flex: 1 }} onClick={() => { setPick(null); setRemark(""); }}>Back</button>
              <button className="f-submit" style={{ flex: 1, opacity: busy ? .7 : 1 }} disabled={busy}
                onClick={() => { if (!remark.trim()) { alert("Please enter a remark"); return; } doReassign(pick, remark.trim()); }}>
                {busy ? "Sending…" : "Send to Admin"}
              </button>
            </div>
          </>
        ) : (
          <>
            <h3 style={{ marginTop: 0, fontSize: 16 }}>Reassign enquiry</h3>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name / code…" style={{ width: "100%", marginBottom: 12, padding: "9px 11px", borderRadius: 9, border: "1px solid #d7dcef" }} />
            <div style={{ fontSize: 11.5, fontWeight: 800, color: "var(--muted)", margin: "4px 0 6px" }}>MY STATE TEAM</div>
            <div style={{ display: "grid", gap: 6, marginBottom: 14 }}>
              {teamList.length === 0 ? <div style={{ color: "var(--muted)", fontSize: 12.5, padding: 8 }}>No team members in your state</div>
                : teamList.map((u) => <Row key={u.id} u={u} isAdmin={false} />)}
            </div>
            <div style={{ fontSize: 11.5, fontWeight: 800, color: "var(--muted)", margin: "4px 0 6px" }}>ADMIN</div>
            <div style={{ display: "grid", gap: 6 }}>
              {adminList.length === 0 ? <div style={{ color: "var(--muted)", fontSize: 12.5, padding: 8 }}>No admin users</div>
                : adminList.map((u) => <Row key={u.id} u={u} isAdmin />)}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function chip(active) {
  return { padding: "6px 14px", borderRadius: 20, border: active ? "none" : "1px solid #d7dcef", background: active ? "var(--navy)" : "#fff", color: active ? "#fff" : "var(--muted)", fontWeight: 700, fontSize: 12, whiteSpace: "nowrap", flexShrink: 0 };
}

/* Quotation list — cards with View / Edit / Win (per requirement) */
function FieldQuotationList() {
  const nav = useNavigate();
  const [rows, setRows] = useState(null);
  const [view, setView] = useState(null);
  const [winFor, setWinFor] = useState(null);
  const [q, setQ] = useState("");

  /* kotta quotation add cheyganey pytaki (medana) kanipinchaali — anduke
     _id (server auto-increment) descending tho sort chestunnam, kotta vi pyna */
  const load = () => api.list("quotation", true).then((d) => setRows((d.records || []).map((r) => ({ _id: r.id, ...r.data })).sort((a, b) => (Number(b._id) || 0) - (Number(a._id) || 0)))).catch(() => setRows([]));
  useEffect(() => { load(); }, []);
  useAppRefresh(load);

  return (
    <>
      <ScreenHead title="Quotation" right={<button onClick={() => { QUOTE_PREFILL.data = null; nav("/app/m/quotation/new"); }} style={{ background: "var(--navy)", color: "#fff", border: "none", borderRadius: 20, padding: "7px 14px", fontWeight: 800, fontSize: 13 }}>+ Add</button>} />
      <div className="f-list-pad" style={{ paddingTop: 12 }}>
        {rows !== null && rows.length > 0 && <FSearch value={q} onChange={setQ} placeholder="Search quotations…" />}
        {rows === null ? <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
          : rows.length === 0 ? <div style={{ color: "var(--muted)", padding: 30, textAlign: "center" }}>No quotations yet.</div>
            : (() => { const vr = rows.filter((x) => rowHit(x, q)); return vr.length === 0 ? <div style={{ color: "var(--muted)", padding: 30, textAlign: "center" }}>No matches.</div> : vr.map((qr) => (
              <div key={qr._id} style={{ background: "#fff", borderRadius: 10, padding: "10px 12px", marginBottom: 7, boxShadow: "var(--shadow)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>{qr.partyName || qr.customer}</div>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 1 }}>{qr.quoteNo || qr.id} · {qr.createdAt || ""}</div>
                  </div>
                  <span style={{ fontSize: 10.5, fontWeight: 800, color: qr.status === "Win" ? "#059669" : qr.status === "Approved" ? "#2563eb" : qr.status === "Lost" ? "#c03636" : "#c07f00" }}>{qr.status || "Pending"}</span>
                </div>
                <div style={{ display: "flex", gap: 5, marginTop: 8 }}>
                  <button onClick={() => setView(qr)} style={{ ...actBtn("#3949ab"), flex: 1, background: "#eef1ff", color: "#3949ab", padding: "6px 4px", fontSize: 11 }}>👁 View</button>
                  <button onClick={() => { QUOTE_EDIT.data = qr; nav("/app/m/quotation/new"); }} style={{ ...actBtn("#f59e0b"), flex: 1, background: "#fef3e2", color: "#c07f00", padding: "6px 4px", fontSize: 11 }}>✎ Edit</button>
                  {/* Status (Win / Loss) — shows only AFTER the admin has approved
                      the quotation; before that the sales person cannot set it */}
                  {["Approved", "Win", "Lost"].includes(qr.status) && (
                    <button onClick={() => setWinFor(qr)} style={{ ...actBtn("#059669"), flex: 1, background: qr.status === "Lost" ? "#fdecec" : "#e5f9f1", color: qr.status === "Lost" ? "#c03636" : "#059669", padding: "6px 4px", fontSize: 11 }}>⚑ Status</button>
                  )}
                </div>
              </div>
            )); })()}
      </div>

      {view && <QuotationView q={view} onClose={() => setView(null)} />}
      {winFor && <QuotationWin q={winFor} onClose={() => setWinFor(null)} onDone={() => { setWinFor(null); load(); }} />}
    </>
  );
}

/* Quotation full-detail view (in-app, all details) */
function QuotationView({ q, onClose }) {
  const items = q.items || [{ grade: q.grade, colour: q.colour, rate: q.rate }];
  return (
    <div className="f-sheet-mask" onClick={onClose}>
      <div className="f-sheet sheet-3d" onClick={(e) => e.stopPropagation()} style={{ maxHeight: "85vh", overflowY: "auto" }}>
        <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4 }}>{q.quoteNo || q.id}</div>
        <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 12 }}>{q.status || "Pending"} · {q.createdAt}</div>
        <div style={{ display: "grid", gap: 6, fontSize: 13 }}>
          <div><b>From:</b> {q.partyName || q.customer}</div>
          {q.category && <div><b>Category:</b> {q.category}</div>}
          {q.projectName && <div><b>Project:</b> {q.projectName}</div>}
          {q.contactName && <div><b>Attn:</b> {q.contactName} {q.contactNumber ? `(${q.contactNumber})` : ""}</div>}
          {q.address && <div><b>Address:</b> {q.address}</div>}
        </div>
        <div style={{ fontWeight: 800, fontSize: 13, margin: "14px 0 8px", color: "var(--navy)" }}>Items</div>
        {items.map((it, i) => (
          <div key={i} style={{ background: "#f6f8fd", borderRadius: 10, padding: "8px 12px", marginBottom: 6, fontSize: 12.5 }}>
            <div style={{ fontWeight: 700 }}>{it.grade || "—"}
              {it.category && it.category !== "ACP" ? <span style={{ color: "#3949ab", fontSize: 11 }}> ({it.category})</span>
                : it.fins ? <span style={{ color: "#c07f00", fontSize: 11 }}> (Running Feet)</span> : ""}</div>
            {it.category && it.category !== "ACP"
              ? <div style={{ color: "var(--muted)" }}>
                  {[it.shapeSize && `Size: ${it.shapeSize}`, it.seriesName && `Series: ${it.seriesName}`, it.colourCode && `Colour: ${it.colourCode}`, it.baseGrade && `Grade: ${it.baseGrade}`].filter(Boolean).join(" · ")}
                  {" · "}₹{it.rate}/{it.fins ? "running ft" : "sq.ft"}{!it.fins && it.ratePerSqm ? ` · ₹${it.ratePerSqm}/sq.mtr` : ""}
                </div>
              : <div style={{ color: "var(--muted)" }}>Colour: {it.colour || "—"} · ₹{it.rate}/sq.ft{it.ratePerSqm ? ` · ₹${it.ratePerSqm}/sq.mtr` : ""}</div>}
          </div>
        ))}
        {q.tc && (
          <>
            <div style={{ fontWeight: 800, fontSize: 13, margin: "14px 0 8px", color: "var(--navy)" }}>Terms & Conditions</div>
            <div style={{ display: "grid", gap: 4, fontSize: 12.5 }}>
              <div><b>Taxes:</b> {q.tc.taxes}</div>
              <div><b>Freight:</b> {q.tc.freight}</div>
              <div><b>Delivery Time:</b> {q.tc.delivery}</div>
              <div><b>Payment:</b> {q.tc.payment}</div>
              <div><b>Validity:</b> {q.tc.validity}</div>
              <div><b>Billing:</b> {q.tc.billing}</div>
              {q.tc.remarks && <div><b>Remarks:</b> {q.tc.remarks}</div>}
            </div>
          </>
        )}
        {q.status === "Win" && (
          <>
            <div style={{ fontWeight: 800, fontSize: 13, margin: "14px 0 8px", color: "#059669" }}>🏆 Won</div>
            <div style={{ fontSize: 12.5 }}>{q.winSqm ? `Sq. Meter: ${q.winSqm}` : ""}</div>
            {q.winInvoice && (String(q.winInvoice).match(/\.pdf$/i) ? <button onClick={() => openAppPhoto(q.winInvoice)} style={{ marginTop: 8, background: "#eef1ff", color: "var(--navy)", border: "none", borderRadius: 8, padding: "8px 12px", fontWeight: 700, fontSize: 12.5 }}>📄 View Invoice PDF</button> : <img src={q.winInvoice} alt="Invoice" onClick={() => openAppPhoto(q.winInvoice)} style={{ width: "100%", borderRadius: 10, marginTop: 8, cursor: "pointer" }} />)}
          </>
        )}
        {q.status === "Lost" && (
          <>
            <div style={{ fontWeight: 800, fontSize: 13, margin: "14px 0 8px", color: "#c03636" }}>✗ Lost</div>
            <div style={{ fontSize: 12.5, whiteSpace: "pre-wrap" }}>{q.lossRemark || "—"}</div>
          </>
        )}
      </div>
    </div>
  );
}

/* Adding an invoice to a won deal.

   A win used to hold one invoice, one sq.metre figure and one amount, and
   saving again replaced them. Real orders are not invoiced all at once — part
   of the material goes out against one invoice and the rest against another
   later — so the second invoice had nowhere to go and the first was overwritten
   by it.

   Each invoice is kept as its own entry now. The single fields stay, holding
   the totals, so every report, dashboard and target that already reads winSqm
   or winAmount keeps working and simply sees the full order rather than the
   last part of it. */
function winAppend(rec, { sqm, amount, url }) {
  const existing = Array.isArray(rec.winInvoices) && rec.winInvoices.length
    ? rec.winInvoices
    : ((rec.winInvoice || rec.winSqm || rec.winAmount)
        ? [{ url: rec.winInvoice || "", sqm: rec.winSqm || "", amount: rec.winAmount || "", at: rec.winAt || "", by: rec.winBy || "" }]
        : []);
  const list = [...existing, {
    url: url || "", sqm: sqm || "", amount: amount || "",
    at: new Date().toLocaleString("en-IN"), by: CU().name,
  }];
  const total = (k) => list.reduce((t, x) => t + (parseFloat(x[k]) || 0), 0);
  const sqmTotal = total("sqm");
  const amtTotal = total("amount");
  return {
    winInvoices: list,
    winSqm: sqmTotal ? String(Math.round(sqmTotal * 100) / 100) : "",
    winAmount: amtTotal ? String(Math.round(amtTotal * 100) / 100) : "",
    /* the first attached document, for the older screens that show just one */
    winInvoice: (list.find((x) => x.url) || {}).url || "",
    winAt: new Date().toLocaleString("en-IN"),
  };
}

/* the invoices already on this record, shown above the form */
function WinEntries({ rec }) {
  const list = Array.isArray(rec.winInvoices) && rec.winInvoices.length
    ? rec.winInvoices
    : ((rec.winInvoice || rec.winSqm) ? [{ url: rec.winInvoice || "", sqm: rec.winSqm || "", amount: rec.winAmount || "", at: rec.winAt || "" }] : []);
  if (!list.length) return null;
  const total = (k) => list.reduce((t, x) => t + (parseFloat(x[k]) || 0), 0);
  return (
    <div style={{ background: "#f3faf6", border: "1px solid #cfe8d8", borderRadius: 10, padding: "10px 12px", marginBottom: 12 }}>
      <div style={{ fontSize: 12, fontWeight: 800, color: "#0f7a44", marginBottom: 6 }}>Already added ({list.length})</div>
      {list.map((x, i) => (
        <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12, padding: "3px 0", borderTop: i ? "1px solid #dcefe3" : "none" }}>
          <span style={{ color: "var(--muted)" }}>
            #{i + 1} {x.at ? "· " + String(x.at).split(",")[0] : ""}
            {x.url ? <span onClick={() => openAppPhoto(x.url)} style={{ color: "var(--accent)", fontWeight: 700, marginLeft: 6, cursor: "pointer" }}>view</span> : null}
          </span>
          <b>{x.sqm ? x.sqm + " Sq.M" : ""}{x.amount ? " · ₹" + Number(x.amount).toLocaleString("en-IN") : ""}</b>
        </div>
      ))}
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, fontWeight: 800, marginTop: 6, paddingTop: 6, borderTop: "1px solid #cfe8d8" }}>
        <span>Total</span>
        <span>{total("sqm") ? Math.round(total("sqm") * 100) / 100 + " Sq.M" : ""}{total("amount") ? " · ₹" + total("amount").toLocaleString("en-IN") : ""}</span>
      </div>
    </div>
  );
}

/* Status modal — Win (Sq meter + invoice photo/pdf) OR Loss (remark) */
function QuotationWin({ q, onClose, onDone }) {
  const [tab, setTab] = useState(q.status === "Lost" ? "Loss" : "Win");
  const [sqm, setSqm] = useState("");
  const [amount, setAmount] = useState("");
  const [file, setFile] = useState(null);
  const [remark, setRemark] = useState(q.lossRemark || "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      if (tab === "Loss") {
        if (!remark.trim()) { alert("Please add a loss remark"); setBusy(false); return; }
        await api.update("quotation", q._id, { ...q, status: "Lost", lossRemark: remark.trim(), lostAt: new Date().toLocaleString("en-IN"), lostBy: CU().name });
        try { await api.create("notification", { title: "Quotation Lost", message: `${q.quoteNo || q.id} marked as Lost`, forRole: "Admin", link: "/admin/sfa/quotation", at: new Date().toISOString() }); } catch {}
        onDone(); return;
      }
      let invoiceUrl = "";
      if (file) invoiceUrl = (await api.uploadPhoto(file, "quotation")).url;
      await api.update("quotation", q._id, { ...q, status: "Win", lossRemark: "", ...winAppend(q, { sqm, amount, url: invoiceUrl }) });
      try { await api.create("notification", { title: "Quotation Won", message: `${q.quoteNo || q.id} marked as Win`, forRole: "Admin", link: "/admin/sfa/quotation", at: new Date().toISOString() }); } catch {}
      onDone();
    } catch (e) { alert(e.message); setBusy(false); }
  };
  return (
    <div className="f-sheet-mask" onClick={onClose}>
      <div className="f-sheet sheet-3d" onClick={(e) => e.stopPropagation()}>
        <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 12 }}>⚑ Update Status — {q.quoteNo || q.id}</div>
        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          {["Win", "Loss"].map((s) => (
            <button key={s} onClick={() => setTab(s)} style={{ flex: 1, padding: 10, borderRadius: 9, border: "none", fontWeight: 800, fontSize: 13, cursor: "pointer", background: tab === s ? (s === "Win" ? "#059669" : "#c03636") : "#eef1ff", color: tab === s ? "#fff" : "var(--navy)" }}>{s === "Win" ? "🏆 Win" : "✗ Loss"}</button>
          ))}
        </div>
        {tab === "Win" ? (
          <>
            <WinEntries rec={q} />
            <label style={{ fontSize: 12.5, fontWeight: 700 }}>Sq. Meter</label>
            <input inputMode="decimal" value={sqm} onChange={(e) => setSqm(e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 500" style={{ width: "100%", marginBottom: 12 }} />
            <label style={{ fontSize: 12.5, fontWeight: 700 }}>Amount (₹)</label>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 250000" style={{ width: "100%", marginBottom: 12 }} />
            <label style={{ fontSize: 12.5, fontWeight: 700 }}>Invoice (photo / PDF)</label>
            <input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files[0])} style={{ width: "100%", marginBottom: 14 }} />
          </>
        ) : (
          <>
            <label style={{ fontSize: 12.5, fontWeight: 700 }}>Loss Remark <b style={{ color: "#c03636" }}>*</b></label>
            <textarea value={remark} onChange={(e) => setRemark(e.target.value)} rows={4} placeholder="Why was this quotation lost?" style={{ width: "100%", marginBottom: 14, padding: "10px 12px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 13.5, fontFamily: "inherit", boxSizing: "border-box" }} />
          </>
        )}
        <button className="f-submit" style={{ width: "100%", background: tab === "Loss" ? "#c03636" : undefined }} disabled={busy || (tab === "Win" ? !sqm : !remark.trim())} onClick={save}>
          {busy ? "Saving…" : tab === "Win" ? (q.status === "Win" ? "Add Invoice" : "Save Win") : "Save Loss"}
        </button>
      </div>
    </div>
  );
}

/* Searchable dropdown — type to filter + select */
function SearchSelect({ value, onChange, options, placeholder, disabled, getLabel }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const label = getLabel ? getLabel(value) : value;
  const ql = q.trim().toLowerCase();
  const filtered = ql ? options.filter((o) => (getLabel ? getLabel(o) : o).toLowerCase().includes(ql)) : options;
  return (
    <div style={{ position: "relative", marginBottom: 8 }}>
      <div onClick={() => !disabled && setOpen((v) => !v)} style={{ width: "100%", padding: "10px 12px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 13.5, background: disabled ? "#f0f0f4" : "#fff", cursor: disabled ? "not-allowed" : "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", color: label ? "#1c2340" : "#9aa2bd" }}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label || placeholder}</span>
        <span>▾</span>
      </div>
      {open && !disabled && (
        <div style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, background: "#fff", borderRadius: 10, boxShadow: "0 12px 30px rgba(20,25,60,.25)", zIndex: 60, maxHeight: 260, overflowY: "auto" }}>
          <div style={{ padding: 8, position: "sticky", top: 0, background: "#fff", borderBottom: "1px solid #eef1f8" }}>
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type to search…" style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #d7dcef", fontSize: 13 }} onClick={(e) => e.stopPropagation()} />
          </div>
          {filtered.length === 0 ? <div style={{ padding: 12, color: "#9aa2bd", fontSize: 12.5 }}>No match</div>
            : filtered.map((o, i) => (
              <div key={i} onClick={() => { onChange(o); setOpen(false); setQ(""); }} style={{ padding: "9px 12px", fontSize: 13, cursor: "pointer", borderBottom: "1px solid #f4f6fc" }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "#f4f6fc")} onMouseLeave={(e) => (e.currentTarget.style.background = "#fff")}>
                {getLabel ? getLabel(o) : o}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

/* quotation category label -> shared master config key */
const QCAT_KEY = { Louvers: "louvers", Fins: "fins", Shapes: "shapes" };

function FieldQuotationNew({ prefill }) {
  const nav = useNavigate();
  const edRef = useRef(undefined);
  if (edRef.current === undefined) { edRef.current = QUOTE_EDIT.data || null; QUOTE_EDIT.data = null; }   // capture once
  const ed = edRef.current;
  const pf = ed || prefill || {};
  const [f, setF] = useState({
    category: pf.category || "", partyName: pf.customer || pf.partyName || "", projectName: (pf.projects && pf.projects.length > 1) ? "" : (pf.projectName || (pf.projects || [])[0] || ""),
    address: pf.address || "", contactName: pf.contactName || "", contactNumber: pf.contactNumber || pf.mobile || "", clientEmail: pf.clientEmail || pf.email || "",
  });
  // single project -> prefill; multiple -> user selects from dropdown
  useEffect(() => {
    if (pf.projects && pf.projects.length === 1 && !f.projectName) setF((x) => ({ ...x, projectName: pf.projects[0] }));
    // eslint-disable-next-line
  }, []);
  /* item rows. ACP keeps grade/colour/thickness; Louvers/Fins/Shapes keep a
     `picks` object with the cascade fields (Code, Brand, Series Name, Colour
     Code, Base Grade, and Shape Size for Shapes) and the rate. */
  const [rows, setRows] = useState(ed?.items?.length
    ? ed.items.map((it) => {
        const rc = it.category || "ACP";
        if (rc === "ACP") return { grade: it.grade || "", thickness: it.thickness || "", colour: it.colour || "", colourCode: it.colourCode || "", rate: String(it.rate || ""), category: "ACP" };
        const cfg = PRODUCT_CATS[QCAT_KEY[rc]];
        const picks = {};
        if (cfg) catCascade(cfg).forEach((fl) => { if (it[fl.k] != null && it[fl.k] !== "") picks[fl.k] = it[fl.k]; });
        /* an older Shapes item kept its size in `measure` */
        if (cfg && rc === "Shapes" && picks.shapeSize == null && it.measure) picks.shapeSize = it.measure;
        return { category: rc, picks, rate: String(it.rate || "") };
      })
    : [{ grade: "", thickness: "", colour: "", colourCode: "", rate: "", category: "ACP" }]);
  const [cat, setCat] = useState("ACP");               // active category for new items
  const [gradeNames, setGradeNames] = useState([]);    // ACP product names (Grade Name dropdown)
  const [colourMap, setColourMap] = useState({});      // ACP productName -> [colour rows]
  /* Louvers / Fins / Shapes come from their own records masters (Products Master
     in admin). Each is loaded once into { names, colourMap } and cached here. */
  const [recData, setRecData] = useState({});          // category -> { names:[], colourMap:{} }
  const [tc, setTc] = useState(ed?.tc || {
    taxes: "Exclusive 18% GST", freight: "Exclusive", delivery: "15-20 days",
    payment: "100% advance", validity: "3 days", billing: "Billing will be in Sq. Mt.", remarks: "",
  });
  const [busy, setBusy] = useState(false);

  /* product master: grade names (product names) */
  useEffect(() => {
    api.productNames && api.productNames().then((d) => setGradeNames(d.names || [])).catch(() => {});
  }, []);
  /* grade select -> load its colour codes (cascade like state->areas) */
  const loadColours = async (name) => {
    if (!name || colourMap[name]) return;
    try { const d = await api.productsByName(name); setColourMap((m) => ({ ...m, [name]: d.rows || [] })); } catch {}
  };
  useEffect(() => { rows.forEach((r) => (r.category || "ACP") === "ACP" && r.grade && loadColours(r.grade)); /* eslint-disable-next-line */ }, [gradeNames.length]);

  /* ---- Louvers / Fins / Shapes masters (records), generic cascade ---- */
  const cfgFor = (category) => PRODUCT_CATS[QCAT_KEY[category]] || null;
  const cascadeFor = (category) => { const c = cfgFor(category); return c ? catCascade(c) : []; };
  const loadCat = async (category) => {
    if (category === "ACP" || recData[category]) return;
    const c = cfgFor(category); if (!c) return;
    try { const d = await api.listAll(c.module); setRecData((m) => ({ ...m, [category]: { rows: (d.records || []).map((r) => r.data || {}) } })); } catch {}
  };
  useEffect(() => { loadCat(cat); /* eslint-disable-next-line */ }, [cat]);
  /* when editing, pull in whatever categories the saved items already use */
  useEffect(() => { [...new Set(rows.map((r) => r.category))].forEach((c) => c && c !== "ACP" && loadCat(c)); /* eslint-disable-next-line */ }, []);
  const catRows = (category) => recData[category]?.rows || [];
  /* the choices for one cascade field, narrowed by the picks made before it */
  const optionsFor = (category, picks, fieldKey) => {
    const cascade = cascadeFor(category);
    const idx = cascade.findIndex((fl) => fl.k === fieldKey);
    if (idx < 0) return [];
    const before = cascade.slice(0, idx);
    const matched = catRows(category).filter((r) => before.every((pf) => !picks[pf.k] || String(r[pf.k] ?? "") === String(picks[pf.k])));
    return [...new Set(matched.map((r) => r[fieldKey]).filter((v) => v !== undefined && v !== null && String(v) !== ""))];
  };
  /* the single master row that matches every pick — its Price becomes the rate */
  const matchedCatRow = (category, picks) => {
    const cascade = cascadeFor(category);
    return catRows(category).find((r) => cascade.every((pf) => String(r[pf.k] ?? "") === String(picks[pf.k] ?? "")));
  };

  /* clicking a category button switches the item being filled. If the current
     (last) row is still empty it becomes that category; else a fresh row starts. */
  const pickCat = (c) => {
    setCat(c);
    loadCat(c);
    setRows((rs) => {
      const last = rs[rs.length - 1];
      const fresh = c === "ACP"
        ? { grade: "", thickness: "", colour: "", colourCode: "", rate: "", category: "ACP" }
        : { category: c, picks: {}, rate: "" };
      const lastEmpty = last && !last.grade && !last.rate && !(last.picks && Object.keys(last.picks).length);
      if (lastEmpty) { const copy = rs.slice(); copy[copy.length - 1] = fresh; return copy; }
      return [...rs, fresh];
    });
  };

  /* the customer's people, and which of them this quotation is for. The first
     is ticked to begin with, which is what used to happen automatically. */
  const pickContacts = Array.isArray(pf.contacts) ? pf.contacts.filter((c) => c && (c.name || c.mobile)) : [];
  const [chosen, setChosen] = useState(pickContacts.length ? [0] : []);
  const toggleContact = (i) => {
    setChosen((prev) => {
      const next = prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i].sort((a, b) => a - b);
      const picked = next.map((k) => pickContacts[k]).filter(Boolean);
      setF((x) => ({
        ...x,
        contactName: picked.map((c) => c.name).filter(Boolean).join(", "),
        contactNumber: picked.map((c) => c.mobile).filter(Boolean).join(", "),
        clientEmail: picked.map((c) => c.email).filter(Boolean).join(", "),
      }));
      return next;
    });
  };

  const inp = { width: "100%", marginBottom: 12 };
  const setRow = (i, k, v) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  return (
    <>
      <ScreenHead title={ed ? "Edit Quotation" : "New Quotation"} />
      <div className="f-form">
        {pf.customer && <div style={{ background: "#e8f7ee", color: "#1f7a44", fontSize: 12, padding: "8px 10px", borderRadius: 8, marginBottom: 12 }}>✓ Details carried from customer</div>}

        <label>Firm Name <b>*</b></label>
        <input value={f.partyName} onChange={(e) => setF({ ...f, partyName: e.target.value })} style={inp} />
        <label>Project Name</label>
        {(pf.projects && pf.projects.length > 1)
          ? <select value={f.projectName} onChange={(e) => setF({ ...f, projectName: e.target.value })} style={inp}>
              <option value="">— Select project —</option>
              {pf.projects.map((p, i) => <option key={i} value={p}>{p}</option>)}
            </select>
          : <input value={f.projectName} onChange={(e) => setF({ ...f, projectName: e.target.value })} style={inp} />}
        <label>Address</label>
        <textarea rows={2} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} style={inp} />
        {/* Which of the customer's people this quotation is for.

            A customer can hold several contacts. The quotation took only the
            first one, so a firm with three people always got the same name on
            it whoever the quotation was actually meant for. When there is more
            than one they are listed here, and the ones ticked — one, two or all
            of them — go onto the quotation. */}
        {pickContacts.length > 1 && (
          <>
            <label>Quotation For <b>*</b></label>
            <div style={{ background: "#f7f9ff", borderRadius: 12, padding: 10, marginBottom: 12 }}>
              {pickContacts.map((c, i) => (
                <label key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "7px 4px", borderTop: i ? "1px solid #e6ebf8" : "none", cursor: "pointer" }}>
                  <input type="checkbox" checked={chosen.includes(i)} onChange={() => toggleContact(i)} style={{ marginTop: 3, width: 17, height: 17 }} />
                  <span style={{ fontSize: 13 }}>
                    <b>{c.name || "—"}</b>
                    {c.designation ? <span style={{ color: "var(--muted)" }}> · {c.designation}</span> : null}
                    <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                      {[c.mobile, c.email].filter(Boolean).join(" · ") || "no number"}
                    </div>
                  </span>
                </label>
              ))}
            </div>
          </>
        )}

        <label>Contact Name</label>
        <input value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} style={inp} />
        <label>Contact Number</label>
        <input inputMode="numeric" value={f.contactNumber} onChange={(e) => setF({ ...f, contactNumber: e.target.value.replace(/\D/g, "") })} style={inp} />
        <label>Mail ID</label>
        <input type="email" value={f.clientEmail || ""} onChange={(e) => setF({ ...f, clientEmail: e.target.value })} style={inp} />

        {/* ---- Items: pick a category, then add grade+colour items (searchable) ---- */}
        <div style={{ fontWeight: 800, fontSize: 13.5, margin: "8px 0 8px", color: "var(--navy)" }}>Items</div>
        {/* category picker — the next item added belongs to the chosen category,
            and its grade/colour come from that category's master */}
        <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
          {["ACP", "Louvers", "Fins", "Shapes"].map((c) => {
            const on = cat === c;
            return (
              <button key={c} type="button" onClick={() => pickCat(c)}
                style={{ flex: "1 1 0", minWidth: 70, padding: "8px 6px", borderRadius: 9, border: "none", fontWeight: 800, fontSize: 12,
                  background: on ? "var(--navy)" : "#eef1ff", color: on ? "#fff" : "var(--navy)" }}>
                {c === "ACP" ? "ACP" : c}
              </button>
            );
          })}
        </div>
        {rows.map((r, i) => {
          const rc = r.category || "ACP";
          const colours = rc === "ACP" ? (colourMap[r.grade] || []) : [];
          return (
          <div key={i} style={{ background: "#f7f9ff", borderRadius: 12, padding: 12, marginBottom: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)" }}>
                Item {i + 1}
                <span style={{ marginLeft: 8, background: "#e4e9ff", color: "var(--navy)", borderRadius: 6, padding: "1px 7px", fontSize: 10.5, fontWeight: 800 }}>{rc}</span>
              </span>
              {rows.length > 1 && <button type="button" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} style={{ background: "none", border: "none", color: "#c03636", fontWeight: 700, fontSize: 12 }}>Remove</button>}
            </div>
            {rc === "ACP" ? (
              <>
                <label style={{ fontSize: 12 }}>Grade Name (Product)</label>
                <SearchSelect
                  value={r.grade}
                  placeholder="— Search & select grade —"
                  options={gradeNames}
                  onChange={(g) => { setRow(i, "grade", g); setRow(i, "colour", ""); setRow(i, "colourCode", ""); setRow(i, "thickness", ""); loadColours(g); }}
                />
                <label style={{ fontSize: 12 }}>Colour Code</label>
                <SearchSelect
                  value={r.colourCode ? { code: r.colourCode, colour: r.colour } : null}
                  placeholder={r.grade ? "— Search & select colour —" : "Select grade first"}
                  disabled={!r.grade}
                  options={colours}
                  getLabel={(c) => (c ? (c.colour && c.colour !== c.code ? `${c.code} · ${c.colour}` : c.code) : "")}
                  onChange={(c) => { setRow(i, "colourCode", c.code); setRow(i, "colour", c.colour); setRow(i, "thickness", c.thickness || ""); }}
                />
                {r.thickness && <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 8 }}>Thickness: {r.thickness}</div>}
              </>
            ) : (
              /* Louvers / Fins / Shapes — step through the master fields in order:
                 Code -> (Shape Size) -> Series Name -> Colour Code -> Grade Name.
                 A field with NOTHING to pick is SKIPPED (e.g. Colour Code is set
                 only for the Euramax series, so for other series it is hidden and
                 the next field opens straight away). The matched row's Price fills
                 the rate (still editable). */
              (() => {
                const picks = r.picks || {};
                const cascade = cascadeFor(rc);
                let prevSatisfied = true;
                return cascade.map((field, fi) => {
                  const opts = optionsFor(rc, picks, field.k);
                  const show = prevSatisfied && opts.length > 0;
                  const satisfied = !!picks[field.k] || opts.length === 0;   // picked, or nothing to pick
                  const node = show ? (
                    <div key={field.k}>
                      <label style={{ fontSize: 12 }}>{field.label}</label>
                      <SearchSelect
                        value={picks[field.k] || ""}
                        placeholder={`— Select ${field.label} —`}
                        options={opts}
                        onChange={(v) => setRows((rs) => rs.map((row, j) => {
                          if (j !== i) return row;
                          const np = { ...(row.picks || {}) };
                          np[field.k] = v;
                          cascadeFor(rc).slice(fi + 1).forEach((lf) => delete np[lf.k]);   // clear later picks
                          /* fill the rate from the master ONLY when it is still
                             empty — a rate the person has typed is never overwritten;
                             they are free to quote their own price */
                          const mr = matchedCatRow(rc, np);
                          const rate = (!row.rate && mr && (mr.price || mr.price === 0)) ? String(mr.price) : row.rate;
                          return { ...row, picks: np, rate };
                        }))}
                      />
                    </div>
                  ) : null;
                  prevSatisfied = prevSatisfied && satisfied;
                  return node;
                });
              })()
            )}
            <label style={{ fontSize: 12 }}>{rc === "Fins" ? "Running Feet (₹)" : "Rate (per sq ft ₹)"}</label>
            {/* the salesperson types any amount freely — no below-master warning here */}
            <input inputMode="decimal" value={r.rate} onChange={(e) => setRow(i, "rate", e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 350" style={{ width: "100%" }} />
            {r.rate && rc !== "Fins" && (
              <div style={{ fontSize: 11.5, color: "#1f7a44", marginTop: 6, fontWeight: 700 }}>
                = ₹{(Number(r.rate) * 10.764).toFixed(2)} / sq.mtr <span style={{ color: "var(--muted)", fontWeight: 500 }}>(auto — Rate × 10.764)</span>
              </div>
            )}
          </div>
          );
        })}
        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          {/* a new item takes whichever category is selected above */}
          <button type="button" onClick={() => setRows((rs) => [...rs, cat === "ACP" ? { grade: "", thickness: "", colour: "", colourCode: "", rate: "", category: "ACP" } : { category: cat, picks: {}, rate: "" }])} style={{ flex: 1, padding: "9px", borderRadius: 10, border: "1.5px dashed var(--navy)", background: "#fff", color: "var(--navy)", fontWeight: 700, fontSize: 12.5 }}>
            ➕ Add {cat} Item
          </button>
        </div>

        {/* ---- Terms & Conditions ---- */}
        <div style={{ fontWeight: 800, fontSize: 13.5, margin: "6px 0 10px", color: "var(--navy)" }}>Terms & Conditions</div>
        <label>Taxes</label>
        <select value={tc.taxes} onChange={(e) => setTc({ ...tc, taxes: e.target.value })} style={inp}>
          <option>Exclusive 18% GST</option><option>Inclusive 18% GST</option>
        </select>
        <label>Freight</label>
        <select value={tc.freight} onChange={(e) => setTc({ ...tc, freight: e.target.value })} style={inp}>
          <option>Exclusive</option><option>Inclusive</option>
        </select>
        <label>Delivery Time</label>
        <input value={tc.delivery} onChange={(e) => setTc({ ...tc, delivery: e.target.value })} style={inp} />
        <label>Payment</label>
        <input value={tc.payment} onChange={(e) => setTc({ ...tc, payment: e.target.value })} style={inp} />
        <label>Validity</label>
        <input value={tc.validity} onChange={(e) => setTc({ ...tc, validity: e.target.value })} style={inp} />
        <label>Billing</label>
        <input value={tc.billing} disabled style={{ ...inp, background: "#f1f3f8", color: "var(--muted)" }} />
        <label>Remarks</label>
        <textarea rows={2} value={tc.remarks} onChange={(e) => setTc({ ...tc, remarks: e.target.value })} style={inp} />

        <button className="f-submit" style={{ width: "100%" }}
          disabled={!f.partyName || !rows.some((r) => r.rate) || busy}
          onClick={async () => {
            setBusy(true);
            try {
              const items = rows.filter((r) => r.rate).map((r) => {
                const rc = r.category || "ACP";
                if (rc === "ACP") {
                  return { grade: r.grade, colour: r.colour, colourCode: r.colourCode, thickness: r.thickness, rate: Number(r.rate), category: "ACP", ratePerSqm: +(Number(r.rate) * 10.764).toFixed(2) };
                }
                /* Louvers / Fins / Shapes — keep every cascade field flat on the
                   item (Code, Brand, Series Name, Colour Code, Base Grade, and
                   Shape Size for Shapes), plus a few old keys so existing views
                   and the PDF still read something sensible. */
                const picks = r.picks || {};
                const cfg = cfgFor(rc);
                const base = { category: rc, ...picks, rate: Number(r.rate) };
                base.grade = cfg ? (picks[cfg.nameField.k] || "") : "";   // the code, for compact views
                base.colourCode = picks.colourCode || "";
                base.colour = picks.colourCode || "";
                if (picks.shapeSize) base.measure = picks.shapeSize;      // shapes size, old key
                if (rc === "Fins") base.fins = true;                      // flat Running-Feet amount
                else base.ratePerSqm = +(Number(r.rate) * 10.764).toFixed(2);
                return base;
              });
              if (ed) {
                /* EDIT — number increment: EP/08/160/26-27 -> .1 -> .2 */
                const base = ed.baseNo || ed.quoteNo || ed.id;
                const editCount = (ed.editCount || 0) + 1;
                const m = String(base).match(/^(EP\/\d+\/\d+)(\/.*)$/);
                const newNo = m ? `${m[1]}.${editCount}${m[2]}` : `${base}.${editCount}`;
                await api.update("quotation", ed._id, {
                  ...ed, ...f, customer: f.partyName, mobile: f.contactNumber,
                  items, grade: items[0]?.grade, colour: items[0]?.colour, rate: items[0]?.rate,
                  tc, quoteNo: newNo, baseNo: base, editCount,
                  /* a re-edited quotation needs fresh approval: send it back to
                     Pending, stamp today's date on it, and move it to the top of
                     the admin list (updatedAt) */
                  status: "Pending", approvedAt: "", approvedBy: "",
                  createdAt: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
                  updatedAt: new Date().toISOString(),
                });
                const updMsg = `${CU().name} updated quotation ${newNo}`;
                const updNote = {
                  quoteNo: newNo, party: f.partyName, project: f.projectName || "",
                  contact: [f.contactName, f.contactNumber].filter(Boolean).join(" · "),
                  grade: items[0]?.grade || "", colour: items[0]?.colour || "",
                  rate: items[0]?.rate || "", qty: items[0]?.qty || "", by: CU().name,
                };
                try { await api.create("notification", { title: "Quotation Updated", message: updMsg, forRole: "Admin", link: "/admin/sfa/quotation", quotation: updNote, at: new Date().toISOString() }); } catch {}
                const hodUpd = CU().manager || CU().hod || "";
                if (hodUpd) {
                  try { await api.create("notification", { title: "Quotation Updated", message: updMsg, to: hodUpd, link: "/app/m/quotation", quotation: updNote, at: new Date().toISOString() }); } catch {}
                }
              } else {
                const quoteNo = await nextQuoteNo();
                await api.create("quotation", {
                  id: quoteNo, quoteNo, baseNo: quoteNo, editCount: 0,
                  ...f, customer: f.partyName, mobile: f.contactNumber,
                  items, grade: items[0]?.grade, colour: items[0]?.colour, rate: items[0]?.rate,
                  tc, status: "Pending",
                  createdBy: CU().name, createdById: CU().id, createdByPhone: CU().mobile || CU().phone || "",
                  createdByDesignation: CU().designation || CU().role || "",
                  createdByEmail: CU().email || "",
                  createdAt: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
                });
                /* Admin sees it as before, and so does the person's own HOD —
                   they were being left out, so a quotation from their team went
                   past them. The figures travel with the message, so opening the
                   notification shows the quotation rather than just its number. */
                const quoteNote = {
                  quoteNo, party: f.partyName, project: f.projectName || "",
                  contact: [f.contactName, f.contactNumber].filter(Boolean).join(" · "),
                  grade: items[0]?.grade || "", colour: items[0]?.colour || "",
                  rate: items[0]?.rate || "", qty: items[0]?.qty || "",
                  by: CU().name,
                };
                const quoteMsg = `${CU().name} created quotation ${quoteNo} for ${f.partyName}`;
                try { await api.create("notification", { title: "New Quotation", message: quoteMsg, forRole: "Admin", link: "/admin/sfa/quotation", quotation: quoteNote, at: new Date().toISOString() }); } catch {}
                const myHod = CU().manager || CU().hod || "";
                if (myHod) {
                  try { await api.create("notification", { title: "New Quotation", message: quoteMsg, to: myHod, link: "/app/m/quotation", quotation: quoteNote, at: new Date().toISOString() }); } catch {}
                }
                /* mail notification to sales1@eurobondacp.com */
                /* the mail telling the quotation desk goes out from the server
                   when the record is created — the addresses live there, in one
                   place, instead of needing a new build on every phone */
              }
              nav("/app/m/quotation");
            } catch (e) { alert(e.message); setBusy(false); }
          }}>
          {ed ? "Update Quotation" : "Save Quotation"}
        </button>
      </div>
    </>
  );
}

/* ============================================================================
   CUSTOMERS — follow-up entries nunchi automatic ga build ayina list.
   Search + filter; Near-by mode: user ki set chesina range (admin -> Users)
   lopala unna customers matrame.
============================================================================ */
/* Projects within walking distance.

   The same idea as Near By Customers, but over Project Projection entries: a
   person standing on a site can see which projects their team has already
   recorded around them instead of searching by name. The range is the one the
   admin set for that person. */
function FieldNearbyProjects() {
  const nav = useNavigate();
  const [rows, setRows] = useState(null);
  const [myLoc, setMyLoc] = useState(null);
  const [q, setQ] = useState("");
  const rangeM = Number(CU().nearby_range_m || CU().nearbyRange || 500);

  /* This person's own projects. Reading everyone's put a colleague's project on
     someone's screen, which is not what this is for. */
  const loadProjects = () => api.list("projectProjection", true)
    .then((d) => setRows((d.records || []).map((r) => ({ _id: r.id, ...r.data }))))
    .catch(() => setRows([]));

  useEffect(() => {
    navigator.geolocation?.getCurrentPosition(
      (pos) => setMyLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => setMyLoc("denied"),
      { enableHighAccuracy: true, timeout: 15000 }
    );
    loadProjects();
    // eslint-disable-next-line
  }, []);
  useAppRefresh(() => { setRows(null); loadProjects(); });

  const list = useMemo(() => {
    if (!rows) return null;
    const term = q.trim().toLowerCase();
    let base = rows.filter((r) => r.lat && r.lng);
    if (term) base = base.filter((r) => `${r.projectName} ${r.address || ""} ${r.city || ""}`.toLowerCase().includes(term));
    if (myLoc === null) return null;      // waiting for the position
    if (myLoc === "denied") return base;
    return base
      .map((r) => ({ ...r, dist: haversineKm(myLoc, { lat: Number(r.lat), lng: Number(r.lng) }) }))
      .filter((r) => r.dist * 1000 <= rangeM)
      .sort((a, b) => a.dist - b.dist);
  }, [rows, myLoc, rangeM, q]);

  const firstContact = (r) => {
    const c = (r.contacts || [])[0] || {};
    const p = (c.people || [])[0] || {};
    return { firm: c.firmName || "", person: p.person || "", designation: p.designation || "", number: p.number || "" };
  };

  return (
    <>
      <ScreenHead title="Near By Projects" />
      <div className="f-list-pad">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search project or address…"
          style={{ width: "100%", padding: "9px 11px", borderRadius: 10, border: "1px solid #d7dcef", fontSize: 13, marginBottom: 10 }} />
        {/* What was found, and what was left out and why.

            A project only appears here if a position was saved with it. When a
            team's projects were entered without capturing the location there is
            nothing to measure a distance against, so the screen looked empty
            however far the range was widened — with no way to tell that from
            "nothing nearby". The counts say which it is. */}
        <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 8 }}>
          Projects within {rangeM >= 1000 ? `${(rangeM / 1000).toFixed(1)} km` : `${rangeM} m`} of you
          {rows !== null && (
            <span>
              {" · "}{(list || []).length} of {rows.filter((r) => r.lat && r.lng).length} with a location
              {rows.length > rows.filter((r) => r.lat && r.lng).length && (
                <span style={{ color: "#8a5200" }}>
                  {" · "}{rows.length - rows.filter((r) => r.lat && r.lng).length} saved without one
                </span>
              )}
            </span>
          )}
        </div>
        {myLoc === "denied" && (
          <div style={{ background: "#fff7e6", border: "1px solid #ffc069", borderRadius: 10, padding: "10px 12px",
            fontSize: 12.5, color: "#8a5200", marginBottom: 10 }}>
            Turn on location to see what is near you. Until then every project with a saved position is listed.
          </div>
        )}
        {list === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : list.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--muted)", padding: 40, fontSize: 13 }}>
            <Building2 size={32} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div style={{ fontWeight: 700 }}>No projects in your range</div>
            <div style={{ fontSize: 12, marginTop: 4 }}>A project shows here once it is saved with its location.</div>
          </div>
        ) : list.map((r, i) => {
          const c = firstContact(r);
          return (
            <div key={i} style={{ background: "#fff", borderRadius: 10, padding: "10px 12px", marginBottom: 7, boxShadow: "var(--shadow)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: 700, fontSize: 13 }}>
                <span>{r.projectName || "Project"}</span>
                <span style={{ textAlign: "right", flexShrink: 0 }}>
                  {r.dist != null && <span style={{ color: "var(--accent)", fontSize: 11.5 }}>{fmtKm(r.dist)}</span>}
                </span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 3, alignItems: "center" }}>
                {r.projectType && <span style={{ fontSize: 10.5, background: "var(--accent-soft)", color: "var(--accent)", fontWeight: 700, padding: "1px 7px", borderRadius: 6 }}>{r.projectType}</span>}
              </div>
              {(r.address || r.city) && (
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 3 }}>📍 {r.address || r.city}</div>
              )}
              {(c.person || c.firm) && (
                <div style={{ fontSize: 11.5, color: "var(--ink)", marginTop: 3 }}>
                  {[c.firm, c.person, c.designation].filter(Boolean).join(" · ")}
                </div>
              )}
              <div style={{ display: "flex", gap: 5, marginTop: 7, flexWrap: "wrap" }}>
                {c.number && <button onClick={() => (window.location.href = `tel:${c.number}`)} style={{ ...actBtn("#1f9d55"), padding: "6px 8px", fontSize: 11 }}>📞</button>}
                <button onClick={() => {
                  const text = [r.address, r.city].filter(Boolean).join(", ") || r.projectName || "";
                  const dest = encodeURIComponent(text || `${r.lat},${r.lng}`);
                  window.open(`https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=driving`, "_blank");
                }} style={{ ...actBtn("#1a73e8"), background: "#e8f1ff", color: "#1a73e8", padding: "6px 8px", fontSize: 11 }}>🧭 Direction</button>
                <button onClick={() => nav("/app/m/projectProjection")}
                  style={{ ...actBtn("#3949ab"), background: "#eef1ff", color: "#3949ab", padding: "6px 8px", fontSize: 11 }}>👁 Open</button>
              </div>
            </div>
          );
        })}

      </div>
    </>
  );
}

function FieldCustomers({ nearbyOnly = false }) {
  const nav = useNavigate();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [myLoc, setMyLoc] = useState(null);
  const [viewCust, setViewCust] = useState(null);
  /* the Home tile counts today's customers, so the list opens on the same day */
  const [scope, setScope] = useState(() => {
    try { return new URLSearchParams(window.location.search).get("all") ? "all" : "today"; } catch { return "today"; }
  });
  const rangeM = Number(CU().nearby_range_m || CU().nearbyRange || 500);   // per-user (admin set)

  useEffect(() => {
    if (!nearbyOnly) return;
    navigator.geolocation?.getCurrentPosition(
      (pos) => setMyLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => setMyLoc("denied"),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  }, [nearbyOnly]);

  /* This person's own customers, on both the Customers list and Near By. */
  const loadCustomers = () => api.customers(q.trim(), true)
    .then((d) => setRows(d.customers || []))
    .catch(() => setRows([]));
  useEffect(() => {
    const t = setTimeout(loadCustomers, q ? 300 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);
  useAppRefresh(() => { setRows(null); loadCustomers(); });

  const list = useMemo(() => {
    if (!rows) return null;
    let base = rows;
    if (!nearbyOnly && scope === "today") {
      const now = new Date();
      const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const dayOf = (v) => {
        const t = String(v || "").trim();
        if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
        const d = new Date(t);
        if (isNaN(d.getTime())) return "";
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      };
      base = base.filter((r) => dayOf(r.last_followup || r.createdAt || r.date || r._at) === todayKey);
    }
    if (!nearbyOnly) return base;
    /* Still finding the phone's position. Showing everything for that moment
       and then filtering is what made a row appear and disappear again; the
       screen waits instead. */
    if (myLoc === null) return null;
    if (myLoc === "denied") return base;
    return base
      .map((r) => ({ ...r, dist: r.lat && r.lng ? haversineKm(myLoc, { lat: Number(r.lat), lng: Number(r.lng) }) : null }))
      .filter((r) => r.dist != null && r.dist * 1000 <= rangeM)
      .sort((a, b) => a.dist - b.dist);
  }, [rows, myLoc, nearbyOnly, rangeM, scope]);
  /* ten at a time — see usePhonePager */
  const pager = usePhonePager(list, 10, scope + "|" + q);


  return (
    <>
      <ScreenHead
        title={nearbyOnly ? "Near By Customers" : "Customers"}
        right={!nearbyOnly && (
          <button onClick={() => nav("/app/followup/new")}
            style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "6px 11px", borderRadius: 9, border: "none", background: "var(--navy)", color: "#fff", fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}>
            <Plus size={14} /> Add
          </button>
        )}
      />
      <div className="f-list-pad" style={{ paddingTop: 12 }}>
        {/* opened from the Home tile: today's customers first, with one tap to see the rest */}
        {!nearbyOnly && (
          <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
            {[["today", "Added today"], ["all", "All customers"]].map(([k, lbl]) => (
              <button key={k} onClick={() => setScope(k)}
                style={{ flex: 1, padding: "7px 0", borderRadius: 9, fontSize: 12.5, fontWeight: 700, cursor: "pointer",
                  border: "1px solid " + (scope === k ? "var(--navy)" : "#d7dcef"),
                  background: scope === k ? "var(--navy)" : "#fff", color: scope === k ? "#fff" : "var(--muted)" }}>
                {lbl}
              </button>
            ))}
          </div>
        )}
        <div style={{ position: "relative", marginBottom: 12 }}>
          <Search size={15} color="var(--muted)" style={{ position: "absolute", left: 12, top: 12 }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name / mobile / place / contact…"
            style={{ width: "100%", padding: "10px 12px 10px 34px", borderRadius: 12, border: "1.5px solid #d7dcef", fontSize: 13.5, background: "#fff" }} />
        </div>

        {nearbyOnly && (
          <div style={{ background: "#eef4ff", color: "#33406b", padding: "8px 11px", borderRadius: 10, fontSize: 12, marginBottom: 10, fontWeight: 600 }}>
            Showing customers within <b>{rangeM >= 1000 ? (rangeM / 1000) + " km" : rangeM + " m"}</b> of you
            {/* A customer appears here only if a position was saved with the
                entry, so the counts say how many could be measured at all —
                otherwise an empty screen reads as a fault. */}
            {rows !== null && (
              <span style={{ fontWeight: 500 }}>
                {" · "}{(list || []).length} of {rows.filter((r) => r.lat && r.lng).length} with a location
                {rows.length > rows.filter((r) => r.lat && r.lng).length && (
                  <span style={{ color: "#8a5200" }}>
                    {" · "}{rows.length - rows.filter((r) => r.lat && r.lng).length} saved without one
                  </span>
                )}
              </span>
            )}
          </div>
        )}
        {nearbyOnly && myLoc === "denied" && (
          <div style={{ background: "#fdf0e6", color: "#a35a1f", padding: 10, borderRadius: 10, fontSize: 12.5, marginBottom: 12 }}>
            Location is off — turn on GPS to see near-by customers.
          </div>
        )}

        {list === null ? (
          <div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div>
        ) : list.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--muted)", padding: 40, fontSize: 13 }}>
            <Users size={32} style={{ opacity: 0.4, marginBottom: 8 }} />
            <div style={{ fontWeight: 700 }}>{nearbyOnly ? "No customers in your range" : "No customers yet"}</div>
            <div style={{ fontSize: 12, marginTop: 4 }}>Customer entries you save will appear here automatically.</div>
          </div>
        ) : pager.slice.map((r, i) => (
          <div key={i} style={{ background: "#fff", borderRadius: 10, padding: "10px 12px", marginBottom: 7, boxShadow: "var(--shadow)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: 700, fontSize: 13 }}>
              <span>{r.name}</span>
              <span style={{ textAlign: "right", flexShrink: 0 }}>
                {r.dist != null && <span style={{ color: "var(--accent)", fontSize: 11.5 }}>{fmtKm(r.dist)}</span>}
              </span>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 2, alignItems: "center" }}>
              {r.type && <span style={{ fontSize: 10.5, background: "var(--accent-soft)", color: "var(--accent)", fontWeight: 700, padding: "1px 7px", borderRadius: 6 }}>{r.type}</span>}
              <span style={{ fontSize: 11, color: "var(--muted)", fontWeight: 600 }}>{r.followups} follow-up{r.followups > 1 ? "s" : ""}</span>
              {(r.place || r.address) && <span style={{ fontSize: 11, color: "var(--muted)" }}>📍 {r.place || r.address}</span>}
            </div>
            <div style={{ display: "flex", gap: 5, marginTop: 7, flexWrap: "wrap" }}>
              {r.mobile && <button onClick={() => (window.location.href = `tel:${r.mobile}`)} style={{ ...actBtn("#1f9d55"), padding: "6px 8px", fontSize: 11 }}>📞</button>}
              {r.mobile && <button onClick={() => window.open(`https://wa.me/91${r.mobile}`, "_blank")} style={{ ...actBtn("#25d366"), padding: "6px 8px", fontSize: 11 }}>💬</button>}
              {/* road directions from where you are to this customer */}
              <button onClick={() => {
                /* Send the written address as the destination so Google shows it
                   in "Choose destination" exactly as it is saved. The saved
                   coordinates go along only as a hint for short addresses. */
                const parts = [r.address, r.place, r.state].filter(Boolean);
                const text = parts.join(", ") || r.name || "";
                if (!text && !(r.lat && r.lng)) { alert("No address saved for this customer."); return; }
                const dest = encodeURIComponent(text || `${r.lat},${r.lng}`);
                const hint = (r.lat && r.lng) ? `&destination_place_id=&center=${r.lat},${r.lng}` : "";
                window.open(`https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=driving${hint}`, "_blank");
              }} style={{ ...actBtn("#1a73e8"), background: "#e8f1ff", color: "#1a73e8", padding: "6px 8px", fontSize: 11 }}>🧭 Direction</button>
              <button onClick={() => setViewCust(r)} style={{ ...actBtn("#3949ab"), background: "#eef1ff", color: "#3949ab", padding: "6px 8px", fontSize: 11 }}>👁 View</button>
              <button onClick={() => { CUST_EDIT.data = r; nav("/app/customer/edit"); }} style={{ ...actBtn("#f59e0b"), background: "#fef3e2", color: "#c07f00", padding: "6px 8px", fontSize: 11 }}>✎ Edit</button>
              <button onClick={() => { QUOTE_PREFILL.data = { customer: r.name, partyName: r.name, contactName: r.contactName || r.name, contactNumber: r.mobile, mobile: r.mobile, email: r.email, clientEmail: r.email, address: r.address || r.place, category: r.category, contacts: Array.isArray(r.contacts) ? r.contacts : [], projects: r.projects || (r.projectName ? String(r.projectName).split(",").map((x) => x.trim()).filter(Boolean) : []), type: r.type }; nav("/app/m/quotation/new"); }} style={{ ...actBtn("#0b3c8c"), background: "#e8f0ff", color: "#0b3c8c", padding: "6px 8px", fontSize: 11 }}>📄 Quote</button>
            </div>
          </div>
        ))}
        <PhonePager pager={pager} />

      </div>
      {viewCust && (
        <div className="f-sheet-mask" onClick={() => setViewCust(null)}>
          <div className="f-sheet sheet-3d" onClick={(e) => e.stopPropagation()} style={{ maxHeight: "85vh", overflowY: "auto" }}>
            <div style={{ fontFamily: "Bricolage Grotesque", fontWeight: 800, fontSize: 17, marginBottom: 12 }}>{viewCust.name}</div>
            <div style={{ display: "grid", gap: 7, fontSize: 13 }}>
              {viewCust.category && <div><b>Category:</b> {viewCust.category}</div>}
              {viewCust.mobile && <div><b>Mobile:</b> {viewCust.mobile}</div>}
              {(viewCust.projectName || (viewCust.projects && viewCust.projects.length)) && <div><b>Projects:</b> {viewCust.projectName || (viewCust.projects || []).join(", ")}</div>}
              {viewCust.address && <div><b>Address:</b> {viewCust.address}</div>}
              {Array.isArray(viewCust.contacts) && viewCust.contacts.length > 0 && (
                <div><b>Contacts:</b> {viewCust.contacts.map((c) => `${c.name || ""} (${c.mobile || ""})`).join(", ")}</div>
              )}
              {viewCust.by && <div><b>Created By:</b> {viewCust.by}</div>}
            </div>

            {/* Quotations for this customer */}
            <CustomerQuotations customer={viewCust} />

            {Array.isArray(viewCust.updates) && viewCust.updates.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <div style={{ fontWeight: 800, fontSize: 13, color: "var(--muted)", marginBottom: 8 }}>📋 Follow-up History</div>
                <div style={{ display: "grid", gap: 8 }}>
                  {viewCust.updates.slice().reverse().map((u, i) => (
                    <div key={i} style={{ borderLeft: "3px solid var(--accent)", background: "#f6f8fd", borderRadius: 8, padding: "8px 10px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                        <b>{u.type || "Visit"}</b>
                        <span style={{ color: "var(--muted)", fontSize: 11 }}>{u.date || (u.at ? String(u.at).slice(0, 10) : "")}</span>
                      </div>
                      {u.remark && <div style={{ fontSize: 11.5, color: "var(--ink)", marginTop: 2 }}>{u.remark}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              <button onClick={() => { FOLLOWUP_QUICK.data = { name: viewCust.name, mobile: viewCust.mobile, category: viewCust.category, address: viewCust.address, contactName: viewCust.contactName, projects: viewCust.projects, contacts: viewCust.contacts, existing: viewCust }; setViewCust(null); nav("/app/followup/quick"); }} style={{ flex: 1, ...actBtn("#1f9d55") }}>➕ Follow Up</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* Customer quotations list (with quotation numbers) in View modal */
function CustomerQuotations({ customer }) {
  const [quotes, setQuotes] = useState(null);
  useEffect(() => {
    api.list("quotation", false).then((d) => {
      const all = (d.records || []).map((r) => ({ _id: r.id, ...r.data }));
      const mine = all.filter((q) => (q.customer === customer.name) || (q.partyName === customer.name) || (customer.mobile && q.mobile === customer.mobile));
      setQuotes(mine);
    }).catch(() => setQuotes([]));
  }, [customer]);

  if (!quotes || quotes.length === 0) return null;
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontWeight: 800, fontSize: 13, color: "var(--muted)", marginBottom: 8 }}>📄 Quotations ({quotes.length})</div>
      <div style={{ display: "grid", gap: 8 }}>
        {quotes.map((q, i) => (
          <div key={i} style={{ borderLeft: "3px solid #10b981", background: "#e5f9f1", borderRadius: 8, padding: "8px 10px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <b>{q.quoteNo || q.number || q.id || "Quotation"}</b>
              <span style={{ color: q.status === "Win" ? "#059669" : "#c07f00", fontSize: 11, fontWeight: 800 }}>{q.status || "Pending"}</span>
            </div>
            {(q.grade || q.value || q.rate) && <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>{q.grade || ""} {q.rate ? "· ₹" + q.rate + "/sqft" : ""}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}



const STATUS_OPTS = {
  enquiry: ["Review Pending", "Inprocess", "Completed", "Win", "Close"],
  projectProjection: ["Running", "Hold", "Win", "Loss"],
  task: ["Pending", "In Progress", "Completed", "Close", "Rejected"],
  salesToSpec: ["Pending", "Process", "Work Done", "Approved", "Rejected"],
  specToSales: ["Pending", "Process", "Work Done", "Approved", "Rejected"],
};

function FieldThreadRoute() {
  const { mod, rid } = useParams();
  return <FieldGenericThread mod={mod} id={rid} />;
}

function FieldGenericThread({ mod, id }) {
  const [rec, setRec] = useState(null);
  const [text, setText] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => api.get(mod, id).then((d) => setRec({ _id: d.record.id, ...d.record.data })).catch(() => {});
  useEffect(() => { load(); }, [mod, id]);



  const send = async () => {
    if (!text.trim() && !file) return;
    setBusy(true);
    try {
      let doc = "";
      if (file) { const u = await api.uploadPhoto(file, mod); doc = u.url; }
      const msgText = text.trim();
      const thread = [...(rec.thread || []), { by: CU().name, text: msgText, doc, at: new Date().toLocaleString("en-IN") }];
      const data = { ...rec, thread }; delete data._id;
      await api.update(mod, id, data);
      /* admin panel bell ki: evaru reply chesaro name tho + click cheste aa module open */
      try {
        const cfg = APP_MODS[mod] || {};
        await api.notify({ to: "ADMIN", title: `${CU().name} replied — ${rec.id || mod}`, message: msgText.slice(0, 120), adminLink: "/admin/" + (cfg.path || "sfa/" + mod), createdAt: new Date().toLocaleString("en-IN") });
      } catch {}
      /* Tell the other people on this record.

         Only a leave request did this, so a reply on a project, a task or a
         spec request reached the admin panel and nobody else — the person it
         was meant for had to open the app and go looking. Everyone named on the
         record is told, the sender is skipped, and the notification carries the
         conversation's own address so tapping it opens the conversation rather
         than a list. */
      const meNow = CU().name;
      const assignees = Array.isArray(rec.assigneeList) && rec.assigneeList.length
        ? rec.assigneeList
        : String(rec.assignee || "").split(",").map((x) => x.trim()).filter(Boolean);
      const others = mod === "leave"
        ? [meNow === rec.createdBy ? (rec.approvedBy || rec.manager || CU().manager) : rec.createdBy]
        : [...assignees, rec.specPerson, rec.salesPerson, rec.createdBy];
      const told = new Set();
      for (const who of others) {
        const name = String(who || "").trim();
        if (!name || name === meNow || told.has(name.toLowerCase())) continue;
        told.add(name.toLowerCase());
        try {
          await api.notify({
            to: name,
            title: `Message on ${(APP_MODS[mod] || {}).appLabel || rec.id || mod}`,
            message: `${meNow}: ${msgText.slice(0, 100)}`,
            link: `/app/thread/${mod}/${id}`,
            createdAt: new Date().toLocaleString("en-IN"),
          });
        } catch {}
      }
      setText(""); setFile(null); load();
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  if (!rec) return <><ScreenHead title="Details" /><div style={{ padding: 10 }}><SkeletonList rows={10} fill /></div></>;
  const thread = rec.thread || [];

  return (
    <>
      <ScreenHead title={rec.id || "Details"} />
      <div style={{ padding: "12px 16px", background: "#fff", borderBottom: "1px solid #eceff8" }}>
        <div style={{ fontWeight: 800, fontSize: 14 }}>{rec.name || rec.project || rec.customer || rec.title || rec.category || rec.type || mod} {rec.amount || rec.value ? "· ₹" + Number(rec.amount || rec.value).toLocaleString("en-IN") : ""}</div>
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>{rec.product || rec.desc || rec.help || rec.details || rec.specHelp || ""}</div>
        {/* Expense full details */}
        {mod === "expense" && (
          <div style={{ marginTop: 8, background: "#f6f8fd", borderRadius: 10, padding: "9px 11px", fontSize: 12, display: "grid", gap: 4 }}>
            {rec.category && <div><b>Category:</b> {rec.category}</div>}
            {rec.type && <div><b>Type:</b> {rec.type}</div>}
            {rec.amount != null && <div><b>Amount:</b> ₹{Number(rec.amount).toLocaleString("en-IN")}</div>}
            {rec.date && <div><b>Date:</b> {rec.date}</div>}
            {rec.desc && rec.desc !== "--" && <div><b>Description:</b> {rec.desc}</div>}
            {rec.createdBy && <div><b>By:</b> {rec.createdBy}</div>}
            {rec.status && <div><b>Status:</b> {rec.status}</div>}
          </div>
        )}
        {/* Leave full details */}
        {mod === "leave" && (
          <div style={{ marginTop: 8, background: "#f6f8fd", borderRadius: 10, padding: "9px 11px", fontSize: 12, display: "grid", gap: 4 }}>
            {rec.type && <div><b>Leave Type:</b> {rec.type}</div>}
            {rec.mode && <div><b>Mode:</b> {rec.mode}</div>}
            {rec.from && <div><b>From:</b> {rec.from}</div>}
            {rec.to && <div><b>To:</b> {rec.to}</div>}
            {rec.reason && <div><b>Reason:</b> {rec.reason}</div>}
            {rec.approvedBy && <div><b>Approved By:</b> {rec.approvedBy}</div>}
            {rec.status && <div><b>Status:</b> {rec.status}</div>}
          </div>
        )}
        {/* full project details (Sales/Spec/Projection): open cheyaganē full info */}
        {["projectProjection", "salesToSpec", "specToSales"].includes(mod) && (
          <div style={{ marginTop: 8, background: "#f6f8fd", borderRadius: 10, padding: "9px 11px", fontSize: 12, display: "grid", gap: 4 }}>
            {rec.firm && <div><b>Firm/Builder:</b> {rec.firm}</div>}
            {rec.city && <div><b>City:</b> {rec.city}</div>}
            {rec.projectType && <div><b>Type:</b> {rec.projectType}</div>}
            {(rec.value || rec.amount) && <div><b>Value:</b> ₹{Number(rec.value || rec.amount).toLocaleString("en-IN")}</div>}
            {rec.salesPerson && <div><b>Sales Person:</b> {rec.salesPerson}</div>}
            {rec.specPerson && <div><b>Spec Person:</b> {rec.specPerson}</div>}
            {rec.source && <div><b>Source:</b> {rec.source}</div>}
            {rec.createdBy && <div><b>Created By:</b> {rec.createdBy}</div>}
            {rec.details && <div><b>Details:</b> {rec.details}</div>}
          </div>
        )}
        {/* first photos attached at creation */}
        {(rec.photo || rec.photos || rec.doc) && (
          <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
            {[rec.photo, rec.doc, ...(Array.isArray(rec.photos) ? rec.photos : []), ...(Array.isArray(rec.attachments) ? rec.attachments : [])].filter(Boolean).filter((u, i, a) => a.indexOf(u) === i).map((u, i) => (
              isPdfUrl(u)
                ? <span key={i} onClick={() => openAppPhoto(u)} style={{ fontSize: 12, color: "var(--accent)", fontWeight: 700, cursor: "pointer" }}>📄 Attachment</span>
                : <img key={i} src={u} alt="" onClick={() => openAppPhoto(u)} style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 8, border: "1px solid #dfe4f0", cursor: "pointer" }} />
            ))}
          </div>
        )}
        {(rec.colourApproved || rec.sqmApproved) && (
          <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
            {rec.colourApproved && <span style={{ fontSize: 11, background: "#eef1ff", color: "#3949ab", padding: "3px 8px", borderRadius: 6 }}>Colour: {rec.colourApproved}</span>}
            {rec.sqmApproved && <span style={{ fontSize: 11, background: "#e8f7ee", color: "#1f7a44", padding: "3px 8px", borderRadius: 6 }}>Sq.m: {rec.sqmApproved}</span>}
          </div>
        )}
        {rec.rejectRemark && <div style={{ background: "#fdecec", color: "#c03636", fontSize: 12, padding: "6px 8px", borderRadius: 8, marginTop: 6 }}>Rejected: {rec.rejectRemark}</div>}
        {/* Project Projection's chat is a conversation and nothing else — the
            status, the monthly update and the spec tag were all taken off it.
            Status and monthly updates belong on the record itself, and this
            screen is for the admin and the sales person to talk. Every other
            module still updates its status from here. */}
        {STATUS_OPTS[mod] && mod !== "projectProjection" && (
          <div style={{ marginTop: 8 }}>
            <label style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)" }}>Update Status</label>
            <select value={rec.status || ""} onChange={async (e) => {
              const newStatus = e.target.value;
              const data = { ...rec, status: newStatus }; delete data._id;
              try { await api.update(mod, id, data); setRec({ ...rec, ...data, _id: rec._id }); } catch (er) { alert(er.message); }
            }} style={{ width: "100%", padding: "9px 12px", borderRadius: 9, border: "1px solid #d7dcef", fontSize: 13, marginTop: 4 }}>
              {STATUS_OPTS[mod].map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
        )}
      </div>
      <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10, paddingBottom: "calc(var(--f-nav-total) + 78px)" }}>
        {thread.length === 0 && <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 13, padding: 20 }}>No messages yet. You can reply below.</div>}
        {thread.map((m, i) => {
          const mine = m.by === CU().name;
          return (
            <div key={i} style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "78%" }}>
              <div style={{ background: mine ? "var(--navy)" : "#fff", color: mine ? "#fff" : "var(--ink)", borderRadius: 12, padding: "9px 12px", fontSize: 13, boxShadow: "var(--shadow)" }}>
                {m.text}
                {m.doc && (String(m.doc).match(/\.pdf$/i)
                  ? <span onClick={() => openAppPhoto(m.doc)} style={{ display: "block", marginTop: 5, color: mine ? "#cfe0ff" : "var(--accent)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>📄 View PDF</span>
                  : <img src={m.doc} alt="" onClick={() => openAppPhoto(m.doc)} style={{ maxWidth: 160, borderRadius: 8, display: "block", marginTop: 5, cursor: "pointer" }} />)}
              </div>
              <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2, textAlign: mine ? "right" : "left" }}>{m.by} · {m.at}</div>
            </div>
          );
        })}
      </div>
      <div style={{ position: "fixed", bottom: "var(--f-nav-total)", left: 0, right: 0, maxWidth: 480, margin: "0 auto", padding: "8px 12px 10px", background: "#fff", borderTop: "1px solid var(--line)", zIndex: 45 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <label style={{ display: "grid", placeItems: "center", cursor: "pointer", width: 38 }}>📎<input type="file" style={{ display: "none" }} onChange={(e) => setFile(e.target.files[0])} /></label>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={file ? file.name : "Type a reply…"} style={{ flex: 1, border: "1px solid var(--line)", borderRadius: 20, padding: "10px 14px", fontSize: 13, outline: "none" }} />
        <button className="f-submit" style={{ padding: "8px 16px", borderRadius: 20 }} disabled={busy} onClick={send}>Send</button>
        </div>
      </div>
    </>
  );
}

function MonthlyFollowupModal({ onClose, onSave }) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [remark, setRemark] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [upBusy, setUpBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const doUpload = async (file) => {
    if (!file) return;
    setUpBusy(true);
    try { const r = await api.uploadPhoto(file, "projectProjection"); setPhotoUrl(r.url); }
    catch (e) { alert("Upload failed: " + e.message); }
    setUpBusy(false);
  };
  return (
    <div className="f-sheet-mask" onClick={onClose}>
      <div className="f-sheet sheet-3d" onClick={(e) => e.stopPropagation()}>
        <div style={{ fontFamily: "Bricolage Grotesque", fontWeight: 800, fontSize: 17, marginBottom: 12 }}>Monthly Follow-up</div>
        <label style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)" }}>Date</label>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: "100%", padding: "10px", borderRadius: 10, border: "1.5px solid #d7dcef", marginBottom: 10 }} />
        <label style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)" }}>Remark (min 50 chars)</label>
        <textarea rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="What happened this month…" style={{ width: "100%", padding: "10px", borderRadius: 10, border: "1.5px solid #d7dcef", marginBottom: 4 }} />
        <div style={{ fontSize: 11, color: remark.length >= 50 ? "#1f9d55" : "var(--muted)", marginBottom: 10 }}>{remark.length}/50</div>
        <label style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)" }}>Attachment (photo)</label>
        <input type="file" accept="image/*" capture="environment" onChange={(e) => doUpload(e.target.files[0])} style={{ marginBottom: 6, width: "100%" }} />
        {upBusy && <div style={{ fontSize: 12, color: "var(--muted)" }}>Uploading…</div>}
        {photoUrl && <img src={photoUrl} alt="" style={{ width: "100%", borderRadius: 10, marginBottom: 8 }} />}
        <button className="f-submit" style={{ width: "100%", marginTop: 8 }} disabled={remark.length < 50 || busy || upBusy}
          onClick={async () => { setBusy(true); await onSave({ date, remark, photoUrl }); setBusy(false); }}>
          {busy ? "Saving…" : "Save Follow-up"}
        </button>
      </div>
    </div>
  );
}

function SpecThreadRoute() {
  const { specId } = useParams();
  return <FieldSpecThread id={specId} />;
}

/* ============================================================================
   ATTENDANCE START WIZARD
   Local  -> location (strict India dropdown) -> selfie (+auto GPS address) -> start
   Tour   -> ExStation/Outstation -> Public (selfie only) / Personal (odometer
             reading photo + selfie) -> location -> start
   WFH    -> selfie (+address) -> start
============================================================================ */

/* location input — free typing, auto Title Case (jaipor -> Jaipor) */
/* Plan editor — login tarvat areas add/remove + Local<->Tour switch. Admin lo reflect avutundi. */
function PlanEditor({ session, sessionId }) {
  /* type can be: Local | ExStation | Outstation (Tour = ExStation/Outstation) */
  const initType = session?.visit_type || "Local";
  const [type, setType] = useState(initType);
  const [areas, setAreas] = useState(() => {
    const vn = session?.visit_name;
    return vn && typeof vn === "string" ? vn.split(",").map((x) => x.trim()).filter(Boolean) : [];
  });
  /* A tour is made either by public transport or on your own vehicle, and the
     two are not the same thing to anyone reading the day later: the personal
     one is the day whose KM get claimed. The start screen asked for it; this
     editor did not, so changing Local to Tour here left that answer blank. */
  const [transport, setTransport] = useState(session?.transport || "Public");
  /* Personal transport means the day's KM get claimed, so the odometer has to
     be photographed — the start screen asks for it and this editor did not, so
     a Local day switched to a personal tour here had no reading against it. */
  const [reading, setReading] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState(false);   // read-only until user taps Edit

  /* prefill from login plan when session data arrives (only if not edited yet) */
  useEffect(() => {
    if (dirty) return;
    if (session?.visit_type) setType(session.visit_type);
    if (session?.transport) setTransport(session.transport);
    const vn = session?.visit_name;
    if (vn && typeof vn === "string") setAreas(vn.split(",").map((x) => x.trim()).filter(Boolean));
    // eslint-disable-next-line
  }, [session?.visit_type, session?.visit_name, session?.transport]);

  const isTour = type === "ExStation" || type === "Outstation";

  /* the reading already on the day, if the start screen took one */
  const haveReading = !!(session && session.start_reading);
  const needReading = isTour && transport === "Personal" && !haveReading && !reading;

  const save = async () => {
    if (!sessionId) { alert("Attendance not started yet."); return; }
    if (needReading) { alert("Personal transport needs the odometer reading photo."); return; }
    setSaving(true); setSaved(false);
    try {
      let readingUrl = "";
      if (reading) readingUrl = (await api.uploadPhoto(reading.file, "attendance")).url;
      await api.attUpdateVisit(sessionId, type, areas.join(", "), isTour ? transport : "", readingUrl);
      setSaved(true); setDirty(false); setEditing(false); setReading(null); setTimeout(() => setSaved(false), 2000);
    } catch (e) { alert("Could not update: " + e.message); }
    setSaving(false);
  };
  const addArea = (v) => { if (v && v.name && !areas.includes(v.name)) { setAreas([...areas, v.name]); setDirty(true); } };
  const removeArea = (i) => { setAreas(areas.filter((_, j) => j !== i)); setDirty(true); };
  const pickType = (t) => { setType(t); setDirty(true); };

  return (
    <div style={{ background: "#fff", borderRadius: 14, padding: "14px 15px", marginTop: 10, boxShadow: "var(--shadow)", border: "1.5px solid #eef1ff" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <span style={{ fontWeight: 800, fontSize: 13.5, color: "var(--navy)" }}>📋 Plan / Areas</span>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {saved && <span style={{ fontSize: 11, color: "#1f9d55", fontWeight: 700 }}>✓ Saved</span>}
          {!editing && (
            <button onClick={() => setEditing(true)} style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "#eef1ff", border: "none", color: "var(--navy)", fontWeight: 700, fontSize: 12, padding: "6px 11px", borderRadius: 8, cursor: "pointer" }}>
              <Pencil size={13} /> Edit
            </button>
          )}
        </div>
      </div>

      {!editing ? (
        /* read-only summary */
        <div>
          <div style={{ fontSize: 12.5, marginBottom: 8 }}><b style={{ color: "var(--muted)" }}>Type:</b> {isTour ? (type === "Outstation" ? "Outstation (Tour)" : "ExStation (Tour)") : "Local"}</div>
          {isTour && <div style={{ fontSize: 12.5, marginBottom: 8 }}><b style={{ color: "var(--muted)" }}>Transport:</b> {transport} Transport</div>}
          <div style={{ fontSize: 12.5 }}><b style={{ color: "var(--muted)" }}>Areas:</b></div>
          {areas.length ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
              {areas.map((a, i) => <span key={i} style={{ background: "#eef1ff", color: "var(--navy)", borderRadius: 20, padding: "5px 10px", fontSize: 12.5, fontWeight: 700 }}>📍 {a}</span>)}
            </div>
          ) : <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>No areas set. Tap Edit to add.</div>}
        </div>
      ) : (
      <>
      {/* Local / Tour switch */}
      <label style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", display: "block", marginBottom: 6 }}>Type</label>
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        {["Local", "Tour"].map((t) => {
          const active = t === "Local" ? type === "Local" : isTour;
          return (
            <button key={t} onClick={() => pickType(t === "Local" ? "Local" : "ExStation")}
              style={{ flex: 1, padding: "9px", borderRadius: 10, border: active ? "2px solid var(--navy)" : "1.5px solid #d7dcef", background: active ? "#eef1ff" : "#fff", fontWeight: 700, fontSize: 12.5, color: active ? "var(--navy)" : "var(--muted)" }}>
              {t}
            </button>
          );
        })}
      </div>

      {/* Tour sub-type: ExStation / Outstation */}
      {isTour && (
        <>
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            {["ExStation", "Outstation"].map((t) => (
              <button key={t} onClick={() => pickType(t)}
                style={{ flex: 1, padding: "8px", borderRadius: 10, border: type === t ? "2px solid #8b5cf6" : "1.5px solid #d7dcef", background: type === t ? "#f1ebff" : "#fff", fontWeight: 700, fontSize: 12, color: type === t ? "#7c3aed" : "var(--muted)" }}>
                {t}
              </button>
            ))}
          </div>
          <label style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", display: "block", marginBottom: 6 }}>Transport</label>
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            {["Public", "Personal"].map((t) => (
              <button key={t} onClick={() => { setTransport(t); setDirty(true); }}
                style={{ flex: 1, padding: "8px", borderRadius: 10, border: transport === t ? "2px solid var(--navy)" : "1.5px solid #d7dcef", background: transport === t ? "#eef1ff" : "#fff", fontWeight: 700, fontSize: 12, color: transport === t ? "var(--navy)" : "var(--muted)" }}>
                {t} Transport
              </button>
            ))}
          </div>
          {transport === "Personal" && (haveReading ? (
            <div style={{ display: "flex", alignItems: "center", gap: 9, background: "#f3fbf6", border: "1px solid #bfe6cf", borderRadius: 11, padding: "8px 10px", marginBottom: 12 }}>
              <img src={session.start_reading} alt="Reading" style={{ width: 44, height: 44, objectFit: "cover", borderRadius: 8 }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: "#1f7a44" }}>Reading photo already taken</span>
            </div>
          ) : (
            <PhotoCapture label="Reading Photo (Bike/Car)" photo={reading}
              onPhoto={(p) => { setReading(p); setDirty(true); }} capture="environment" />
          ))}
        </>
      )}

      {/* area chips */}
      <label style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", display: "block", marginBottom: 6 }}>Areas</label>
      {areas.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
          {areas.map((a, i) => (
            <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "#eef1ff", color: "var(--navy)", borderRadius: 20, padding: "5px 10px", fontSize: 12.5, fontWeight: 700 }}>
              📍 {a}
              <span onClick={() => removeArea(i)} style={{ cursor: "pointer", color: "#d64545", fontWeight: 800 }}>✕</span>
            </span>
          ))}
        </div>
      )}
      <LocationPicker value="" onPick={addArea} addMode />

      <button onClick={save} disabled={saving || !dirty || needReading}
        style={{ width: "100%", marginTop: 12, padding: "12px", borderRadius: 11, border: "none", background: (dirty && !needReading) ? "var(--navy)" : "#c5cbd8", color: "#fff", fontWeight: 800, fontSize: 14, cursor: (dirty && !needReading) ? "pointer" : "default" }}>
        {saving ? "Saving…" : needReading ? "Take the reading photo" : dirty ? "Save Plan" : "Saved"}
      </button>
      <button onClick={() => setEditing(false)} style={{ width: "100%", marginTop: 8, padding: "10px", borderRadius: 11, border: "1.5px solid #d7dcef", background: "#fff", color: "var(--muted)", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
        Cancel
      </button>
      </>
      )}
    </div>
  );
}

function LocationPicker({ value, onPick, addMode }) {
  const userState = CU().state || "";
  const [q, setQ] = useState(value || "");
  const [areas, setAreas] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const toTitle = (t) => t.replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());

  /* user state areas load (once) */
  useEffect(() => {
    if (!userState) return;
    setLoading(true);
    /* every state this person covers, not only the one on their profile */
    areasForMyStates().then(setAreas).catch(() => setAreas([])).finally(() => setLoading(false));
  }, [userState]);

  const filtered = q.trim()
    ? areas.filter((a) => String(a || "").toLowerCase().includes(q.trim().toLowerCase())).slice(0, 30)
    : areas.slice(0, 30);
  const exactMatch = areas.some((a) => String(a || "").toLowerCase() === q.trim().toLowerCase());

  const pick = (name) => {
    onPick({ name });
    if (addMode) { setQ(""); setOpen(false); } else { setQ(name); setOpen(false); }
  };
  const addNew = async () => {
    const name = toTitle(q.trim());
    if (!name || !userState) return;
    try { await api.areaAdd(userState, name); setAreas((a) => [...a, name]); } catch {}
    pick(name);
  };

  return (
    <div style={{ marginBottom: 14, position: "relative" }}>
      {userState && (
        <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 5 }}>
          State: <b style={{ color: "var(--navy)" }}>{userState}</b> · {loading ? "loading areas…" : `${areas.length} areas`}
        </div>
      )}
      <input
        value={q}
        onFocus={() => setOpen(true)}
        onChange={(e) => { const v = e.target.value; setQ(v); setOpen(true); if (!addMode) onPick(v.trim() ? { name: toTitle(v.trim()) } : null); }}
        placeholder={userState ? `Search area in ${userState}…` : "Enter area / city name"}
        style={{ width: "100%", padding: "12px", borderRadius: 11, border: value ? "2px solid #1f9d55" : "1.5px solid #d7dcef", fontSize: 15 }}
      />
      {open && userState && (
        <div style={{ position: "absolute", top: "100%", left: 0, right: 0, background: "#fff", border: "1px solid #d7dcef", borderRadius: 11, marginTop: 4, maxHeight: 220, overflowY: "auto", zIndex: 20, boxShadow: "0 8px 24px rgba(40,50,100,.18)" }}>
          {filtered.map((a) => (
            <div key={a} onClick={() => pick(a)}
              style={{ padding: "10px 13px", fontSize: 14, cursor: "pointer", borderBottom: "1px solid #f0f2f9" }}
              onMouseDown={(e) => e.preventDefault()}>
              📍 {a}
            </div>
          ))}
          {/* Areas come from the Areas master only — field staff must not create
              new ones, otherwise the same place ends up spelled five ways. */}
          {q.trim() && filtered.length === 0 && (
            <div style={{ padding: "10px 13px", fontSize: 12.5, color: "var(--muted)" }}>
              No matching area. Please ask admin to add it in Areas master.
            </div>
          )}
          {filtered.length === 0 && !q.trim() && <div style={{ padding: 12, fontSize: 12.5, color: "var(--muted)" }}>Type to search…</div>}
        </div>
      )}
    </div>
  );
}

/* camera capture box: photo + auto GPS address underneath */
function PhotoCapture({ label, photo, onPhoto, address, capture = "user" }) {
  const [busy, setBusy] = useState(false);
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ fontWeight: 700, fontSize: 13, display: "block", marginBottom: 6 }}>{label} <b style={{ color: "#d64545" }}>*</b></label>
      <label style={{
        display: "flex", alignItems: "center", justifyContent: "center", gap: 8, flexDirection: "column",
        border: photo ? "2px solid #1f9d55" : "1.5px dashed #b9c1d9", borderRadius: 13,
        minHeight: photo ? 10 : 92, padding: 10, cursor: "pointer", background: photo ? "#f3fbf6" : "#fafbff",
      }}>
        {busy ? <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Compressing…</span>
        : photo ? (
          <>
            <img src={photo.preview} alt="" style={{ width: "100%", maxHeight: 170, objectFit: "cover", borderRadius: 9 }} />
            <span style={{ fontSize: 11.5, color: "#1f9d55", fontWeight: 700 }}>✓ Photo ready — tap to retake</span>
          </>
        ) : (
          <>
            <Camera size={26} color="var(--accent)" />
            <span style={{ fontSize: 12.5, color: "var(--muted)", fontWeight: 600 }}>Tap to take photo</span>
          </>
        )}
        <input type="file" accept="image/*" capture={capture} style={{ display: "none" }}
          onChange={async (e) => {
            const f = e.target.files && e.target.files[0];
            if (!f) return;
            setBusy(true);
            const { compressImage } = await import("../lib/api.js");
            const small = await compressImage(f).catch(() => f);
            onPhoto({ file: small, preview: URL.createObjectURL(small) });
            setBusy(false);
            e.target.value = "";
          }} />
      </label>
      {photo && address && (
        <div style={{ display: "flex", gap: 6, alignItems: "flex-start", marginTop: 6, background: "#eef4ff", borderRadius: 9, padding: "7px 10px" }}>
          <MapPin size={13} color="var(--accent)" style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ fontSize: 11.5, color: "#33406b", lineHeight: 1.45 }}>{address}</span>
        </div>
      )}
    </div>
  );
}

function AttendanceWizard({ mode = "start", visitInfo = null, beatPlan = null, onClose, onDone }) {
  /* mode: "start" -> full flow; "stop" -> logout photos (rules per visit type)
     beatPlan (optional) -> today's saved plan, used to prefill type + areas so the
     person only has to take the photo. */
  const planType = beatPlan ? (beatPlan.type === "Local" ? "Local" : "Tour") : null;
  const [type, setType] = useState(planType || visitInfo?.visit_type || "Local");
  const [subType, setSubType] = useState(
    beatPlan && beatPlan.type === "Ex-station" ? "ExStation"
    : beatPlan && beatPlan.type === "Out-station" ? "Outstation"
    : ["ExStation", "Outstation"].includes(visitInfo?.visit_type) ? visitInfo.visit_type : "ExStation");
  const [transport, setTransport] = useState(visitInfo?.transport || "Public");
  const [loc, setLoc] = useState(null);
  const [locs, setLocs] = useState(
    beatPlan && Array.isArray(beatPlan.areas) ? beatPlan.areas.map((a) => ({ name: a })) : []);   // multiple areas
  const [selfie, setSelfie] = useState(null);
  const [reading, setReading] = useState(null);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  /* current GPS -> readable address (photo kinda automatic ga) */
  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const a = await placeName(pos.coords.latitude, pos.coords.longitude).catch(() => "");
        setAddress(a || `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`);
      },
      () => setAddress(""),
      { enableHighAccuracy: true, timeout: 12000 }
    );
  }, []);

  const isStop = mode === "stop";
  /* "Tour" is the one word the photo rules are written against, while a day's
     own type is recorded more precisely as ExStation or Outstation. The stop
     flow already collapsed the two; the start flow did not, so a start whose
     type came through as "ExStation" was never seen as a tour — and choosing
     Personal transport showed no reading photo at all, which is exactly the
     case where the odometer is needed. Both sides are collapsed now. */
  const asTour = (t) => (["ExStation", "Outstation", "Tour"].includes(String(t)) ? "Tour" : (t || "Local"));
  const effType = isStop ? asTour(visitInfo?.visit_type) : asTour(type);
  const effTransport = isStop ? (visitInfo?.transport || "Public") : transport;

  /* which photos does THIS flow need? (meeru cheppina rules exact ga)
     Local: selfie | WFH: selfie
     Tour+Public: selfie only | Tour+Personal: odometer reading + selfie   */
  const needReading = effType === "Tour" && effTransport === "Personal";
  const needSelfie = false;                 // selfie removed — not asked any more
  const needLocation = !isStop && effType !== "WFH";

  const ready = (!needLocation || locs.length > 0) && (!needSelfie || selfie) && (!needReading || reading);

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true); setErr("");
    try {
      const up = async (p) => (await api.uploadPhoto(p.file, "attendance")).url;
      const selfieUrl = selfie ? await up(selfie) : "";
      const readingUrl = reading ? await up(reading) : "";
      onDone({
        type: isStop ? undefined : (type === "Tour" ? subType : type),
        name: isStop ? undefined : (effType === "WFH" ? "Work From Home" : (locs.length ? locs.map((l) => l.name).join(", ") : (loc ? loc.name : ""))),
        transport: isStop ? undefined : (type === "Tour" ? transport : ""),
        selfie: selfieUrl, reading: readingUrl, address,
      });
    } catch (e) { setErr(e.message || "Upload failed — try again"); setBusy(false); }
  };

  return (
    <div className="f-sheet-mask" style={{ zIndex: 70 }} onClick={busy ? undefined : onClose}>
      <div className="f-sheet" style={{ maxHeight: "88vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ fontFamily: "Bricolage Grotesque", fontWeight: 800, fontSize: 17, marginBottom: 14 }}>
          {isStop ? "Stop Attendance" : "Start Attendance"}
        </div>

        {!isStop && (
          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
            {["Local", "Tour"].map((t) => (
              <button key={t} onClick={() => setType(t)}
                style={{ flex: 1, padding: "11px 4px", borderRadius: 12, border: type === t ? "2px solid var(--navy)" : "1.5px solid #d7dcef", background: type === t ? "#eef1ff" : "#fff", fontWeight: 800, fontSize: 13, color: type === t ? "var(--navy)" : "var(--muted)" }}>
                {t === "WFH" ? "Work From Home" : t}
              </button>
            ))}
          </div>
        )}

        {!isStop && type === "Tour" && (
          <>
            <label style={{ fontWeight: 700, fontSize: 13, display: "block", marginBottom: 6 }}>Tour Type <b style={{ color: "#d64545" }}>*</b></label>
            <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
              {["ExStation", "Outstation"].map((t) => (
                <button key={t} onClick={() => setSubType(t)}
                  style={{ flex: 1, padding: "10px", borderRadius: 11, border: subType === t ? "2px solid var(--navy)" : "1.5px solid #d7dcef", background: subType === t ? "#eef1ff" : "#fff", fontWeight: 700, fontSize: 12.5, color: subType === t ? "var(--navy)" : "var(--muted)" }}>
                  {t}
                </button>
              ))}
            </div>
            <label style={{ fontWeight: 700, fontSize: 13, display: "block", marginBottom: 6 }}>Transport <b style={{ color: "#d64545" }}>*</b></label>
            <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
              {["Public", "Personal"].map((t) => (
                <button key={t} onClick={() => setTransport(t)}
                  style={{ flex: 1, padding: "10px", borderRadius: 11, border: transport === t ? "2px solid var(--navy)" : "1.5px solid #d7dcef", background: transport === t ? "#eef1ff" : "#fff", fontWeight: 700, fontSize: 12.5, color: transport === t ? "var(--navy)" : "var(--muted)" }}>
                  {t} Transport
                </button>
              ))}
            </div>
          </>
        )}

        {needLocation && (
          <>
            <label style={{ fontWeight: 700, fontSize: 13, display: "block", marginBottom: 6 }}>
              {type === "Local" ? "Local Areas / Cities" : "Tour Places"} <b style={{ color: "#d64545" }}>*</b>
              <span style={{ fontWeight: 500, color: "var(--muted)", fontSize: 11.5 }}> (add multiple)</span>
            </label>
            {/* selected area chips */}
            {locs.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                {locs.map((l, i) => (
                  <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "#eef1ff", color: "var(--navy)", borderRadius: 20, padding: "5px 10px", fontSize: 12.5, fontWeight: 700 }}>
                    📍 {l.name}
                    <span onClick={() => setLocs(locs.filter((_, j) => j !== i))} style={{ cursor: "pointer", color: "#d64545", fontWeight: 800 }}>✕</span>
                  </span>
                ))}
              </div>
            )}
            <LocationPicker value="" onPick={(v) => { if (v && v.name && !locs.some((l) => l.name === v.name)) { setLocs([...locs, v]); setLoc(v); } }} addMode />
          </>
        )}

        {needReading && (
          <PhotoCapture label={isStop ? "Closing Reading Photo (Bike/Car)" : "Reading Photo (Bike/Car)"}
            photo={reading} onPhoto={setReading} address={address} capture="environment" />
        )}

        {err && <div style={{ background: "#fdecec", color: "#c03636", borderRadius: 9, padding: "8px 11px", fontSize: 12.5, marginBottom: 10 }}>{err}</div>}

        <button className="f-submit" style={{ width: "100%", opacity: ready && !busy ? 1 : 0.5 }} disabled={!ready || busy} onClick={submit}>
          {busy ? "Uploading…" : isStop ? "Stop Attendance" : "Start Attendance"}
        </button>
      </div>
    </div>
  );
}


/* ------------------------------------------------ APP SHELL ------------------------------------------------ */
/* In-app photo/PDF viewer — zoom, pan, right-side info. Verey link kaadu, CRM lo open. */
function AppPhotoViewer() {
  const [url, setUrl] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [info, setInfo] = useState(false);
  const [imgErr, setImgErr] = useState(false);
  useEffect(() => {
    const h = (e) => { setUrl(e.detail); setZoom(1); setInfo(false); setImgErr(false); };
    window.addEventListener("app-photo", h);
    return () => window.removeEventListener("app-photo", h);
  }, []);
  if (!url) return null;
  /* make sure a stored relative path becomes a full URL, otherwise the phone
     shows a blank screen because the image can't be found */
  const fullUrl = /^(https?:|data:|blob:)/i.test(String(url))
    ? String(url)
    : `${API_BASE.replace(/\/$/, "")}/${String(url).replace(/^\//, "")}`;
  /* A PDF attached from the phone is carried inside the record as a data URL,
     which does not end in ".pdf" — looking only at the ending treated it as a
     picture, the picture failed to load, and the only way out offered was a
     link that left the app. */
  const isPdf = isPdfUrl(fullUrl);
  const openOutside = async () => {
    /* A data URL is far too long to hand to another app, so it is turned into
       a temporary local address first. */
    let target = fullUrl;
    try {
      if (/^data:/i.test(target)) {
        const res = await fetch(target);
        target = URL.createObjectURL(await res.blob());
      }
    } catch {}
    try {
      const Cap = window.Capacitor;
      const P = (Cap && Cap.Plugins) || {};
      if (P.Browser && P.Browser.open) { await P.Browser.open({ url: target }); return; }
      window.open(target, "_blank");
    } catch { window.open(target, "_blank"); }
  };
  return (
    /* Above every popup, not behind them.

       The viewer sat at 4000 while the record popups sit at 9999, so tapping an
       attachment from inside a popup opened the picture *underneath* it — the
       popup had to be closed before the picture could be seen. The viewer is
       opened from those popups, so it has to sit above them. */
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.92)", zIndex: 100001, display: "flex", flexDirection: "column" }}>
      {/* The row of controls, clear of the phone's own status bar.

          It sat right at the top edge, where the clock and the notch are, so
          the close, zoom and info buttons were partly under them and awkward to
          hit. The safe-area inset pushes it below whatever the phone puts
          there, with a little room of its own on top. */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
        padding: "12px 14px", paddingTop: "calc(env(safe-area-inset-top, 0px) + 22px)" }}>
        <button onClick={() => setUrl(null)} style={{ background: "rgba(255,255,255,.15)", border: "none", color: "#fff", width: 38, height: 38, borderRadius: "50%", fontSize: 20, cursor: "pointer" }}>×</button>
        {!isPdf && (
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button onClick={() => setZoom((z) => Math.max(1, z - 0.5))} style={{ background: "rgba(255,255,255,.15)", border: "none", color: "#fff", width: 38, height: 38, borderRadius: "50%", fontSize: 20, cursor: "pointer" }}>−</button>
            <span style={{ color: "#fff", fontSize: 12, minWidth: 40, textAlign: "center" }}>{Math.round(zoom * 100)}%</span>
            <button onClick={() => setZoom((z) => Math.min(5, z + 0.5))} style={{ background: "rgba(255,255,255,.15)", border: "none", color: "#fff", width: 38, height: 38, borderRadius: "50%", fontSize: 20, cursor: "pointer" }}>+</button>
          </div>
        )}
        <button onClick={() => setInfo((v) => !v)} title="Info" style={{ background: info ? "#4285F4" : "rgba(255,255,255,.15)", border: "none", color: "#fff", width: 38, height: 38, borderRadius: "50%", fontSize: 18, fontWeight: 800, cursor: "pointer" }}>ⓘ</button>
      </div>
      {/* content */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
        <div style={{ flex: 1, overflow: "auto", display: "grid", placeItems: "center", padding: 12 }}>
          {isPdf ? (
            /* Android's WebView cannot render a PDF in an iframe (blank screen),
               so open it in the system viewer instead. */
            <div style={{ textAlign: "center", color: "#fff" }}>
              <div style={{ fontSize: 48, marginBottom: 10 }}>📄</div>
              <div style={{ fontSize: 14, marginBottom: 16 }}>PDF attachment</div>
              <button onClick={openOutside} style={{ background: "#4285F4", color: "#fff", border: "none", padding: "11px 22px", borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: "pointer" }}>Open PDF</button>
            </div>
          ) : imgErr ? (
            <div style={{ textAlign: "center", color: "#fff" }}>
              <div style={{ fontSize: 44, marginBottom: 10 }}>🖼️</div>
              <div style={{ fontSize: 13.5, marginBottom: 14, opacity: .85 }}>Could not load the image here.</div>
              <button onClick={openOutside} style={{ background: "#4285F4", color: "#fff", border: "none", padding: "11px 22px", borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: "pointer" }}>Open in browser</button>
            </div>
          ) : (
            <img src={fullUrl} alt="attachment" onError={() => setImgErr(true)}
              style={{ maxWidth: "100%", transform: `scale(${zoom})`, transformOrigin: "center", transition: "transform .15s", borderRadius: 8 }} />
          )}
        </div>
        {/* right-side info panel */}
        {info && (
          <div style={{ width: 240, background: "rgba(255,255,255,.08)", color: "#fff", padding: 16, fontSize: 12.5, overflowY: "auto" }}>
            <div style={{ fontWeight: 800, marginBottom: 10, fontSize: 14 }}>Attachment Info</div>
            <div style={{ color: "#bbb", marginBottom: 6 }}>Type</div>
            <div style={{ marginBottom: 12 }}>{isPdf ? "PDF Document" : "Image"}</div>
            <div style={{ color: "#bbb", marginBottom: 6 }}>File</div>
            <div style={{ marginBottom: 12, wordBreak: "break-all" }}>{String(url).split("/").pop()}</div>
            <button onClick={openOutside} style={{ background: "#4285F4", color: "#fff", padding: "8px 14px", borderRadius: 8, border: "none", fontWeight: 700, cursor: "pointer" }}>⬇ Open / Save</button>
          </div>
        )}
      </div>
    </div>
  );
}


/* Nothing used for fifteen minutes: reload everything and go back to Home.
   A screen left open never fires visibilitychange, so idle time is measured
   from the last touch and checked on a timer as well as when the app returns
   to the front. */
function useIdleReset(nav) {
  const lastSeen = useRef(Date.now());
  const loc = useLocation();

  /* #screenshot — screenshots BLOCKED only on these sensitive screens; every
     other screen is allowed. The native ScreenGuard plugin sets Android
     FLAG_SECURE; when blocked and someone tries a screenshot, Android itself
     shows the "couldn't capture screenshot / not allowed" notice (same as
     banking apps). No-op on web or if the native plugin isn't present. */
  useEffect(() => {
    const block = [
      "/app/customers", "/app/customer/edit", "/app/team-customers",  // Customers + Team Customers
      "/app/m/projectProjection", "/app/project/new",                 // Project Projection + Site Project
      "/app/m/salesToSpec",                                           // Sales to Spec
      "/app/m/specToSales",                                           // Spec to Sales
      "/app/biltrax",                                                 // Biltrax
      "/app/specs-hub",                                               // Specs Hub
      "/app/target",                                                  // Target
      "/app/resources",                                               // Resources & Links
      "/app/nearby-projects",                                         // Near By Projects
      "/app/nearby",                                                  // Near By Customers
      "/app/m/quotation",                                             // Quotation
      "/app/followup",                                                // Follow-up
      "/app/m/enquiry",                                               // Enquiry
      "/app/m/exportProjects",                                        // Export Projects
      "/app/team",                                                    // Team Performance
      "/app/team-tracking",                                           // Team (Customers) Tracking
    ];
    const path = (loc.pathname || "/app").replace(/\/+$/, "") || "/app";
    const secure = block.some((p) => path === p || path.startsWith(p + "/"));
    try {
      const sg = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenGuard;
      if (sg && sg.setSecure) sg.setSecure({ secure });
    } catch {}
  }, [loc.pathname]);

  useEffect(() => {
    const IDLE = 15 * 60 * 1000;

    const refresh = () => {
      try { clearApiCache(); } catch {}
      try { window.__ebLoadLists && window.__ebLoadLists(); } catch {}
      try { window.dispatchEvent(new Event("eb-app-resumed")); } catch {}
    };
    const reset = () => {
      lastSeen.current = Date.now();
      refresh();
      nav("/app", { replace: true });
    };
    const onInteract = () => {
      if (Date.now() - lastSeen.current > IDLE) reset();
      else lastSeen.current = Date.now();
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") { lastSeen.current = Date.now(); return; }
      if (Date.now() - lastSeen.current > IDLE) reset();
      else { lastSeen.current = Date.now(); refresh(); }
    };

    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pointerdown", onInteract, true);
    window.addEventListener("keydown", onInteract, true);
    const t = setInterval(() => { if (Date.now() - lastSeen.current > IDLE) reset(); }, 30000);

    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pointerdown", onInteract, true);
      window.removeEventListener("keydown", onInteract, true);
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* opening a screen also pulls fresh data, at most once a minute */
  const lastLoad = useRef(0);
  useEffect(() => {
    const now = Date.now();
    if (now - lastLoad.current > 60 * 1000) {
      lastLoad.current = now;
      try { clearApiCache(); } catch {}
      try { window.__ebLoadLists && window.__ebLoadLists(); } catch {}
      try { window.dispatchEvent(new Event("eb-app-resumed")); } catch {}
    }
  }, [loc.pathname]);
}

export default function FieldApp() {
  const nav = useNavigate();
  const refreshTick = useRefreshTick();   // Refresh rebuilds whatever screen is open
  useIdleReset(nav);                  // 15 minutes idle -> Home, with fresh data
  useNotifTapHandler();               // phone notification tap -> open screen + mark read
  const [authed, setAuthed] = useState(auth.isLoggedIn);
  const [forceUpd, setForceUpd] = useState(null);   // #8 — force-update screen when build is too old
  const [menu, setMenu] = useState(false);
  const [visitPopup, setVisitPopup] = useState(false);
  const [beatCheck, setBeatCheck] = useState(false);
  const [overlayWarn, setOverlayWarn] = useState(false);
  const beatPlanRef = useRef(null);
  const [stopPopup, setStopPopup] = useState(false);
  const visitInfoRef = useRef({ type: "Local", name: "" });
  const todaySessionRef = useRef(null);       // {visit_type, transport} — stop-flow photo rules ki
  const stopExtraRef = useRef(null);          // logout photos/address -> attStop body
  const [attendanceOn, setAttendanceOn] = useState(false);
  const todayKey = () => new Date().toLocaleDateString("en-CA");   // YYYY-MM-DD local (IST)
  useEffect(() => { localStorage.removeItem("eb_att_done"); }, []);   // clear stale lock from old versions
  const [doneToday, setDoneToday] = useState(false);
  /* #boot — true once the server has answered today's attendance status, so Home
     can wait on the logo loader instead of flashing ABSENT → SUNDAY etc. */
  const [attChecked, setAttChecked] = useState(false);
  /* #boot — app shows ONLY the logo splash (no top bar, nav, Chitra or flashes)
     until Home signals it's ready; once booted this session it never shows again
     (back-navigation is instant). Safety timer lifts it even if a load hangs. */
  const [booted, setBooted] = useState(homeBootedOnce);
  useEffect(() => {
    if (booted) return;
    const t = setTimeout(() => { homeBootedOnce = true; setBooted(true); }, 5000);
    return () => clearTimeout(t);
  }, [booted]);

  /* On app open: proactively request ALL permissions + disable battery optimization
     (so background GPS never sleeps). Runs on every phone brand. The battery-optimization
     prompt is shown once; after the user allows it, the app won't be dozed. */
  useEffect(() => {
    (async () => {
      try {
        const Cap = window.Capacitor;
        if (!Cap || !Cap.Plugins) return;

        // 1) Notifications (+ tracking channel)
        const LN = Cap.Plugins.LocalNotifications;
        if (LN) {
          try {
            const st = await LN.checkPermissions();
            if (!st || st.display !== "granted") await LN.requestPermissions();
          } catch { try { await LN.requestPermissions(); } catch {} }
          try { if (LN.createChannel) await LN.createChannel({ id: "eurobond_crm", name: "Eurobond CRM", description: "CRM alerts", importance: 5, visibility: 1 }); } catch {}
          /* make sure the 9:00-10:00 attendance reminders are always armed */
          try { scheduleAttendanceReminders(); } catch {}
          try { registerPush(); } catch {}            // FCM push registration
        }

        // 2) Location — "while using" first, then "always" (background)
        const Geo = Cap.Plugins.Geolocation;
        if (Geo && Geo.requestPermissions) { try { await Geo.requestPermissions(); } catch {} }

        // 3) Battery optimization — ask ONCE to disable it (this is what stops Doze/sleep
        //    on Vivo, Redmi, Realme, Oppo, Samsung, Pixel, etc). Shows the system dialog.
        const Batt = Cap.Plugins.BatteryOptimization;
        if (Batt && Cap.isNativePlatform && Cap.isNativePlatform() && !localStorage.getItem("eb_batt_asked")) {
          try {
            const r = await Batt.isBatteryOptimizationEnabled();
            if (r && r.enabled) {
              await Batt.requestIgnoreBatteryOptimization();  // system dialog: "Allow app to run in background"
            }
            localStorage.setItem("eb_batt_asked", "1");
          } catch { localStorage.setItem("eb_batt_asked", "1"); }
        }
      } catch {}
    })();
  }, []);

  const syncAttToday = () => api.attToday().then((d) => {
    const s = d.session;
    if (s && s.status === "RUNNING") {
      sessionRef.current = Number(s.id);
      todaySessionRef.current = s;
      if (s.start_time) {
        const st = new Date(s.start_time.replace(" ", "T")).getTime();
        setTracking((t) => ({ ...t, startedAt: t.startedAt || st, stoppedAt: null }));
      }
      if (!attendanceOn) { resumeRef.current = true; setAttendanceOn(true); }
      setDoneToday(false);
    } else if (s && s.status === "DONE") {
      todaySessionRef.current = s;   // end_time etc. for Details display
      setDoneToday(true);       // aa roju logout ayindi
    } else {
      setDoneToday(false);      // no session today -> fresh login available
    }
  }).catch(() => {}).finally(() => setAttChecked(true));

  /* SERVER is the source of truth for attendance state (localStorage lock removed —
     adi stale ga undi false "completed" chupinchedi).
     - today's session RUNNING -> ON state (only Logout)
     - today's session DONE    -> completed for today (malli login raadu AA ROJU ki)
     - no session today         -> fresh, login option available (kotha roju) */
  useEffect(() => {
    if (!authed) return;
    /* register for FCM push once we are logged in (the token save needs auth) */
    try { registerPush(); } catch {}
    /* Safety: clear a leftover session id so the native service stops itself.
       The SERVER decides — checking localStorage alone was wrong: if the phone
       wiped the app's web storage (low memory / OEM cleaner), the flag vanished
       and tracking was killed even though the day's session was still running. */
    (async () => {
      try {
        const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Preferences;
        if (!P) return;
        const d = await api.attToday();
        const running = d && d.session && String(d.session.status).toUpperCase() === "RUNNING";
        if (running) {
          /* server says the day is still on -> restore the local flag instead */
          try { localStorage.setItem("eb_att_on", "1"); } catch {}
          try { await P.set({ key: "eb_session_id", value: String(d.session.id) }); } catch {}
          return;
        }
        await P.set({ key: "eb_session_id", value: "" });
        await P.remove({ key: "eb_session_id" });
      } catch { /* offline -> leave everything as it is, never kill tracking */ }
    })();
    syncAttToday();
    // eslint-disable-next-line
  }, [authed]);

  /* Ask the server again what today's attendance looks like.

     This used to run only on login, so the answer Home was showing could be
     hours old: left in the background, or opened on a weak connection, Home
     offered attendance to someone who had already marked it. It is a function
     now, and Refresh calls it, so pressing Refresh on Home actually re-checks
     rather than only re-drawing what was already in hand. */
  useAppRefresh(() => (authed ? syncAttToday() : null));

  const [tracking, setTracking] = useState({ points: [], km: 0, startedAt: null, stoppedAt: null, error: "" });
  const [gpsAlarm, setGpsAlarm] = useState(false);
  const [gpsAlarmReason, setGpsAlarmReason] = useState("");
  const lastReportedRef = useRef(null);
  const alarmCtx = useRef(null);
  const alarmTimer = useRef(null);
  const lastPointAt = useRef(0);
  const trackingErrorRef = useRef("");
  const stopRef = useRef(null);
  const sessionRef = useRef(null);
  const batteryRef = useRef(null);
  const restartHandlerRef = useRef(null);
  const lastSavedPt = useRef(null);   // last point actually stored (1 km / idle filter)
  const resumeRef = useRef(false);    // true when re-opening a RUNNING session

  useEffect(() => {
    if (navigator.getBattery) {
      navigator.getBattery().then((b) => {
        const upd = () => { batteryRef.current = Math.round(b.level * 100); };
        upd(); b.addEventListener("levelchange", upd);
      }).catch(() => {});
    }
  }, []);
  const pendingRef = useRef([]);      // points not yet uploaded
  const uploadTimer = useRef(null);

  const [expenses, setExpenses] = useState([]);
  const [leaves, setLeaves] = useState([]);
  const [followups, setFollowups] = useState([]);

  /* load my data on login + refresh whenever app comes to foreground (approvals reflect) */
  const reloadExpenses = () => api.list("expense", true).then((d) => setExpenses((d.records || []).map((r) => ({ _id: r.id, ...r.data })))).catch(() => {});
  useEffect(() => {
    if (!authed) return;
    /* hands back the three loads together, so Refresh can keep spinning until
       they have all answered instead of stopping after a fixed moment */
    const loadLists = () => Promise.allSettled([
      reloadExpenses(),
      api.list("leave", true).then((d) => setLeaves((d.records || []).map((r) => ({ _id: r.id, ...r.data })))).catch(() => {}),
      /* the row's own created_at comes along, so "added today" can be worked out
         even for entries whose form never stored a date of its own */
      api.list("followup", true).then((d) => setFollowups((d.records || []).map((r) => ({ _id: r.id, _at: r.created_at, ...r.data })))).catch(() => {}),
    ]);
    loadLists();
    /* Screens used to show whatever was loaded when the app first opened, so an
       approval or a change made in admin only appeared after leaving the screen
       and coming back. Reload whenever a screen is opened (at most once a
       minute), and start fresh after the app has been idle for 15 minutes. */
    window.__ebLoadLists = loadLists;
    const onVis = () => { if (document.visibilityState === "visible") loadLists(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", loadLists);
    /* Capacitor native: fires when app returns to foreground */
    /* pick up any change an admin made to this profile since sign-in */
    api.me().then((usr) => { if (usr && (usr.name || usr.mobile)) auth.user = { ...auth.user, ...usr }; }).catch(() => { if (!auth.isLoggedIn) setAuthed(false); });
    /* #7 — tell the server which app build this phone is on; #8 — if it is below
       the minimum the admin set, show the forced-update screen. */
    try {
      const App2 = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (App2 && App2.getInfo) App2.getInfo().then((info) => {
        const code = Number(info.build) || 0;
        api.setAppVersion(info.version || "", code).catch(() => {});
        api.appInfo().then((cfg) => {
          const min = Number(cfg && cfg.minVersionCode) || 0;
          if (min && code && code < min) setForceUpd(cfg);
        }).catch(() => {});
      }).catch(() => {});
    } catch {}
    let capListener = null;
    let backListener = null;
    try {
      const Cap = window.Capacitor;
      if (Cap && Cap.Plugins && Cap.Plugins.App) {
        const r1 = Cap.Plugins.App.addListener("appStateChange", (state) => {
          if (state && state.isActive) {
            /* coming back from the background: fetch fresh data, and tell every
               open screen to reload too — otherwise they kept showing whatever
               was on screen before the phone was put down */
            loadLists();
            try { clearApiCache(); } catch {}
            try { window.dispatchEvent(new Event("eb-app-resumed")); } catch {}
            api.me().then((usr) => { if (usr && (usr.name || usr.mobile)) auth.user = { ...auth.user, ...usr }; }).catch(() => { if (!auth.isLoggedIn) setAuthed(false); });
            /* WATCHDOG: attendance should be running but the tracker died (e.g. user swiped
               the notification / OS killed the service) → restart it so GPS resumes. */
            if (localStorage.getItem("eb_att_on") === "1" && !isTrackerActive()) {
              try { window.dispatchEvent(new Event("eb-restart-tracking")); } catch {}
            }
          }
        });
        if (r1 && typeof r1.then === "function") r1.then((h) => { capListener = h; }).catch(() => {}); else capListener = r1;
        /* Hardware BACK button: ALWAYS minimize the app (send to background / home screen)
           instead of navigating back or exiting. This keeps the foreground service +
           GPS tracking alive. The app is never destroyed by Back. */
        const r2 = Cap.Plugins.App.addListener("backButton", () => {
          try { Cap.Plugins.App.minimizeApp(); } catch { try { Cap.Plugins.App.exitApp(); } catch {} }
        });
        if (r2 && typeof r2.then === "function") r2.then((h) => { backListener = h; }).catch(() => {}); else backListener = r2;
      }
    } catch {}

    // poll notifications; fire a phone notification for any NEW one addressed to me
    let seen = new Set(JSON.parse(localStorage.getItem("eb_seen_notif") || "[]"));
    const pollNotif = () => {
      api.myNotifications().then((d) => {
        const me = CU();
        const myRole = (me.role || "").toLowerCase();
        const mine = (d.records || []).map((r) => ({ id: r.id, ...r.data }))
          .filter((n) => {
            /* addressed to me by name/code/mobile → mine */
            if (n.to && (n.to === me.name || n.to === me.code || n.to === me.mobile)) return true;
            /* admin/HOD-role broadcasts should NOT reach a field user */
            if (n.forRole) {
              const fr = String(n.forRole).toLowerCase();
              return fr === myRole || (fr === "admin" && myRole === "admin");
            }
            /* a notification with neither "to" nor "forRole" is a general one → show it */
            return !n.to && !n.forRole;
          });
        const readSet = getReadIds();
        mine.forEach((n) => {
          const nid = String(n.id);
          if (!seen.has(nid) && !readSet.has(nid)) {          // already-read ones never re-fire
            seen.add(nid);
            if (Array.isArray(n.dismissedBy) && n.dismissedBy.includes(CU().name)) return;
            phoneNotify(n.title || "Eurobond CRM", n.message || "", { notifId: nid, link: n.link || "/app/notifications" });
          }
        });
        localStorage.setItem("eb_seen_notif", JSON.stringify([...seen].slice(-200)));
      }).catch(() => {});
    };
    const firstLoad = !localStorage.getItem("eb_seen_notif");
    if (firstLoad) {
      /* Fresh install: mark everything already on the server as "seen" BEFORE
         the first poll. Previously the poll ran while this was still loading,
         so every old notification fired again after a reinstall. */
      api.myNotifications().then((d) => {
        const ids = (d.records || []).map((r) => String(r.id));
        localStorage.setItem("eb_seen_notif", JSON.stringify(ids));
        seen = new Set(ids);
      }).catch(() => {
        localStorage.setItem("eb_seen_notif", "[]");
      }).finally(() => { pollNotif(); });
    } else {
      pollNotif();                                     // fire right away on mount
    }
    const notifTimer = setInterval(pollNotif, 15000);   // 15s — near-instant alerts
    /* also poll the moment the app comes back to the foreground */
    const onWake = () => { if (!document.hidden) pollNotif(); };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);

    return () => { document.removeEventListener("visibilitychange", onVis); document.removeEventListener("visibilitychange", onWake); window.removeEventListener("focus", loadLists); window.removeEventListener("focus", onWake); if (capListener && capListener.remove) capListener.remove(); if (backListener && backListener.remove) backListener.remove(); clearInterval(notifTimer); };
  }, [authed]);

  /* GPS start/stop driven by attendanceOn — saves to Hostinger */
  useEffect(() => {
    let cancelled = false;
    if (attendanceOn) {
      const resuming = resumeRef.current;         // app re-open on a RUNNING session
      if (!resuming) {
        setTracking((t) => ({ ...t, points: [], km: 0, startedAt: Date.now(), stoppedAt: null, error: "" }));
        pendingRef.current = [];
        lastSavedPt.current = null;
      }
      syncGpsCfg();
      if (resuming && sessionRef.current) {
        /* resume: server nunchi ee session points load chesi timeline continue */
        setTrackerSession(sessionRef.current, (loadGpsCfg().intervalSec ?? 30) * 1000, api.attPoints);
        api.attPointsList && api.attPointsList(sessionRef.current)
          .then((d) => { if (!cancelled && d && d.points) setTracking((t) => ({ ...t, points: d.points, km: d.km || t.km })); })
          .catch(() => {});
        resumeRef.current = false;
      } else {
        // fresh start -> get current location, then create server session with it
        const startWith = (coords) => {
          api.attStart({ ...visitInfoRef.current, ...coords })
            .then((d) => { if (!cancelled) { sessionRef.current = d.session_id; localStorage.setItem("eb_att_on", "1"); setTrackerSession(d.session_id, (loadGpsCfg().intervalSec ?? 30) * 1000, api.attPoints); try { cancelAttendanceReminders(); scheduleLogoutReminders(); } catch {} } })
            .catch((e) => setTracking((t) => ({ ...t, error: e.message })));
        };
        if (navigator.geolocation) {
          navigator.geolocation.getCurrentPosition(
            (pos) => startWith({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
            () => startWith({}),
            { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 }
          );
        } else startWith({});
      }

      /* UI-only handler: updates the on-screen map/km. The persistent tracker
         itself saves points to the server (works even when this screen is closed). */
      const handlePoint = (p) => {
          lastPointAt.current = Date.now();
          trackingErrorRef.current = "";
          setGpsAlarm(false);
          if (p.accuracy != null && p.accuracy > 60) return;
          setTracking((t) => {
            const points = [...t.points, p];
            return { ...t, points, km: totalDistanceKm(points) };
          });
      };
      const handleErr = (err) => {
          trackingErrorRef.current = err.message || "Location error";
          setTracking((t) => ({ ...t, error: err.message || "Location error" }));
      };
      if (isTrackerActive()) {
        setTrackerHandler(handlePoint);          // already running (screen re-opened) → just re-point
      } else {
        startTracker(handlePoint, handleErr);    // first start → launch native background watcher
        /* the background-geolocation watcher shows its own "Tracking on" foreground
           notification — no separate LocalNotification needed (avoids a duplicate). */
      }
      /* watchdog: if the OS killed the tracker (notification swiped), restart it on resume */
      restartHandlerRef.current = () => { if (!isTrackerActive()) { startTracker(handlePoint, handleErr); if (sessionRef.current) setTrackerSession(sessionRef.current, (loadGpsCfg().intervalSec ?? 30) * 1000, api.attPoints); } };
      window.addEventListener("eb-restart-tracking", restartHandlerRef.current);
      stopRef.current = null;                     // stopping handled via stopTracker() on OFF

      /* Reliable capture+upload: fire ONCE immediately (so the server always has a
         point right after Start), then every 15 minutes. Foreground backup to the
         native background watcher. */
      const captureAndSave = () => {
        if (!sessionRef.current || !navigator.geolocation) return;
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, time: Date.now(), t: Date.now(), online: navigator.onLine, battery: batteryRef.current };
            /* attach a full address so admin/app show it without re-geocoding */
            placeName(pos.coords.latitude, pos.coords.longitude).then((addr) => { p.address = addr; api.attPoints(sessionRef.current, [p]).catch(() => {}); }).catch(() => { api.attPoints(sessionRef.current, [p]).catch(() => {}); });
            setTracking((t) => { const points = [...t.points, p]; return { ...t, points, km: totalDistanceKm(points) }; });
          },
          (err) => {
            /* don't nag on transient background timeouts — just try again next tick */
            if (err && err.code === 3) return;   // TIMEOUT: keep quiet, retry on next interval
            setTracking((t) => ({ ...t, error: "Location: " + (err.message || "unavailable") }));
          },
          { enableHighAccuracy: true, timeout: 30000, maximumAge: 60000 }
        );
      };
      /* Capture right after Start, then every 5 min as a FOREGROUND BACKUP.
         The server enforces 15-min spacing, so extra foreground captures are simply
         ignored server-side — but this guarantees points keep flowing whenever the
         app is open, even if the native background watcher stalls. */
      setTimeout(captureAndSave, 4000);
      uploadTimer.current = setInterval(captureAndSave, 5 * 60 * 1000);

    } else if (isTrackerActive()) {
      stopTracker();
      setTrackerSession(null);
      hideTrackingNotification();
      clearInterval(uploadTimer.current);
      setTracking((t) => (t.startedAt ? { ...t, stoppedAt: Date.now() } : t));
      // final flush + stop session
      (async () => {
        const sid = sessionRef.current;
        if (sid) {
          if (pendingRef.current.length) { try { await api.attPoints(sid, pendingRef.current.splice(0)); } catch {} }
          try { await api.attStop(sid, stopExtraRef.current || {}); stopExtraRef.current = null; } catch {}
          try { cancelLogoutReminders(); } catch {}
          localStorage.removeItem("eb_att_on");
          sessionRef.current = null;
        }
      })();
    }
    /* On unmount (screen change / background): do NOT stop the tracker. The native
       background watcher must keep running. We only clear the local upload interval.
       Tracking stops solely when the user turns attendance OFF (stopTracker above). */
    return () => { cancelled = true; clearInterval(uploadTimer.current); if (restartHandlerRef.current) window.removeEventListener("eb-restart-tracking", restartHandlerRef.current); };
  }, [attendanceOn]);

  /* ---- GPS-off alarm: phone notification + loud beep + vibrate until GPS is back ---- */
  useEffect(() => {
    const beep = () => {
      try {
        if (!alarmCtx.current) alarmCtx.current = new (window.AudioContext || window.webkitAudioContext)();
        const ctx = alarmCtx.current;
        if (ctx.state === "suspended") ctx.resume();
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "square"; o.frequency.value = 1000;
        g.gain.setValueAtTime(0.6, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
        o.connect(g); g.connect(ctx.destination);
        o.start(); o.stop(ctx.currentTime + 0.6);
      } catch {}
      if (navigator.vibrate) navigator.vibrate([500, 200, 500, 200, 500]);
    };

    const notify = () => {
      try {
        // Capacitor native local notification (shows in phone tray)
        const Cap = window.Capacitor;
        if (Cap && Cap.Plugins && Cap.Plugins.LocalNotifications) {
          Cap.Plugins.LocalNotifications.schedule({
            notifications: [{ id: Date.now() % 100000, title: "⚠️ GPS is OFF", body: "Turn ON location to continue attendance tracking." }],
          });
        } else if (navigator.serviceWorker && navigator.serviceWorker.controller) {
          navigator.serviceWorker.controller.postMessage({ type: "gps-alarm" });
        } else if ("Notification" in window && Notification.permission === "granted") {
          new Notification("⚠️ GPS is OFF", { body: "Please turn ON your location.", tag: "gps-alarm" });
        }
      } catch {}
    };

    if (gpsAlarm) {
      beep(); notify();
      alarmTimer.current = setInterval(() => { beep(); notify(); }, 2000);
    } else {
      clearInterval(alarmTimer.current);
      if (navigator.vibrate) navigator.vibrate(0);
      try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: "gps-ok" }); } catch {}
    }
    return () => clearInterval(alarmTimer.current);
  }, [gpsAlarm]);

  /* evening logout reminders stay armed for as long as attendance is running
     (also covers a resumed session, not just a fresh start) */
  useEffect(() => {
    if (attendanceOn) { try { scheduleLogoutReminders(); } catch {} }
    else { try { cancelLogoutReminders(); } catch {} }
  }, [attendanceOn]);

  /* push any points held while offline as soon as the network is back */
  useEffect(() => {
    if (!attendanceOn) return;
    const flush = () => { try { ebFlushQueue(sessionRef.current, api.attPoints); } catch {} };
    window.addEventListener("online", flush);
    const t = setInterval(flush, 120000);
    flush();
    return () => { window.removeEventListener("online", flush); clearInterval(t); };
  }, [attendanceOn]);

  /* HARD STOP at 11:55 PM — runs on the phone itself, so attendance ends even
     with no internet. Stops the tracker, clears the session and turns attendance
     off (which also shuts the native service + Tracking notification down). */
  useEffect(() => {
    if (!attendanceOn) return;
    const endMins = ATT_END_HOUR * 60 + ATT_END_MIN;      // 23:55
    const check = async () => {
      const d = new Date();
      if (d.getHours() * 60 + d.getMinutes() < endMins) return;
      const sid = sessionRef.current;
      setAttendanceOn(false);
      setDoneToday(true);
      try { cancelLogoutReminders(); } catch {}
      try { await stopTracker(); } catch {}
      try { localStorage.removeItem("eb_att_on"); } catch {}
      if (sid) { try { await api.attStop(sid, {}); } catch {} }   // best effort; server also auto-closes
      sessionRef.current = null;
      try {
        const Cap = window.Capacitor;
        if (Cap && Cap.Plugins && Cap.Plugins.LocalNotifications) {
          await Cap.Plugins.LocalNotifications.schedule({
            notifications: [{ id: 970001, title: "Attendance Auto Logout",
              body: "Your attendance was closed automatically at 11:55 PM.",
              channelId: "eurobond_crm", smallIcon: "ic_stat_notify" }],
          });
        }
      } catch {}
    };
    check();
    const t = setInterval(check, 30000);                  // check every 30s
    return () => clearInterval(t);
  }, [attendanceOn]);

  /* watchdog: while attendance on, alarm if (a) a location error, (b) no point for 60s,
     or (c) notifications got turned off. Fires beep + notification + in-app popup. */
  useEffect(() => {
    if (!attendanceOn) { setGpsAlarm(false); return; }
    lastPointAt.current = Date.now();
    const tick = async () => {
      let bad = false;
      let reason = "";
      try {
        const Cap = window.Capacitor;
        if (Cap && Cap.Plugins) {
          /* location off */
          if (Cap.Plugins.Geolocation) {
            const perm = await Cap.Plugins.Geolocation.checkPermissions();
            if (perm && perm.location && perm.location !== "granted" && perm.location !== "prompt") { bad = true; reason = "Location is switched off"; }
          }
          /* notifications off (people disable these to dodge tracking) */
          if (!bad && Cap.Plugins.LocalNotifications) {
            const st = await Cap.Plugins.LocalNotifications.checkPermissions();
            if (st && st.display && st.display !== "granted") bad = true;
            if (st && st.display && st.display !== "granted") reason = "Notifications are switched off";
          }
          /* network is deliberately NOT alarmed: field staff pass through
             no-signal areas and the offline queue sends those points later */
          /* battery optimisation switched back on — Android will freeze tracking */
          if (!bad && Cap.Plugins.BatteryOptimization && Cap.Plugins.BatteryOptimization.isBatteryOptimizationEnabled) {
            const bo = await Cap.Plugins.BatteryOptimization.isBatteryOptimizationEnabled();
            if (bo && bo.enabled === true) { bad = true; reason = "Battery optimisation is ON for this app"; }
          }
        }
      } catch {}
      if (!bad && trackingErrorRef.current) { bad = true; reason = "Location could not be read"; }
      setGpsAlarm(bad);
      setGpsAlarmReason(bad ? reason : "");
      /* tell the server which setting was switched off, so admin sees
         "Net Off" / "Notifications Off" under the GPS status */
      const short = !bad ? "" :
        /data|wi-?fi/i.test(reason) ? "Net Off" :
        /notification/i.test(reason) ? "Notifications Off" :
        /batter/i.test(reason) ? "Battery Optimisation ON" :
        /location/i.test(reason) ? "Location Off" : "Tracking stopped";
      if (short !== lastReportedRef.current) {
        lastReportedRef.current = short;
        try {
          const sid = sessionRef.current;
          if (sid) await api.attGpsStatus(sid, !bad, short);
        } catch {}
      }
    };
    tick();                                   // check right away
    const id = setInterval(tick, 2000);
    /* react the instant the network is switched off/on, like the location one */
    let netSub = null;
    try {
      const NP = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Network;
      if (NP && NP.addListener) netSub = NP.addListener("networkStatusChange", () => { try { tick(); } catch {} });
    } catch {}
    const onOnline = () => { try { tick(); } catch {} };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOnline);
    return () => {
      clearInterval(id); setGpsAlarm(false);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOnline);
      try { netSub && netSub.remove && netSub.remove(); } catch {}
    };
  }, [attendanceOn]);

  if (!authed) {
    return (
      <div className="phone-stage">
        <div className="phone">
          <FieldLogin onLogin={() => setAuthed(true)} />
        </div>
      </div>
    );
  }

  return (
    <div className="phone-stage">
      {!booted && <BootSplash />}
      <AppPhotoViewer />
      {gpsAlarm && attendanceOn && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(180,20,20,.35)", backdropFilter: "blur(3px)", zIndex: 100000, display: "grid", placeItems: "center", padding: 22 }}>
          <div style={{ background: "#fff", borderRadius: 18, maxWidth: 340, width: "100%", padding: 24, textAlign: "center", boxShadow: "0 20px 60px rgba(0,0,0,.35)", border: "2px solid #e8422e" }}>
            <div style={{ fontSize: 44, marginBottom: 6 }}>⚠️</div>
            <h2 style={{ margin: "0 0 6px", color: "#c0392b" }}>Tracking Interrupted!</h2>
            <p style={{ color: "#444", fontSize: 13.5, marginBottom: 18, lineHeight: 1.5 }}>
              <b>{gpsAlarmReason || "Location is switched off"}</b>. Attendance tracking needs this ON.
              Fix it now — the alarm stops the moment it is back on.
            </p>
            <button onClick={async () => {
              try {
                const Cap = window.Capacitor;
                if (Cap && Cap.Plugins && Cap.Plugins.Geolocation) {
                  /* getCurrentPosition with high accuracy triggers Android's own
                     "Turn on location" dialog — user taps Turn On and it enables
                     WITHOUT leaving the app. */
                  try { await Cap.Plugins.Geolocation.requestPermissions(); } catch {}
                  try {
                    await Cap.Plugins.Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 8000 });
                    /* if we got here, location is ON — clear the alarm immediately */
                    setGpsAlarm(false);
                    return;
                  } catch (ge) {
                    /* dialog dismissed or still off — fall back to opening location settings */
                    if (Cap.Plugins.App && Cap.Plugins.App.openSettings) { await Cap.Plugins.App.openSettings(); }
                  }
                }
              } catch { alert("Turn ON your phone's Location (GPS) to continue tracking."); }
            }} style={{ width: "100%", padding: 14, borderRadius: 12, border: "none", background: "#20bf6b", color: "#fff", fontWeight: 800, fontSize: 15, cursor: "pointer", marginBottom: 8 }}>
              📍 Turn ON Location
            </button>
            <button onClick={() => setGpsAlarm(false)} style={{ width: "100%", padding: 11, borderRadius: 12, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, fontSize: 13.5, cursor: "pointer" }}>
              I've turned it on
            </button>
          </div>
        </div>
      )}
      <div className="phone">
        {/* top bar */}
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "calc(12px + var(--safe-area-inset-top, env(safe-area-inset-top, 0px))) 16px 12px", background: "#fff", borderBottom: "1px solid #eceff8" }}>
          <button onClick={() => setMenu(true)} style={{ background: "none", border: "none", cursor: "pointer", padding: 2 }}><Menu size={22} /></button>
          <div style={{ flex: 1, display: "flex", alignItems: "center" }}>
            <img src={logoImg} alt="Eurobond" style={{ height: 22 }} />
          </div>
        </div>

        <div className="phone-body">
          <ErrorBoundary routeKey={location.pathname}>
          <div key={refreshTick} style={{ display: "contents" }}>
          {/* #6 — a resigned employee keeps the home screen (where only the
              attendance swipe shows) and Attendance + Profile; every other
              module screen shows a clear "access removed" message, whichever
              way they got there (menu or a direct link). */}
          {Number(CU().resigned) === 1 && !["/app", "/app/attendance", "/app/profile"].includes(location.pathname) ? (
            <div style={{ padding: "64px 24px", textAlign: "center" }}>
              <div style={{ fontSize: 46, marginBottom: 14 }}>🔒</div>
              <div style={{ fontWeight: 800, fontSize: 18, color: "var(--navy)", marginBottom: 8, fontFamily: "Bricolage Grotesque" }}>Access removed</div>
              <div style={{ fontSize: 14, color: "var(--muted)", lineHeight: 1.6, maxWidth: 320, margin: "0 auto 22px" }}>
                You have been marked as resigned, so you no longer have access to this section. You can still mark your attendance.
              </div>
              <button className="btn btn-primary" onClick={() => nav("/app/attendance")} style={{ padding: "11px 26px", fontWeight: 700 }}>Go to Attendance</button>
            </div>
          ) : (
          <Routes>
            <Route index element={<FieldHome attChecked={attChecked} onBooted={() => setBooted(true)} attendanceOn={attendanceOn} doneToday={doneToday} setAttendanceOn={setAttendanceOn} tracking={tracking} expenses={expenses} followups={followups} leaves={leaves} onStartAttendance={async () => {
              try {
                const P2 = window.Capacitor && window.Capacitor.Plugins;
                if (P2 && P2.AppLauncher) {
                  const ok = await (async () => {
                    try {
                      const B = P2.BatteryOptimization;
                      if (B && B.canDrawOverlays) {
                        const r = await B.canDrawOverlays();
                        return !!(r && (r.granted ?? r.value ?? r.enabled));
                      }
                    } catch {}
                    return true;            // can't tell -> don't nag
                  })();
                  if (!ok) { setOverlayWarn(true); return; }
                }
              } catch {}
              setBeatCheck(true);
            }} onStopAttendance={() => setStopPopup(true)} />} />
            <Route path="attendance" element={<FieldAttendance attendanceOn={attendanceOn} setAttendanceOn={setAttendanceOn} tracking={tracking} setTracking={setTracking} gpsAlarm={gpsAlarm} todaySession={todaySessionRef.current} sessionId={sessionRef.current} />} />
            <Route path="expense" element={<FieldExpense list={expenses} add={(e) => setExpenses((x) => [e, ...x])} reload={reloadExpenses} />} />
            <Route path="expense/new" element={<FieldExpenseNew add={async (e) => { try { const r = await api.create("expense", e); setExpenses((x) => [{ _id: r.id, ...e }, ...x]); } catch (err) { alert(err.message); } }} />} />
            <Route path="expense/format/:id" element={<ExpenseFormatView list={expenses} reload={reloadExpenses} />} />
            <Route path="specs-hub" element={<SpecsHubScreen />} />
            <Route path="sales-hub" element={<SalesHubScreen />} />
            <Route path="leave" element={<FieldLeave leaves={leaves} add={(l) => setLeaves((x) => [l, ...x])} />} />
            <Route path="leave/new" element={<FieldLeaveNew add={async (l) => { try { const r = await api.create("leave", l); setLeaves((x) => [{ _id: r.id, ...l }, ...x]); const mgr = CU().manager; if (mgr) { try { await api.notify({ to: mgr, title: "Leave request", message: `${CU().name} applied for ${l.type} (${l.from} to ${l.to})`, link: "/app/leave-approval", createdAt: new Date().toLocaleString("en-IN") }); } catch {} } } catch (err) { alert(err.message); } }} />} />
            <Route path="followup" element={<FieldFollowUp items={followups} add={async (f) => {
              if (f._update) {
                const idx = f._idx;
                const target = followups[idx];
                const updates = [...(target.updates || []), f._update];
                const data = { ...target, updates }; delete data._id; delete data._update; delete data._idx;
                setFollowups((x) => x.map((it, i) => (i === idx ? { ...it, updates } : it)));
                if (target._id) { try { await api.update("followup", target._id, data); } catch {} }
              } else {
                try { const r = await api.create("followup", f); setFollowups((x) => [{ _id: r.id, ...f }, ...x]); } catch (err) { alert(err.message); }
              }
            }} />} />
            <Route path="followup/new" element={<FieldFollowUpNew add={async (f) => { try { const r = await api.create("followup", f); setFollowups((x) => [{ _id: r.id, ...f }, ...x]); } catch (err) { alert(err.message); } }} />} />
            <Route path="followup/quick" element={<FieldFollowUpQuick add={async (f) => { const r = await api.create("followup", f); setFollowups((x) => [{ _id: r.id, ...f }, ...x]); }} />} />
            <Route path="customer/edit" element={<FieldFollowUpNew editData={CUST_EDIT.data} add={async (f) => {
              try {
                /* the customers list is aggregated, so a row carries "ids" (all its
                   follow-up records) rather than a single _id — edit the newest one */
                const d = CUST_EDIT.data || {};
                const id = d._id || (Array.isArray(d.ids) && d.ids.length ? d.ids[0] : null);
                if (!id) { alert("Could not find this customer record to update."); return; }
                await api.update("followup", id, f);
                setFollowups((x) => x.map((c) => (c._id === id ? { _id: id, ...f } : c)));
                CUST_EDIT.data = null;
              } catch (err) { alert(err.message); }
            }} />} />
            <Route path="project/new" element={<FieldProjectNew />} />
            <Route path="beat-plan" element={<BeatPlan />} />
            <Route path="biltrax" element={<BiltraxList />} />
            <Route path="price-list" element={<PriceList />} />
            <Route path="calendar" element={<MeetingCalendar />} />
            <Route path="resources" element={<FieldResources />} />
            <Route path="help" element={<FieldHelp />} />
            {Object.keys(APP_MODS).map((m) => (
              <Route key={m} path={`m/${m}`} element={m === "enquiry" ? <FieldEnquiry /> : m === "quotation" ? <FieldQuotationList /> : m === "projectProjection" ? <FieldProjectList /> : (m === "salesToSpec" || m === "specToSales") ? <FieldSpecThreadList mod={m} /> : <FieldModule mod={m} />} />
            ))}
            {Object.keys(APP_MODS).map((m) => (
              <Route key={m + "n"} path={`m/${m}/new`} element={
                m === "quotation" ? <FieldQuotationNew prefill={QUOTE_PREFILL.data} />
                : <FieldModuleNew mod={m} />
              } />
            ))}
            <Route path="target" element={<FieldTarget />} />
            <Route path="team" element={<FieldTeamPerformance />} />
            <Route path="team-tracking" element={<FieldTeamTracking />} />
            <Route path="team-customers" element={<FieldTeamCustomers />} />
            <Route path="leave-approval" element={<FieldLeaveApproval />} />
            <Route path="off-day-work" element={<FieldOffDayWork />} />
            <Route path="off-day-work/new" element={<FieldOffDayWorkNew />} />
            <Route path="off-day-approval" element={<FieldOffDayApproval />} />
            <Route path="notifications" element={<FieldNotifications />} />
            <Route path="spec/:specId" element={<SpecThreadRoute />} />
            <Route path="nearby" element={<FieldCustomers nearbyOnly />} />
            <Route path="nearby-projects" element={<FieldNearbyProjects />} />
            <Route path="customers" element={<FieldCustomers />} />
            <Route path="thread/:mod/:rid" element={<FieldThreadRoute />} />
            <Route path="profile" element={<FieldProfile onLogout={() => { api.logout(); setAuthed(false); setAttendanceOn(false); nav("/"); }} />} />
            <Route path="*" element={<Navigate to="/app" replace />} />
          </Routes>
          )}
          </div>
          </ErrorBoundary>
        </div>

        {/* bottom nav */}
        <div className="f-nav">
          <NavLink to="/app" end><Home size={19} /><span>Home</span></NavLink>
          <NavLink to="/app/attendance"><CalendarCheck size={19} /><span>Attendance</span></NavLink>
          <NavLink to="/app/target"><Target size={19} /><span>Target</span></NavLink>
          <NavLink to="/app/profile"><User size={19} /><span>Profile</span></NavLink>
        </div>

        <MenuDrawer open={menu} close={() => setMenu(false)} />
        <OfflineBanner />
        {/* #6 — EUVA assistant is hidden for a resigned employee too; and it only
            appears AFTER the logo splash (not during the cold-open loading). */}
        {booted && Number(CU().resigned) !== 1 && <ChatAssistant accent="#1b3a8f" bottom={78} surface="app" side="left" />}
        <PhotoZoom />
        {/* #8 — build too old: a blocking screen that only lets them go to the Play Store */}
        {forceUpd && (
          <div style={{ position: "fixed", inset: 0, zIndex: 2147483600, background: "#0b1a3a", color: "#fff", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 28, textAlign: "center" }}>
            <div style={{ fontSize: 52, marginBottom: 14 }}>⬆️</div>
            <div style={{ fontSize: 22, fontWeight: 900, marginBottom: 10, fontFamily: "Bricolage Grotesque" }}>Update Required</div>
            <div style={{ fontSize: 14, opacity: 0.9, lineHeight: 1.6, maxWidth: 340, marginBottom: 24 }}>
              A newer version of the Eurobond CRM app is available{forceUpd.latestVersion ? ` (v${forceUpd.latestVersion})` : ""}. Please update to continue.
            </div>
            <button
              onClick={() => {
                const url = forceUpd.playUrl || "https://play.google.com/store/apps/details?id=com.eurobond.crm";
                try {
                  const opener = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AppLauncher;
                  if (opener && opener.openUrl) opener.openUrl({ url: "market://details?id=com.eurobond.crm" }).catch(() => window.open(url, "_blank"));
                  else window.open(url, "_blank");
                } catch { window.open(url, "_blank"); }
              }}
              style={{ background: "#ffd400", color: "#0b1a3a", border: "none", borderRadius: 12, padding: "14px 34px", fontWeight: 900, fontSize: 16, cursor: "pointer" }}>
              Update Now
            </button>
          </div>
        )}
        {/* first open of the day only */}
        <BirthdayGreeter />
        {overlayWarn && (
          <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.6)", zIndex: 10000, display: "grid", placeItems: "center", padding: 18 }}>
            <div style={{ background: "#fff", borderRadius: 16, maxWidth: 360, width: "100%", padding: 22 }}>
              <div style={{ fontSize: 38, textAlign: "center" }}>⚠️</div>
              <h3 style={{ margin: "8px 0 10px", fontSize: 16.5, textAlign: "center" }}>One permission is missing</h3>
              <p style={{ fontSize: 13.5, lineHeight: 1.6, color: "#334155", margin: "0 0 16px" }}>
                <b>Display over other apps</b> is OFF. Without it the tracking warning
                cannot appear outside the app, so you won't see it if tracking stops.
              </p>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => setOverlayWarn(false)}
                  style={{ flex: 1, padding: 11, borderRadius: 10, border: "1.5px solid #d7dcef", background: "#fff", fontWeight: 700, cursor: "pointer" }}>Later</button>
                <button className="f-submit" style={{ flex: 1 }}
                  onClick={() => { setOverlayWarn(false); askOverlay(); }}>Turn it ON</button>
              </div>
            </div>
          </div>
        )}
        {beatCheck && (
          <BeatPlanConfirm
            onClose={() => setBeatCheck(false)}
            onContinue={(plan) => { beatPlanRef.current = plan || null; setBeatCheck(false); setVisitPopup(true); }}
          />
        )}
        {visitPopup && (
          <AttendanceWizard
            mode="start"
            beatPlan={beatPlanRef.current}
            onClose={() => setVisitPopup(false)}
            onDone={(info) => {
              visitInfoRef.current = info;
              todaySessionRef.current = { visit_type: info.type, visit_name: info.name, transport: info.transport };
              setVisitPopup(false); setAttendanceOn(true); nav("/app/attendance");
            }}
          />
        )}
        {stopPopup && (
          <AttendanceWizard
            mode="stop"
            visitInfo={todaySessionRef.current}
            onClose={() => setStopPopup(false)}
            onDone={(info) => {
              stopExtraRef.current = { selfie: info.selfie, reading: info.reading, address: info.address };
              setStopPopup(false);
              /* logout: attStop ni reliably poyela chesi (3 retry), server DONE ayyaka done chupinchu.
                 Server = source of truth; localStorage lock avasaram ledu. */
              const sid = sessionRef.current;
              setAttendanceOn(false);
              setDoneToday(true);   // immediate UI feedback
              (async () => {
                if (sid) {
                  if (pendingRef.current.length) { try { await api.attPoints(sid, pendingRef.current.splice(0)); } catch {} }
                  for (let i = 0; i < 3; i++) {
                    try { await api.attStop(sid, stopExtraRef.current || {}); break; }
                    catch { await new Promise((r) => setTimeout(r, 1500)); }
                  }
                  stopExtraRef.current = null;
                  localStorage.removeItem("eb_att_on");
                  sessionRef.current = null;
                }
              })();
            }}
          />
        )}
      </div>
    </div>
  );
}
