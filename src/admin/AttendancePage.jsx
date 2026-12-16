import { useEffect, useMemo, useRef, useState } from "react";
import { SkeletonList } from "../components/Loaders.jsx";
import L from "leaflet";
import { FileText, X } from "lucide-react";
import { PageHead, Pill } from "../components/ui.jsx";
import { api } from "../lib/api.js";
import { fmtKm } from "../lib/geo.js";
import { visibleUsers } from "../lib/scope.js";
import { trackDistanceKm, cleanTrack } from "../lib/distance.js";
import { snapToRoads } from "../lib/roadline.js";
import { taskStart, taskProgress, taskDone, subscribeTask } from "../lib/bgTask.js";

const rawTime = (dt) => {
  if (!dt) return null;
  const m = String(dt).match(/(\d{2}):(\d{2})/);
  if (!m) return null;
  let h = +m[1]; const min = m[2]; const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${min} ${ap}`;
};

/* ---- session download: Excel (CSV) + PDF (print window) ---- */
/* Distance for the list and the timeline. The filtering lives in one place so
   the app, the admin screen, the PDF and the Excel all agree. */
function kmFromPoints(points) {
  return trackDistanceKm(points);
}

/* Ask OSRM to place the track on the road network and give back the real driven
   distance. Walking around inside a building then counts for nothing, and a
   route that curves along a road is measured along the road rather than as a
   straight line. Falls back to the point-to-point figure if the service is
   unreachable. */

/* Where an answer is filed.

   This used to be five decimal places — about a metre. A phone standing still
   in one shop reports readings a couple of metres apart all morning, so every
   one of them became a key of its own and the cache almost never answered:
   the panel looked the same doorway up thirty times and the timeline sat on
   "Loading…" while it did. The phone has always filed answers at four places,
   roughly eleven metres, which is one answer per place rather than one per
   reading. The panel now files them the same way, so the two also share what
   the server has already stored. */
const ebAddrKey = (lat, lng) => `${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`;

/* Look up one position's full address, the same way the timeline does.
   Answers are remembered for the session so a week of exports asks once per
   place rather than once per point. */
/* A new name for the store, because everything in the old one is filed under
   the old metre-level key and would never be found again — it would only sit
   there taking up the four thousand places this is allowed to keep. */
const EB_ADDR_CACHE = (() => {
  try { localStorage.removeItem("eb_addr_cache"); } catch {}
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem("eb_addr_cache4") || "{}"))); }
  catch { return new Map(); }
})();
let ebAddrSaveTimer = 0;
function ebAddrPersist() {
  clearTimeout(ebAddrSaveTimer);
  ebAddrSaveTimer = setTimeout(() => {
    try {
      const o = {};
      let n = 0;
      for (const [k, v] of EB_ADDR_CACHE) { if (v && n++ < 4000) o[k] = v; }
      localStorage.setItem("eb_addr_cache4", JSON.stringify(o));
    } catch {}
  }, 1500);
}
async function addressFor(lat, lng) {
  const key = ebAddrKey(lat, lng);
  if (EB_ADDR_CACHE.has(key)) return EB_ADDR_CACHE.get(key);
  let full = "";
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`, { headers: { "Accept-Language": "en" } });
    if (r.ok) {
      const j = await r.json();
      full = j.display_name || "";
    }
  } catch {}
  if (!full) {
    try {
      const r2 = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&lang=en`);
      if (r2.ok) {
        const j2 = await r2.json();
        const pr = (j2.features && j2.features[0] && j2.features[0].properties) || {};
        full = [pr.name, pr.street, pr.district, pr.city, pr.state, pr.postcode].filter(Boolean).join(", ");
      }
    } catch {}
  }
  EB_ADDR_CACHE.set(key, full);
  ebAddrPersist();
  return full;
}

async function roadKmFromPoints(points) {
  /* Only the fixes that are good enough to measure with — feeding a stationary
     cluster of vague points to the matcher makes it lay them along a road and
     report a journey that never happened. */
  const pts = (points || [])
    .filter((p) => !Number(p.accuracy) || Number(p.accuracy) <= 75)
    .map((p) => [Number(p.lng), Number(p.lat)])
    .filter((x) => x[0] && x[1]);
  if (pts.length < 2) return null;
  /* OSRM takes up to 100 coordinates per match call */
  const CH = 95;
  let total = 0;
  try {
    for (let i = 0; i < pts.length - 1; i += CH - 1) {
      const chunk = pts.slice(i, i + CH);
      if (chunk.length < 2) break;
      const coords = chunk.map((c) => `${c[0]},${c[1]}`).join(";");
      const r = await fetch(`https://router.project-osrm.org/match/v1/driving/${coords}?overview=false&gaps=ignore&tidy=true`);
      if (!r.ok) return null;
      const j = await r.json();
      if (j.code !== "Ok" || !Array.isArray(j.matchings)) return null;
      total += j.matchings.reduce((sum, m) => sum + (m.distance || 0), 0);
    }
  } catch { return null; }
  return total > 0 ? total / 1000 : null;
}
function downloadSessionExcel(s, points, visits) {
  const distKm = points && points.length ? kmFromPoints(points) : (Number(s.distance_km) || 0);
  const rows = [
    ["EUROBOND — Attendance Session"],
    ["Date", s.work_date], ["Name", s.name], ["Emp Code", s.code || ""],
    ["Type", s.visit_type || "Local"], ["Area", s.visit_name || ""], ["HOD", s.manager || ""],
    ["Zone", s.zone || ""], ["State", s.state || ""], ["City", s.city || ""],
    ["Login Time", rawTime(s.start_time) || ""],
    ["Logout Time", (rawTime(s.end_time) || "") + (Number(s.system_logout) === 1 ? " (System Logout)" : "")],
    ["Distance (km)", distKm.toFixed(2)],
    ["Start Address", s.start_address || ""], ["End Address", s.end_address || ""],
    [], ["Customer Visits"],
    ["#", "Customer", "Address", "Type"],
    ...(visits || []).map((v, i) => [i + 1, v.partyName || v.customer || "", v.address || "", v.type || v.category || ""]),
    [], ["GPS Timeline"],
    ["#", "Time", "Location"],
    ...(points || []).map((p, i) => [i + 1, p.recorded_at ? String(p.recorded_at).slice(11, 16) : "", p.address || `${Number(p.lat).toFixed(5)}, ${Number(p.lng).toFixed(5)}`]),
  ];
  const csv = rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `attendance_${s.name}_${s.work_date}.csv`;
  a.click();
}

function downloadSessionPdf(s, visits, points) {
  const distKm = points && points.length ? kmFromPoints(points) : (Number(s.distance_km) || 0);
  const w = window.open("", "_blank");
  const visitRows = (visits || []).map((v, i) => `<tr><td>${i + 1}</td><td>${v.partyName || v.customer || ""}</td><td>${v.address || ""}</td></tr>`).join("");
  const pointRows = (points || []).map((p, i) => `<tr><td>${i + 1}</td><td>${p.recorded_at ? String(p.recorded_at).slice(11, 16) : ""}</td><td>${p.address || (Number(p.lat).toFixed(5) + ", " + Number(p.lng).toFixed(5))}</td></tr>`).join("");
  w.document.write(`
    <html><head><title>Attendance ${s.name} ${s.work_date}</title>
    <style>body{font-family:Arial;padding:24px;color:#1c2340}h2{color:#0b3c8c}table{width:100%;border-collapse:collapse;margin-top:10px}td,th{border:1px solid #ccc;padding:7px;text-align:left;font-size:12px}th{background:#eef1ff}.kv{margin:4px 0}</style>
    </head><body>
    <h2>EUROBOND — Attendance Report</h2>
    <div class="kv"><b>Name:</b> ${s.name} (${s.code || "—"})</div>
    <div class="kv"><b>Date:</b> ${s.work_date} &nbsp; <b>Type:</b> ${s.visit_type || "Local"} &nbsp; <b>Area:</b> ${s.visit_name || "—"}</div>
    <div class="kv"><b>HOD:</b> ${s.manager || "—"} &nbsp; <b>Zone:</b> ${s.zone || "—"} &nbsp; <b>State:</b> ${s.state || "—"} &nbsp; <b>City:</b> ${s.city || "—"}</div>
    <div class="kv"><b>Login:</b> ${rawTime(s.start_time) || "—"} &nbsp; <b>Logout:</b> ${rawTime(s.end_time) || "—"} &nbsp; <b>Distance:</b> ${distKm.toFixed(2)} km</div>
    <div class="kv"><b>Start:</b> ${s.start_address || "—"}</div>
    <div class="kv"><b>End:</b> ${s.end_address || "—"}</div>
    <h3>Customer Visits (${(visits || []).length})</h3>
    <table><tr><th>#</th><th>Customer</th><th>Address</th></tr>${visitRows || '<tr><td colspan="3">None</td></tr>'}</table>
    <h3>GPS Timeline (${(points || []).length} points)</h3>
    <table><tr><th>#</th><th>Time</th><th>Location</th></tr>${pointRows || '<tr><td colspan="3">None</td></tr>'}</table>
    <p style="margin-top:20px;color:#888;font-size:11px">Generated ${new Date().toLocaleString("en-IN")}</p>
    </body></html>`);
  w.document.close();
  setTimeout(() => w.print(), 400);
}
/* positions in the order they were taken, whatever order they reached us in */
const ebByTime = (pts) => {
  const tAt = (p) => (p && p.recorded_at ? Date.parse(String(p.recorded_at).replace(" ", "T"))
                     : (p && p.t ? Number(p.t) : 0));
  return (pts || []).slice().sort((a, b) => tAt(a) - tAt(b));
};

export default function AttendancePage() {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [dateTo, setDateTo] = useState(new Date().toISOString().slice(0, 10));
  const [sessions, setSessions] = useState([]);
  /* The server's distance_km only updates when the day is closed, so a running
     row showed 0 km. Work it out from the points, the same way the timeline does. */
  const [liveKm, setLiveKm] = useState({});
  const [loading, setLoading] = useState(false);
  const [zone, setZone] = useState("");
  const [hodF, setHodF] = useState("");
  /* State in place of City on this screen: a city filter on a national report
     means scrolling two hundred options to narrow to one town, while the
     question being asked is almost always "how is this state doing". The City
     column is still there to read. */
  const [stateF, setStateF] = useState("");
  const [gpsF, setGpsF] = useState("");
  const [statusF, setStatusF] = useState("");
  const [distF, setDistF] = useState("");
  const [user, setUser] = useState("");
  const [viewSess, setViewSess] = useState(null);   // session being viewed on map
  const [photoView, setPhotoView] = useState(null); // {url, label} same-page photo popup
  const [absentFor, setAbsentFor] = useState(null); // session to mark absent
  const thumb = { width: 38, height: 38, objectFit: "cover", borderRadius: 8, border: "1px solid #dfe4f0", cursor: "pointer" };

  const markAbsent = async (s, remark) => {
    try {
      await api.attMarkAbsent(s.id, remark);
      setSessions((x) => x.map((y) => (y.id === s.id ? { ...y, marked_absent: 1, absent_remark: remark } : y)));
      setAbsentFor(null);
    } catch (e) { alert(e.message); }
  };
  const unmarkAbsent = async (s) => {
    if (!confirm(`Remove absent mark for ${s.name}?`)) return;
    try {
      await api.attUnmarkAbsent(s.id);
      setSessions((x) => x.map((y) => (y.id === s.id ? { ...y, marked_absent: 0 } : y)));
    } catch (e) { alert(e.message); }
  };
  const mapRef = useRef(null);
  const mapObj = useRef(null);

  const [shown, setShown] = useState(false);
  const loadData = () => {
    setShown(true);
    setPage(1);
    setLoading(true);
    /* a HOD must only see their own team's attendance */
    Promise.all([api.attList(date, dateTo), api.listUsers().catch(() => ({ users: [] }))])
      .then(([d, uu]) => {
        const allow = new Set(visibleUsers(uu.users || []).map((x) => x.name));
        setSessions((d.sessions || []).filter((s2) => allow.has(s2.name)));
      })
      .catch(() => setSessions([]))
      .finally(() => setLoading(false));
  };

  /* #7 — Zone → State → HOD → User cascade: each list is narrowed by the
     choices above it, same as every module. */
  const zones = useMemo(() => [...new Set(sessions.map((s) => s.zone).filter(Boolean))].sort(), [sessions]);
  const states = useMemo(() => [...new Set(sessions.filter((s) => !zone || s.zone === zone).map((s) => s.state).filter(Boolean))].sort(), [sessions, zone]);
  const hods = useMemo(() => [...new Set(sessions.filter((s) => (!zone || s.zone === zone) && (!stateF || s.state === stateF)).map((s) => s.manager).filter(Boolean))].sort(), [sessions, zone, stateF]);
  const users = useMemo(() => [...new Set(sessions.filter((s) => (!zone || s.zone === zone) && (!stateF || s.state === stateF) && (!hodF || s.manager === hodF)).map((s) => s.name).filter(Boolean))].sort(), [sessions, zone, stateF, hodF]);

  const [page, setPage] = useState(1);
  const PAGE = 10;
  /* The same two readings the table prints, worked out in one place so a
     filter can never select rows that look different on screen. */
  const gpsOf = (s) => {
    const running = String(s.status || "").toUpperCase() === "RUNNING" || !s.end_time;
    if (!running) return "Completed";
    if (s.gps_on != null && s.gps_on !== "") return Number(s.gps_on) === 1 ? "Live" : "GPS Off";
    return s.app_status === "Live" ? "Live" : "GPS Off";
  };
  const statusOf = (s) => (s.marked_absent ? "Absent" : s.status === "DONE" ? "Completed" : "In Progress");
  const rowKm = (s) => (liveKm[s.id] != null ? liveKm[s.id] : (Number(s.distance_km) || 0));
  /* a row whose real distance still has to be measured from its GPS points */
  const needsKm = (s) => (s.points_count > 1 || !Number(s.distance_km)) && liveKm[s.id] == null;
  /* everything the place/status filters keep — the distance button works on this whole set */
  const baseFiltered = sessions.filter((s) =>
    (!zone || s.zone === zone) && (!hodF || s.manager === hodF)
    && (!stateF || s.state === stateF) && (!user || s.name === user)
    && (!gpsF || gpsOf(s) === gpsF) && (!statusF || statusOf(s) === statusF)
  );
  const kmTotal = baseFiltered.length;
  const kmReadyCount = baseFiltered.filter((s) => !needsKm(s)).length;
  const kmPct = kmTotal === 0 ? 100 : Math.round((kmReadyCount / kmTotal) * 100);
  const kmReady = kmReadyCount >= kmTotal;
  const filtered = baseFiltered.filter((s) => !distF || (distF === "lt5" ? rowKm(s) < 5 : rowKm(s) >= 5));
  /* the ten rows currently on screen */
  const visibleRows = useMemo(() => filtered.slice((page - 1) * PAGE, page * PAGE),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions, page, zone, hodF, stateF, user, gpsF, statusF]);
  useEffect(() => {
    let stop = false;
    (async () => {
      /* The figure saved when a day closes came from the older formula, so it
         disagreed with the View (46.69 vs 64.25 for the same day). Work every
         row out from its points, exactly as the View does. Only the rows on the
         current page are measured, so this stays quick. */
      const need = (visibleRows || []).filter((s) => (s.points_count > 1 || !Number(s.distance_km)) && liveKm[s.id] == null);
      for (const s of need) {
        if (stop) return;
        try {
          const d = await api.attPointsList(s.id);
          if (d && d.points) d.points = ebByTime(d.points);
          const pts = d.points || d.route || [];
          if (pts.length > 1) {
            const filtered = kmFromPoints(pts);
            setLiveKm((m) => ({ ...m, [s.id]: filtered }));
            /* Road matching makes a real journey follow the streets, but it can
               also invent distance where someone simply stood still. Use it only
               when it agrees with the filtered figure. */
            const rk = await roadKmFromPoints(pts);
            if (rk && !stop && filtered > 0.3 && rk <= filtered * 1.6) {
              setLiveKm((m) => ({ ...m, [s.id]: rk }));
            }
          }
        } catch {}
      }
    })();
    return () => { stop = true; };
  }, [visibleRows]);

  /* Distance button: measure EVERY row in the current filter set (not just the
     page) in the background, so the "Below 5 KM" button only unlocks once all
     distances are in. Keyed on the place/status filters, not on distF. */
  useEffect(() => {
    if (!shown || loading) return;
    let stop = false;
    (async () => {
      const need = sessions.filter((s) =>
        (!zone || s.zone === zone) && (!hodF || s.manager === hodF) && (!stateF || s.state === stateF)
        && (!user || s.name === user) && (!gpsF || gpsOf(s) === gpsF) && (!statusF || statusOf(s) === statusF)
        && (s.points_count > 1 || !Number(s.distance_km)) && liveKm[s.id] == null);
      for (const s of need) {
        if (stop) return;
        try {
          const d = await api.attPointsList(s.id);
          const pts = (d && (d.points || d.route)) ? ebByTime(d.points || d.route) : [];
          setLiveKm((m) => ({ ...m, [s.id]: pts.length > 1 ? kmFromPoints(pts) : 0 }));
        } catch { setLiveKm((m) => ({ ...m, [s.id]: Number(s.distance_km) || 0 })); }
      }
    })();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, loading, sessions, zone, stateF, hodF, user, gpsF, statusF]);

  const exportCsv = () => {
    const head = '"Name","Code","Zone","State","City","Type","Area","Date","Start","End","Distance (km)","GPS Points","Status"';
    const lines = filtered.map((s) => [
      s.name, s.code || "", s.zone || "", s.state || "", s.city || "",
      s.visit_type || "Local", s.visit_name || "",
      s.work_date,
      s.start_time ? new Date(s.start_time).toLocaleTimeString("en-IN") : "",
      s.end_time ? new Date(s.end_time).toLocaleTimeString("en-IN") : "Running",
      Number(liveKm[s.id] != null ? liveKm[s.id] : (s.distance_km || 0)).toFixed(2), s.points_count,
      s.status === "DONE" ? "Completed" : "Running",
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","));
    const blob = new Blob([[head, ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `attendance-${date}.csv`;
    a.click();
  };

  /* Every recorded point of the chosen range, with its full address — the file
     Accounts asks for once a week. The rows on screen are used as-is, so the
     date range and filters above decide what goes in. */
  const [weekBusy, setWeekBusy] = useState(null);
  /* the badge keeps the progress; this only mirrors it for the button label */
  useEffect(() => subscribeTask((t) => setWeekBusy(t.running ? t.label : null)), []);
  const exportWeek = async () => {
    if (!filtered.length) { alert("Choose a date range and click Show first."); return; }
    /* a snapshot, so leaving this screen cannot change what is being exported */
    const sessions = filtered.slice();
    taskStart("Week Export");
    try {
      const key5 = (p) => ebAddrKey(p.lat, p.lng);
      const tOf = (x) => (x && x.recorded_at ? Date.parse(String(x.recorded_at).replace(" ", "T")) : 0);

      /* One line per real STOP — a distinct place where the person actually
         stopped — not one every five minutes. Consecutive fixes at the same
         rounded location (standing still, sitting in a meeting) collapse into a
         single stop, so a day reads as ~30 places visited rather than 150 raw
         points. This is what makes a week/month export small and quick instead
         of thousands of rows that time out. */
      taskProgress(`loading ${sessions.length} day(s)`);
      const days = [];
      for (let b = 0; b < sessions.length; b += 8) {
        const part = await Promise.all(sessions.slice(b, b + 8).map(async (ss) => {
          let pts = [];
          try { const d = await api.attPointsList(ss.id); pts = ebByTime(d.points || []); } catch {}
          const stops = [];
          let lastK = null;
          pts.forEach((p) => {
            const k = key5(p);
            if (k !== lastK) { stops.push(p); lastK = k; }   // new place = new stop
          });
          /* the kilometres are measured from the filtered track, not from every
             fix, so standing still does not add distance */
          return { ss, stops, measured: cleanTrack(pts) };
        }));
        days.push(...part);
        taskProgress(`loading ${Math.min(b + 8, sessions.length)} / ${sessions.length} day(s)`);
      }

      /* each place is looked up once, however many stops or days share it.
         Address lookups go through a rate-limited public service, so a huge
         range could still ask for thousands and hang — cap it. Past the cap the
         stop keeps its coordinates instead of a street address, and the file
         still downloads. */
      const ADDR_CAP = 400;
      const need = new Map();
      days.forEach(({ stops }) => stops.forEach((p) => {
        if (p.address) return;
        const k = key5(p);
        if (!EB_ADDR_CACHE.has(k) && !need.has(k)) need.set(k, p);
      }));
      const todo = [...need.values()].slice(0, ADDR_CAP);
      const saved = [];
      for (let b = 0; b < todo.length; b += 8) {
        taskProgress(`addresses ${Math.min(b + 8, todo.length)} / ${todo.length}`);
        await Promise.all(todo.slice(b, b + 8).map(async (p) => {
          const a = await addressFor(p.lat, p.lng);
          if (a) saved.push({ lat: p.lat, lng: p.lng, address: a });
        }));
      }
      if (saved.length) { try { await api.attSaveAddress(saved); } catch {} }

      const rows = [];
      days.forEach(({ ss, stops, measured }) => {
        stops.forEach((p) => {
          const upto = measured.filter((q) => tOf(q) <= tOf(p));
          rows.push([
            ss.name,
            ss.city || "",
            ss.work_date,
            p.recorded_at ? String(p.recorded_at).slice(11, 16) : "",
            p.address || EB_ADDR_CACHE.get(key5(p)) || `${Number(p.lat).toFixed(5)}, ${Number(p.lng).toFixed(5)}`,
            trackDistanceKm(upto).toFixed(2),
          ]);
        });
      });
      taskDone();
      if (!rows.length) { alert("No location points in this range."); return; }

      const head = ["Name", "City", "Date", "Time", "Address", "Cumulative KM"];
      const csv = [head, ...rows]
        .map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
        .join("\n");
      const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `attendance-points-${date}-to-${dateTo}.csv`;
      a.click();
    } catch (e) {
      taskDone();
      alert("Export failed: " + (e && e.message ? e.message : e));
    }
  };

  /* map modal for one session — Login/In-Between/Logout markers + travel points panel */
  /* Two different things, and mixing them up is what made a full day look empty.
     allPoints is everything the phone sent. routePoints is the subset the
     kilometres are measured from: standing in one place produces dozens of
     fixes that wander a few metres, and counting those would invent distance,
     so they are left out of the measurement.
     The timeline and the count of what was recorded belong to allPoints. Built
     from routePoints instead, a day spent in one office showed thirty-odd rows
     out of four hundred and then warned about gaps that never happened. */
  const [allPoints, setAllPoints] = useState([]);
  const [routePoints, setRoutePoints] = useState([]);
  /* A point a minute is too dense to read, so the timeline shows one every five
     minutes — the kilometres still come from every point. */
  const timelinePoints = useMemo(() => {
    const out = [];
    let lastT = 0;
    (allPoints || []).forEach((p, i) => {
      const t = p.recorded_at ? new Date(String(p.recorded_at).replace(" ", "T")).getTime() : i * 60000;
      if (i === 0 || i === allPoints.length - 1 || !lastT || t - lastT >= 5 * 60 * 1000) {
        out.push(p);
        lastT = t;
      }
    });
    return out;
  }, [allPoints]);
  /* single source of truth for distance — same formula used for per-point AND total,
     so the last point's cumulative always equals "Total KM Traveled" */
  /* running total up to a point — same filtering as the day's total */
  const cumKmAt = (pts, upto) => trackDistanceKm((pts || []).slice(0, Math.max(0, upto) + 1));
  /* How far they had travelled by the time of a given stop. The stop comes from
     everything the phone sent, while the distance is measured from the smaller
     set, so the two are matched on the clock rather than by position in a list. */
  const tsOf = (p) => (p && p.recorded_at ? Date.parse(String(p.recorded_at).replace(" ", "T")) : 0);
  const cumKmUpTo = (pts, stop) => {
    const t = tsOf(stop);
    if (!t) return 0;
    const upto = (pts || []).filter((q) => tsOf(q) <= t);
    return trackDistanceKm(upto);
  };

  const [roadKm, setRoadKm] = useState(null);
  useEffect(() => {
    let dead = false;
    setRoadKm(null);
    if (routePoints.length > 1) {
      const filtered = trackDistanceKm(routePoints);
      roadKmFromPoints(routePoints)
        .then((k) => { if (!dead && k && filtered > 0.3 && k <= filtered * 1.6) setRoadKm(k); })
        .catch(() => {});
    }
    return () => { dead = true; };
  }, [routePoints]);
  const totalKm = roadKm != null ? roadKm : (routePoints.length ? cumKmAt(routePoints, routePoints.length - 1) : 0);
  const [ptAddr, setPtAddr] = useState({});
  /* The timeline waits until its addresses are in, then appears complete.

     Rows that fill in one at a time make a report hard to read — this is the
     panel, not a phone, and it is read as a whole. What was slow about it was
     never the waiting itself but how much was being looked up: see the note on
     the key above. With answers found once per place rather than once per
     reading, the wait is short and what lands is the finished timeline. */
  const [addrReady, setAddrReady] = useState(true);
  /* reverse-geocode each timeline point to a full address (cached by lat,lng) */
  useEffect(() => {
    let stop = false;
    const resolved = [];
    /* What still has to be looked up, worked out before anything is fetched.

       Every point used to go through the loop whether or not it needed an
       answer, and the loop paused between batches, so a day whose addresses
       were all found and stored weeks ago still sat on "Finding address…" for
       ten seconds before showing anything. Now a day that is already resolved
       appears the moment it is opened.

       Answers found earlier in this browser are reused as well: they were held
       in screen state alone, so closing the day and opening it again looked up
       the same places from scratch. */
    const needKey = (p) => ebAddrKey(p.lat, p.lng);
    const shown = timelinePoints.slice(0, 150);
    const seed = {};
    shown.forEach((p) => {
      const k = needKey(p);
      if (!ptAddr[k] && EB_ADDR_CACHE.get(k)) seed[k] = EB_ADDR_CACHE.get(k);
    });
    if (Object.keys(seed).length) setPtAddr((m) => ({ ...seed, ...m }));
    const wanted = (p) => {
      const k = needKey(p);
      if (ptAddr[k] || seed[k]) return false;
      const stored = p.address || "";
      /* "Mumbai, Maharashtra" is a city-level answer, not an address. Anything
         this short gets looked up again so every row reads the same way. */
      const looksCoarse = !stored
        || stored.split(",").length <= 3
        || (/zone \d|ward|district|suburban/i.test(stored) && stored.split(",").length <= 4);
      return !(stored && !looksCoarse);
    };
    const queue = shown.filter(wanted);
    if (!queue.length) { setAddrReady(true); return () => { stop = true; }; }
    setAddrReady(false);
    (async () => {
      const BATCH = 6;
      for (let bi = 0; bi < queue.length; bi += BATCH) {
        if (stop) break;
        await Promise.all(queue.slice(bi, bi + BATCH).map(async (p) => {
        if (stop) return;
        const key = needKey(p);
        let full = "";
        /* 1) Nominatim — has real street/road/society detail */
        try {
          const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${p.lat}&lon=${p.lng}&zoom=18&addressdetails=1&namedetails=1`, { headers: { "Accept-Language": "en" } });
          if (r.ok) {
            const j = await r.json();
            const a = j.address || {};
            if (a && Object.keys(a).length) {
              const place = a.amenity || a.building || a.shop || a.office || a.hospital || a.school || a.college || "";
              const road = [a.house_number, a.road || a.pedestrian || a.footway].filter(Boolean).join(" ");
              const locality = [a.neighbourhood, a.suburb, a.quarter, a.residential, a.city_district].filter((x, i, arr) => x && arr.indexOf(x) === i);
              const parts = [place, road, ...locality, a.village, a.town, a.city, a.county, a.state_district, a.state]
                .filter((x, i, arr) => x && arr.indexOf(x) === i);
              full = (parts.join(", ") + (a.postcode ? ", " + a.postcode : "")).trim();
              /* the full display line is the same shape everywhere in the country */
              const disp = j.display_name ? j.display_name.replace(/,\s*India\s*$/, "") : "";
              if (disp) full = disp;
              /* where no street is mapped the answer is only district names, so
                 add the nearest named feature in front of it */
              const hasStreet = a.road || a.pedestrian || a.neighbourhood || a.suburb || a.building || a.amenity;
              if (!hasStreet) {
                try {
                  const rp = await fetch(`https://photon.komoot.io/reverse?lat=${p.lat}&lon=${p.lng}&limit=1`);
                  if (rp.ok) {
                    const jp = await rp.json();
                    const pr = (jp.features && jp.features[0] && jp.features[0].properties) || {};
                    const near = [pr.name, pr.street, pr.district].filter((x, i, arr) => x && arr.indexOf(x) === i).join(", ");
                    if (near && !full.toLowerCase().includes(near.toLowerCase())) full = near + ", " + full;
                  }
                } catch {}
              }
            }
          }
        } catch {}
        /* 2) fallback: BigDataCloud (coarser but never blocked) */
        if (!full) {
          try {
            const r2 = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${p.lat}&longitude=${p.lng}&localityLanguage=en`);
            const j2 = await r2.json();
            const parts = [j2.locality, j2.city && j2.city !== j2.locality ? j2.city : "", j2.principalSubdivision, j2.postcode].filter(Boolean);
            full = parts.join(", ").trim();
          } catch {}
        }
        if (full && !stop) {
          setPtAddr((m) => ({ ...m, [key]: full }));
          /* kept twice over: in this browser, so re-opening the day is instant,
             and on the server, so nobody else looks this place up either */
          EB_ADDR_CACHE.set(key, full);
          ebAddrPersist();
          resolved.push({ lat: p.lat, lng: p.lng, address: full });
        }
        }));
        await new Promise((res) => setTimeout(res, 400));   // be polite to Nominatim between batches
      }
      if (!stop) setAddrReady(true);
      if (resolved.length) { try { await api.attSaveAddress(resolved); } catch {} }
    })();
    return () => { stop = true; };
  }, [timelinePoints]);
  /* The file carries the stops the timeline shows, not every raw reading —
     a day is a thousand points but only fifty-odd places. */
  const exportStops = useMemo(
    () => timelinePoints.map((p) => ({
      ...p,
      address: p.address || ptAddr[ebAddrKey(p.lat, p.lng)] || EB_ADDR_CACHE.get(ebAddrKey(p.lat, p.lng)) || "",
    })),
    [timelinePoints, ptAddr]
  );
  const [custVisits, setCustVisits] = useState([]);
  useEffect(() => {
    if (!viewSess || !mapRef.current) return;
    setRoutePoints([]);
    setAllPoints([]);
    /* the route is painted on one canvas rather than as hundreds of page
       elements, so dragging a long day around stays smooth */
    const m = L.map(mapRef.current, { attributionControl: true, preferCanvas: true }).setView([20.59, 78.96], 5);
    m.attributionControl.setPrefix("Gonti");
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "© GK", maxZoom: 19, keepBuffer: 4, updateWhenIdle: true, updateWhenZooming: false,
    }).addTo(m);
    mapObj.current = m;
    const pinIcon = (color, label) => L.divIcon({
      className: "route-pin",
      html: `<div style="background:${color};width:26px;height:26px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);box-shadow:0 3px 8px rgba(0,0,0,.4);display:grid;place-items:center;border:2px solid #fff"><span style="transform:rotate(45deg);color:#fff;font-size:10px;font-weight:800">${label}</span></div>`,
      iconSize: [26, 26], iconAnchor: [13, 26],
    });
    /* kick off a server-side address fill for any points missing one (non-blocking,
       a few at a time) so PDF/Excel and future opens have addresses ready */
    try { api.attGeocode(viewSess.id).catch(() => {}); } catch {}
    api.attTrack(viewSess.id).then((d) => {
      /* Put the day back in the order it happened. Positions held on a phone
         with no signal reach the server later than the ones taken after them,
         and read in arrival order the route doubles back on itself and the
         distance is counted more than once. */
      if (d && Array.isArray(d.points)) {
        const tAt = (p) => (p && p.recorded_at ? Date.parse(String(p.recorded_at).replace(" ", "T")) : 0);
        d.points = d.points.slice().sort((a, b) => tAt(a) - tAt(b));
      }
      /* show ALL uploaded points — don't drop weak-accuracy ones (phones often report
         ±60-100m indoors, and dropping them made the admin timeline look empty) */
      /* Draw from the same points the kilometres are measured from. A stray fix
         used to pull the line off to another district and back — that was the
         second line on the map. */
      setAllPoints(d.points || []);
      const raw = cleanTrack(d.points || []);
      setRoutePoints(raw);
      const pts = raw.map((p) => [Number(p.lat), Number(p.lng)]);
      if (pts.length) {
        if (pts.length > 1) {
          const poly = L.polyline(pts, { color: "#e8422e", weight: 4, opacity: 0.85 }).addTo(m);
          /* straight hops first so the day is visible at once, then put the line
             on the roads as each stretch comes back (see lib/roadline.js) */
          snapToRoads(pts, (line) => poly.setLatLngs(line));
        }
        L.marker(pts[0], { icon: pinIcon("#20bf6b", "S") }).addTo(m).bindPopup("Start");
        const running = String(viewSess.status || "").toUpperCase() === "RUNNING" || !viewSess.end_time;
        if (pts.length > 1 || !running) {
          L.marker(pts[pts.length - 1], { icon: pinIcon(running ? "#2f6fed" : "#e8422e", running ? "L" : "E") })
            .addTo(m).bindPopup(running ? "Live location" : "End");
        }
        m.fitBounds(pts, { padding: [40, 40], maxZoom: 17 });
      }
    }).catch(() => {});

    /* CUSTOMER VISIT POINTS (violet "In Between") — sales person aa roju add chesina
       customers (follow-up locations) route meeda violet markers ga. */
    api.list("followup").then((d) => {
      const visits = (d.records || [])
        .filter((r) => (r.created_by_name === viewSess.name) &&
          (String(r.created_at || "").slice(0, 10) === String(viewSess.work_date).slice(0, 10)))
        .map((r) => r.data || r)
        .filter((v) => v.lat && v.lng);
      setCustVisits(visits);
      visits.forEach((v, i) => {
        L.marker([Number(v.lat), Number(v.lng)], { icon: pinIcon("#8b5cf6", i + 1) }).addTo(m)
          .bindPopup(`<b>${v.partyName || v.customer || "Customer"}</b><br>${v.address || ""}`);
      });
    }).catch(() => {});
    setTimeout(() => m.invalidateSize(), 100);
    return () => { m.remove(); mapObj.current = null; };
  }, [viewSess]);

  const sel = { padding: "9px 12px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: "#fff" };

  return (
    <>
      <PageHead
        crumb="SFA / Attendance"
        title="Attendance Report"
        actions={<>
          <button className="btn btn-soft" onClick={exportCsv}><FileText size={14} /> Export</button>
          <button className="btn btn-primary" disabled={!!weekBusy} onClick={exportWeek}
            title="Every point of the chosen dates, with its full address">
            <FileText size={14} /> {weekBusy ? `Preparing ${weekBusy}…` : "Week Export"}
          </button>
        </>}
      />

      <div style={{ display: "flex", gap: 10, marginBottom: 16, flexWrap: "wrap" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--muted)" }}>From</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={sel} />
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--muted)" }}>To</span>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} style={sel} />
          <button className="btn" style={{ background: "#22a45d", color: "#fff", borderColor: "transparent", marginLeft: 4 }} onClick={loadData}>{loading ? "Loading…" : "Show"}</button>
        </span>
        {/* #7 — Zone → State → HOD → User, cascading (same order in every module) */}
        <select value={zone} onChange={(e) => { setZone(e.target.value); setStateF(""); setHodF(""); setUser(""); }} style={sel}>
          <option value="">All Zones</option>
          {zones.map((z) => <option key={z}>{z}</option>)}
        </select>
        <select value={stateF} onChange={(e) => { setStateF(e.target.value); setHodF(""); setUser(""); }} style={sel}>
          <option value="">All States</option>
          {states.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select value={hodF} onChange={(e) => { setHodF(e.target.value); setUser(""); }} style={sel}>
          <option value="">All HOD</option>
          {hods.map((h) => <option key={h}>{h}</option>)}
        </select>
        <select value={user} onChange={(e) => setUser(e.target.value)} style={sel}>
          <option value="">All Users</option>
          {users.map((u) => <option key={u}>{u}</option>)}
        </select>
        <select value={gpsF} onChange={(e) => setGpsF(e.target.value)} style={sel}>
          <option value="">All GPS Status</option>
          <option>Live</option><option>GPS Off</option><option>Completed</option>
        </select>
        <select value={statusF} onChange={(e) => setStatusF(e.target.value)} style={sel}>
          <option value="">All Status</option>
          <option>In Progress</option><option>Completed</option><option>Absent</option>
        </select>
        {shown && !loading && (
          <button
            disabled={!kmReady}
            onClick={() => { if (kmReady) setDistF((v) => v === "lt5" ? "" : "lt5"); }}
            title={kmReady ? "Click to show only trips below 5 KM" : `Measuring distances… ${kmPct}%`}
            style={{ position: "relative", overflow: "hidden", padding: "9px 16px", borderRadius: 9, border: "1px solid " + (distF === "lt5" ? "#1b3a8f" : "#d7dcef"), background: distF === "lt5" ? "#1b3a8f" : "#fff", color: distF === "lt5" ? "#fff" : (kmReady ? "#1b3a8f" : "#8a93ad"), fontWeight: 700, fontSize: 12.5, cursor: kmReady ? "pointer" : "progress", minWidth: 170 }}>
            <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: kmPct + "%", background: kmReady ? "rgba(34,164,93,.22)" : "rgba(27,58,143,.14)", transition: "width .5s ease", pointerEvents: "none" }} />
            <span style={{ position: "relative" }}>{distF === "lt5" ? "✓ Below 5 KM" : kmReady ? "Show Below 5 KM" : `Measuring… ${kmPct}%`}</span>
          </button>
        )}
      </div>

      {!shown ? <div style={{ padding: 50, textAlign: "center", color: "var(--muted)" }}>Select date range and filters, then click <b>Show</b> to load attendance.</div>
      : loading ? <div style={{ padding: 16 }}><SkeletonList rows={11} fill /></div>
      : filtered.length === 0 ? <div style={{ padding: 40, textAlign: "center", color: "var(--muted)" }}>No attendance found for the selected filters.</div>
      : (
        <div className="table-wrap"><table className="grid">
          <thead><tr><th>Date</th><th>Zone</th><th>State</th><th>City</th><th>HOD</th><th>Emp Code</th><th>Emp Name</th><th>Type</th><th>Area</th><th>Login Time</th><th>Logout Time</th><th>Distance</th><th>Reading In</th><th>Reading Out</th><th>GPS Status</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            {filtered.slice((page - 1) * PAGE, page * PAGE).map((s) => (
              <tr key={s.id} style={s.marked_absent ? { background: "#fff5f5" } : undefined}>
                <td>{s.work_date}</td>
                <td>{s.zone || "—"}</td>
                <td>{s.state || "—"}</td>
                <td>{s.city || "—"}</td>
                <td>{s.manager || "—"}</td>
                <td>{s.code || "—"}</td>
                <td style={{ fontWeight: 700 }}>{s.name}</td>
                <td><span style={{ fontWeight: 700, fontSize: 12 }}>{s.visit_type || "Local"}{s.transport ? ` · ${s.transport}` : ""}</span></td>
                <td>{s.visit_name || "—"}</td>
                <td>{rawTime(s.start_time) || "—"}</td>
                <td>
                  {rawTime(s.end_time) || "Running"}
                  {Number(s.system_logout) === 1 && (
                    <div style={{ fontSize: 10.5, fontWeight: 800, color: "#c0392b" }}>System Logout</div>
                  )}
                </td>
                <td>{fmtKm(liveKm[s.id] != null ? liveKm[s.id] : (Number(s.distance_km) || 0))}</td>
                <td>{s.start_reading ? <img src={s.start_reading} alt="Reading In" onClick={() => setPhotoView({ url: s.start_reading, label: "Reading In (Odometer)" })} style={thumb} /> : <span style={{ color: "var(--muted)" }}>—</span>}</td>
                <td>{s.end_reading ? <img src={s.end_reading} alt="Reading Out" onClick={() => setPhotoView({ url: s.end_reading, label: "Reading Out (Odometer)" })} style={thumb} /> : <span style={{ color: "var(--muted)" }}>—</span>}</td>
                <td>
                  {(() => {
                    /* prefer the instant gps_on flag the phone pushes the moment location
                       is toggled; fall back to app_status if the flag isn't set yet */
                    const isRunning = String(s.status || "").toUpperCase() === "RUNNING" || !s.end_time;
                    let on;
                    if (s.gps_on != null && s.gps_on !== "") on = (Number(s.gps_on) === 1) && isRunning;
                    else on = s.app_status === "Live";
                    const closed = !on && isRunning;
                    return (
                      <span title={on ? "GPS ON (live)" : closed ? "GPS OFF" : "Completed"} style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-start", gap: 2 }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span style={{
                          width: 34, height: 19, borderRadius: 12, background: on ? "#20bf6b" : "#cbd2e0",
                          position: "relative", display: "inline-block", transition: "background .2s",
                        }}>
                          <span style={{
                            position: "absolute", top: 2, left: on ? 17 : 2, width: 15, height: 15, borderRadius: "50%",
                            background: "#fff", transition: "left .2s", boxShadow: "0 1px 3px rgba(0,0,0,.3)",
                          }} />
                        </span>
                        <span style={{ fontSize: 10.5, fontWeight: 800, color: on ? "#1f7a44" : "#8a93a8" }}>{on ? "ON" : "OFF"}</span>
                      </span>
                      {/* what the phone reported — Net Off, Notifications Off, etc. */}
                      {!on && s.gps_note ? (
                        <span style={{ fontSize: 9.5, fontWeight: 800, color: "#c0392b", whiteSpace: "nowrap" }}>{s.gps_note}</span>
                      ) : null}
                      </span>
                    );
                  })()}
                </td>
                <td>{s.marked_absent ? <Pill status="Absent" /> : <Pill status={s.status === "DONE" ? "Completed" : "In Progress"} />}</td>
                <td>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button className="btn btn-primary" style={{ padding: "5px 10px", fontSize: 12, whiteSpace: "nowrap" }} onClick={() => setViewSess(s)}>View Timeline</button>
                    {s.marked_absent
                      ? <button className="btn" style={{ padding: "5px 10px", fontSize: 12, background: "#e2f8f1", color: "#00b894" }} onClick={() => unmarkAbsent(s)}>Un-absent</button>
                      : <button className="btn btn-danger" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => setAbsentFor(s)}>Absent</button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {/* ten rows at a time — a full day for every person used to render at once */}
      {shown && !loading && filtered.length > PAGE && (() => {
        const pages = Math.ceil(filtered.length / PAGE);
        const from = (page - 1) * PAGE + 1;
        const to = Math.min(page * PAGE, filtered.length);
        const pb = (on) => ({ minWidth: 34, padding: "6px 10px", borderRadius: 8, fontSize: 12.5, fontWeight: 700, cursor: "pointer",
          border: "1px solid " + (on ? "#2b6fb8" : "#d7dcef"), background: on ? "#2b6fb8" : "#fff", color: on ? "#fff" : "#1f3a68" });
        const nums = [];
        for (let i = Math.max(1, page - 2); i <= Math.min(pages, page + 2); i++) nums.push(i);
        return (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
            <div style={{ fontSize: 12.5, color: "var(--muted)", fontWeight: 600 }}>
              Showing {from}–{to} of {filtered.length}
            </div>
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              <button style={pb(false)} disabled={page === 1} onClick={() => setPage(1)}>«</button>
              <button style={pb(false)} disabled={page === 1} onClick={() => setPage((p2) => Math.max(1, p2 - 1))}>‹ Prev</button>
              {nums.map((n) => <button key={n} style={pb(n === page)} onClick={() => setPage(n)}>{n}</button>)}
              <button style={pb(false)} disabled={page === pages} onClick={() => setPage((p2) => Math.min(pages, p2 + 1))}>Next ›</button>
              <button style={pb(false)} disabled={page === pages} onClick={() => setPage(pages)}>»</button>
            </div>
          </div>
        );
      })()}

      {viewSess && (
        <div className="modal-mask" onClick={() => setViewSess(null)}>
          <div className="modal" style={{ maxWidth: 720, width: "94%" }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>{viewSess.name} — route ({totalKm.toFixed(2)} km)</h3>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="btn btn-soft" style={{ padding: "6px 11px", fontSize: 12 }} onClick={() => downloadSessionExcel(viewSess, exportStops, custVisits)}>⬇ Excel</button>
                <button className="btn btn-pink" style={{ padding: "6px 11px", fontSize: 12 }} onClick={() => downloadSessionPdf(viewSess, custVisits, exportStops)}>⬇ PDF</button>
                <button className="btn btn-ghost" onClick={() => setViewSess(null)}><X size={14} /></button>
              </div>
            </div>
            {(viewSess.start_address || viewSess.end_address) && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10, fontSize: 12 }}>
                {viewSess.start_address && <div style={{ background: "#eef4ff", borderRadius: 9, padding: "8px 10px" }}><b>Start:</b> {viewSess.start_address}</div>}
                {viewSess.end_address && <div style={{ background: "#f3fbf6", borderRadius: 9, padding: "8px 10px" }}><b>End:</b> {viewSess.end_address}</div>}
              </div>
            )}
            {(viewSess.start_reading || viewSess.end_reading) && (
              <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
                {[["Start reading", viewSess.start_reading], ["End reading", viewSess.end_reading]]
                  .filter(([, u]) => u)
                  .map(([label, u]) => (
                    <div key={label} onClick={() => window.dispatchEvent(new CustomEvent("crm-lightbox", { detail: u }))} style={{ textAlign: "center", fontSize: 10.5, color: "var(--muted)", cursor: "pointer" }}>
                      <img src={u} alt={label} style={{ width: 84, height: 84, objectFit: "cover", borderRadius: 10, border: "1px solid #dfe4f0", display: "block", marginBottom: 3 }} />
                      {label}
                    </div>
                  ))}
              </div>
            )}
            <div style={{ display: "grid", gridTemplateColumns: "1.6fr 1fr", gap: 12 }}>
              <div ref={mapRef} style={{ height: 440, width: "100%", borderRadius: 12, overflow: "hidden" }} />
              <div style={{ height: 440, overflowY: "auto", background: "#f8f9ff", borderRadius: 12, padding: "10px 12px" }}>
                <div style={{ fontWeight: 800, fontSize: 12.5, color: "#8b5cf6", marginBottom: 8 }}>Customer Visits ({custVisits.length})</div>
                {custVisits.length === 0 && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 12 }}>No customer visits recorded this day.</div>}
                {custVisits.map((v, i) => (
                  <div key={i} style={{ borderLeft: "3px solid #8b5cf6", background: "#fff", borderRadius: 8, padding: "8px 10px", marginBottom: 7, boxShadow: "var(--shadow)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                      <span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}>
                        <span style={{ fontSize: 11, fontWeight: 800, color: "#8b5cf6", background: "#f1ebff", padding: "1px 7px", borderRadius: 6 }}>Visit {i + 1}</span>
                        {/* new customer vs a revisit, so a day's visits read at a glance */}
                        {v.revisit
                          ? <span style={{ fontSize: 10, fontWeight: 800, color: "#8854d0", background: "#efe7fb", padding: "1px 7px", borderRadius: 6 }}>Revisit</span>
                          : <span style={{ fontSize: 10, fontWeight: 800, color: "#1f7a44", background: "#e4f7ea", padding: "1px 7px", borderRadius: 6 }}>New</span>}
                      </span>
                      <span style={{ fontSize: 11, fontWeight: 700 }}>{v.partyName || v.customer || "Customer"}</span>
                    </div>
                    {v.address && <div style={{ fontSize: 11.5, color: "var(--ink)", marginBottom: 2 }}>{v.address}</div>}
                    {(v.type || v.category) && <div style={{ fontSize: 10.5, color: "var(--muted)" }}>{v.category || ""} {v.type ? "· " + v.type : ""}</div>}
                  </div>
                ))}
                <div style={{ fontWeight: 800, fontSize: 12.5, color: "var(--muted)", margin: "14px 0 8px" }}>Timeline ({timelinePoints.length} stops · {allPoints.length} points recorded)</div>
                {/* The timeline shows INSTANTLY now — no full-screen wait. Each
                   stop shows its server address (or a placeholder) at once, and
                   the finer address fills in underneath without blocking. */}
                {!addrReady && (
                  <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 11.5, fontWeight: 700, color: "var(--muted)", background: "#eef2ff", borderRadius: 8, padding: "6px 10px", marginBottom: 8 }}>
                    <div className="eb-spin" style={{ width: 13, height: 13 }} /> Addresses updating in background…
                  </div>
                )}
                {(() => {
                  return timelinePoints.slice(0, 150).map((p, i) => {
                  const cum = cumKmUpTo(routePoints, p);
                  const running = String(viewSess.status || "").toUpperCase() === "RUNNING" || !viewSess.end_time;
                  const isLast = i === timelinePoints.length - 1;
                  /* a closed day that the server ended at 11:55 PM reads "System
                     Logout" on its last row instead of a plain "End" */
                  const sysOut = isLast && !running && Number(viewSess?.system_logout) === 1;
                  const label = i === 0 ? "Start" : (isLast ? (running ? "Live" : (sysOut ? "End · last point" : "End")) : "Point " + (i + 1));
                  /* more than 20 minutes with nothing recorded before this stop */
                  const prev = i > 0 ? timelinePoints[i - 1] : null;
                  const tOf = (x) => (x && x.recorded_at ? Date.parse(String(x.recorded_at).replace(" ", "T")) : 0);
                  const gapMin = prev ? Math.round((tOf(p) - tOf(prev)) / 60000) : 0;
                  const geoAddr = ptAddr[ebAddrKey(p.lat, p.lng)] || EB_ADDR_CACHE.get(ebAddrKey(p.lat, p.lng));
                  const addr = geoAddr || p.address;
                  return (
                  <div key={i}>
                  {gapMin > 20 && (
                    <div style={{ background: "#fff7e6", border: "1px dashed #ffc069", color: "#ad6800", borderRadius: 8, padding: "6px 10px", marginBottom: 6, fontSize: 11.5, fontWeight: 700 }}>
                      ⚠️ No location recorded for {gapMin >= 60 ? `${Math.floor(gapMin / 60)} h ${gapMin % 60} min` : `${gapMin} min`}
                      — the distance for this stretch is a straight line and may be lower than the real trip
                    </div>
                  )}
                  <div style={{ borderLeft: `3px solid ${i === 0 ? "#20bf6b" : (isLast && !running) ? "#e8422e" : isLast ? "#2f6fed" : "#c5cae0"}`, background: "#fff", borderRadius: 8, padding: "7px 10px", marginBottom: 6, boxShadow: "var(--shadow)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 11, fontWeight: 800, color: i === 0 ? "#20bf6b" : (isLast && !running) ? "#e8422e" : isLast ? "#2f6fed" : "var(--muted)" }}>{label}</span>
                      <span style={{ fontSize: 11, fontWeight: 800, color: "var(--accent)" }}>{cum.toFixed(2)} km</span>
                    </div>
                    <div style={{ fontSize: 13, color: "var(--ink)", marginTop: 3, fontWeight: 600, lineHeight: 1.4 }}>{addr || "Finding address…"}</div>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 3, display: "flex", gap: 12, flexWrap: "wrap" }}>
                      {(() => {
                        /* real battery level, coloured once it gets low */
                        const b = p.battery != null ? Number(p.battery) : null;
                        const bc = b == null ? "var(--muted)" : b <= 15 ? "#c0392b" : b <= 30 ? "#e08600" : "#1f7a44";
                        return <span style={{ color: bc, fontWeight: 800 }}>🔋 {b == null ? "NA" : b + "%"}</span>;
                      })()}
                      {(() => {
                        /* green when the phone had network at this point, red when it didn't */
                        const on = p.online === 1 || p.online === true;
                        const off = p.online === 0 || p.online === false;
                        if (!on && !off) return <span style={{ color: "var(--muted)" }}>📶 NA</span>;
                        return (
                          <span style={{ color: on ? "#1f7a44" : "#c0392b", fontWeight: 800, display: "inline-flex", alignItems: "center", gap: 5 }}>
                            <span style={{ width: 9, height: 9, borderRadius: 9, background: on ? "#1f9d55" : "#e5484d", display: "inline-block" }} />
                            {on ? "Online" : "Offline"}
                          </span>
                        );
                      })()}
                      <span>🕐 {p.recorded_at ? String(p.recorded_at).slice(11, 16) : ""}</span>
                    </div>
                    <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2 }}>📍 {Number(p.lat).toFixed(5)}, {Number(p.lng).toFixed(5)}</div>
                  </div>
                  {/* the server closed this day automatically — show when */}
                  {sysOut && (
                    <div style={{ borderLeft: "3px solid #c0392b", background: "#fdecec", borderRadius: 8, padding: "7px 10px", marginBottom: 6 }}>
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <span style={{ fontSize: 11, fontWeight: 800, color: "#c0392b" }}>System Logout</span>
                      </div>
                      <div style={{ fontSize: 12, marginTop: 3, color: "#7a2020" }}>
                        Attendance was closed automatically · 🕐 {viewSess?.end_time ? String(viewSess.end_time).slice(11, 16) : "23:55"}
                      </div>
                      <div style={{ fontSize: 10.5, color: "#a04040", marginTop: 2 }}>
                        Last location was recorded at {p.recorded_at ? String(p.recorded_at).slice(11, 16) : "—"}
                      </div>
                    </div>
                  )}
                  </div>
                  );
                });
                })()}
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12, flexWrap: "wrap", gap: 10 }}>
              <div style={{ display: "flex", gap: 16, fontSize: 12.5, fontWeight: 700 }}>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 16, height: 16, borderRadius: 4, background: "#20bf6b" }} /> Login</span>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 16, height: 16, borderRadius: 4, background: "#8b5cf6" }} /> Customer Visit</span>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 16, height: 16, borderRadius: 4, background: "#e8422e" }} /> Logout</span>
              </div>
              <div style={{ fontWeight: 800, fontSize: 15, color: "var(--navy)" }}>Total KM Traveled: <span style={{ color: "var(--accent)" }}>{totalKm.toFixed(2)}</span></div>
            </div>
          </div>
        </div>
      )}

      {photoView && (
        <div className="modal-mask" onClick={() => setPhotoView(null)} style={{ zIndex: 300 }}>
          <div className="modal" style={{ maxWidth: 480, textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>{photoView.label}</h3>
              <button className="btn btn-ghost" onClick={() => setPhotoView(null)}><X size={16} /></button>
            </div>
            <img src={photoView.url} alt={photoView.label} style={{ width: "100%", borderRadius: 12 }} />
          </div>
        </div>
      )}

      {absentFor && (
        <AbsentModal session={absentFor} onClose={() => setAbsentFor(null)} onSave={(remark) => markAbsent(absentFor, remark)} />
      )}
    </>
  );
}

function AbsentModal({ session, onClose, onSave }) {
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="modal-mask" onClick={onClose} style={{ zIndex: 300 }}>
      <div className="modal" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Mark Absent — {session.name}</h3>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>
        <p style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 12 }}>
          This marks the person absent for {session.work_date} even though they logged in. They will get a notification with your remark.
        </p>
        <label style={{ fontSize: 12.5, fontWeight: 700 }}>Remark (required)</label>
        <textarea rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="e.g. Did not visit market, wasted time near office…"
          style={{ width: "100%", padding: "10px", borderRadius: 10, border: "1px solid var(--line)", marginTop: 6, marginBottom: 14 }} />
        <button className="btn btn-danger" style={{ width: "100%" }} disabled={!remark.trim() || busy}
          onClick={async () => { setBusy(true); await onSave(remark.trim()); setBusy(false); }}>
          {busy ? "Marking…" : "Mark Absent & Notify"}
        </button>
      </div>
    </div>
  );
}
