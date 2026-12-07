import { useEffect, useMemo, useState } from "react";
import { SkeletonRows } from "../components/Loaders.jsx";
import { CalendarDays, Download, RefreshCw } from "lucide-react";
import { api } from "../lib/api.js";
import { visibleUsers } from "../lib/scope.js";

/* ---------------------------------------------------------------------------
   Attendance Sheet — mee Excel sheet laga month grid.
   Codes: P = Local · T = Tour (Ex/Outstation) · WFH = Work From Home
          L = Leave · HO = Holiday · S = Sunday/Weekly off · A = Marked Absent · blank = Absent
--------------------------------------------------------------------------- */

const CODE_STYLE = {
  P:   { bg: "#e8f7ee", color: "#1f7a44" },
  T:   { bg: "#eef1ff", color: "#3949ab" },
  WFH: { bg: "#fff7e0", color: "#9a7500" },
  L:   { bg: "#fdecec", color: "#c03636" },
  HO:  { bg: "#e0f0ff", color: "#1565c0" },
  A:   { bg: "#fdecec", color: "#c03636" },
  S:   { bg: "#f1f3f8", color: "#8a93a8" },
};

export default function AttendanceSheet() {
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
  const [zoneF, setZoneF] = useState("All Zones");
  const [stateF, setStateF] = useState("All States");   // #7 — cascade State step
  const [hodF, setHodF] = useState("All HOD");
  const [userF, setUserF] = useState("All Users");
  const [dFrom, setDFrom] = useState("");
  const [dTo, setDTo] = useState("");
  const [showInactive, setShowInactive] = useState(false);   // include resigned/inactive employees
  const [users, setUsers] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [leaves, setLeaves] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [busy, setBusy] = useState(false);

  const [Y, M] = month.split("-").map(Number);
  const daysInMonth = new Date(Y, M, 0).getDate();
  const from = `${month}-01`;
  const to = `${month}-${String(daysInMonth).padStart(2, "0")}`;

  const [shown, setShown] = useState(false);
  const load = () => {
    setShown(true);
    setBusy(true);
    /* Holidays live in their own state-wise table (the Master Holiday screen
       writes there through holidays.php), NOT in the records module this sheet
       used to read — which is empty, so no holiday ever showed. They are read
       from the same place the Master screen does, and matched to each person
       by their state below. */
    Promise.all([api.listUsers(), api.attList(from, to), api.list("leave", false), api.holidaysAll().catch(() => ({ holidays: [] }))])
      .then(([u, a, l, h]) => {
        /* keep inactive too; the Include-inactive toggle decides who is shown */
        setUsers(visibleUsers(u.users || [])
          .filter((x) => !/^admin$/i.test(String(x.role || "").trim())));
        setSessions(a.sessions || []);
        setLeaves((l.records || []).map((r) => r.data));
        setHolidays(h.holidays || []);
      })
      .catch(() => { setUsers([]); })
      .finally(() => setBusy(false));
  };

  /* date -> the holidays on it this month, each with the state (and city, if
     the holiday is for one city only) it applies to. A holiday counts for a
     person when its state is one of theirs and — if it names a city — that
     city is theirs too. A row with no state at all is treated as company-wide. */
  const holidaysByDate = useMemo(() => {
    const low = (x) => String(x || "").trim().toLowerCase();
    const m = {};
    holidays.forEach((h) => {
      const d = String(h.date || h.from || "").slice(0, 10);
      if (!d || !d.startsWith(month)) return;
      (m[d] = m[d] || []).push({ state: low(h.state), city: low(h.city) });
    });
    return m;
  }, [holidays, month]);

  /* does any holiday on this date reach this person */
  const isHolidayFor = (u, dateStr) => {
    const list = holidaysByDate[dateStr];
    if (!list || !list.length) return false;
    const low = (x) => String(x || "").trim().toLowerCase();
    const mine = [u.state, ...String(u.states || "").split(",")].map(low).filter(Boolean);
    const myCity = low(u.city);
    return list.some((h) => {
      if (!h.state) return true;                       // company-wide holiday
      if (!mine.includes(h.state)) return false;       // not my state
      return !h.city || h.city === myCity;             // city-specific must match
    });
  };

  /* user_id + date -> session */
  const sessMap = useMemo(() => {
    const m = {};
    sessions.forEach((s) => { m[`${s.user_id}|${s.work_date}`] = s; });
    return m;
  }, [sessions]);

  /* user name/code -> approved leave dates */
  const leaveMap = useMemo(() => {
    const m = {};
    leaves.forEach((l) => {
      if ((l.status || "").toLowerCase() !== "approved") return;
      const who = l.createdBy || l.appliedBy || l.user || "";
      const a = new Date(l.from), b = new Date(l.to || l.from);
      for (let d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) {
        const key = `${who}|${d.toISOString().slice(0, 10)}`;
        m[key] = true;
      }
    });
    return m;
  }, [leaves]);

  const todayStr = new Date().toLocaleDateString("en-CA");   // YYYY-MM-DD, local
  const codeFor = (u, dateStr, dow) => {
    const s = sessMap[`${u.id}|${dateStr}`];
    if (s) {
      if (s.marked_absent) return "A";              // admin/HOD marked absent
      const vt = (s.visit_type || "").toLowerCase();
      if (vt === "wfh") return "WFH";
      if (vt === "exstation" || vt === "outstation") return "T";
      return "P";
    }
    if (leaveMap[`${u.name}|${dateStr}`] || leaveMap[`${u.code}|${dateStr}`]) return "L";
    if (isHolidayFor(u, dateStr)) return "HO";
    const off = (u.weekly_off || "Sunday").slice(0, 3).toLowerCase();
    const dayName = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][dow];
    if (dayName === off) return "S";
    /* #19 — a past working day with no session, no leave and no holiday is an
       absence (auto-absent). Today and future days stay blank. */
    if (dateStr < todayStr) return "A";
    return "";
  };

  /* #7 — Zone → State → HOD → User cascade: each list narrowed by the one above */
  const low = (x) => String(x || "").trim().toLowerCase();
  const baseUsers = useMemo(() => (showInactive ? (users || []) : (users || []).filter((u) => Number(u.status) !== 0)), [users, showInactive]);
  const inZone = useMemo(() => (zoneF !== "All Zones" ? baseUsers.filter((u) => u.zone === zoneF) : baseUsers), [baseUsers, zoneF]);
  const inState = useMemo(() => (stateF !== "All States" ? inZone.filter((u) => [u.state, ...String(u.states || "").split(",")].map(low).includes(low(stateF))) : inZone), [inZone, stateF]);
  const inHod = useMemo(() => (hodF !== "All HOD" ? inState.filter((u) => u.manager === hodF) : inState), [inState, hodF]);
  const zones = useMemo(() => ["All Zones", ...[...new Set(baseUsers.map((u) => u.zone).filter(Boolean))].sort()], [baseUsers]);
  const states = useMemo(() => ["All States", ...[...new Set(inZone.flatMap((u) => [u.state, ...String(u.states || "").split(",")]).map((x) => String(x || "").trim()).filter(Boolean))].sort()], [inZone]);
  const hods = useMemo(() => ["All HOD", ...[...new Set(inState.map((u) => u.manager).filter(Boolean))].sort()], [inState]);
  const userNames = useMemo(() => ["All Users", ...inHod.map((u) => u.name).sort()], [inHod]);

  /* From/To range: month lopala day columns limit */
  const dayRange = useMemo(() => {
    let a = 1, b = daysInMonth;
    if (dFrom && dFrom.startsWith(month)) a = Number(dFrom.slice(8, 10));
    if (dTo && dTo.startsWith(month)) b = Number(dTo.slice(8, 10));
    return [Math.min(a, b), Math.max(a, b)];
  }, [dFrom, dTo, month, daysInMonth]);

  const grid = useMemo(() => {
    if (!users) return null;
    let filtered = baseUsers;
    if (zoneF !== "All Zones") filtered = filtered.filter((u) => u.zone === zoneF);
    if (stateF !== "All States") filtered = filtered.filter((u) => [u.state, ...String(u.states || "").split(",")].map(low).includes(low(stateF)));
    if (hodF !== "All HOD") filtered = filtered.filter((u) => u.manager === hodF);
    if (userF !== "All Users") filtered = filtered.filter((u) => u.name === userF);
    return filtered.map((u) => {
      const cells = [];
      let p = 0, t = 0, wfh = 0, l = 0, ho = 0, s = 0, a = 0;
      for (let d = 1; d <= daysInMonth; d++) {
        const dateStr = `${month}-${String(d).padStart(2, "0")}`;
        const dow = new Date(Y, M - 1, d).getDay();
        const c = codeFor(u, dateStr, dow);
        if (c === "P") p++; if (c === "T") t++; if (c === "WFH") wfh++; if (c === "L") l++;
        if (c === "HO") ho++; if (c === "S") s++; if (c === "A") a++;
        cells.push(c);
      }
      return { u, cells, totals: { p, t, wfh, l, ho, s, a, present: p + t + wfh, total: p + t + wfh + l + ho + s } };
    });
  }, [users, baseUsers, sessMap, leaveMap, holidaysByDate, month, zoneF, stateF, hodF, userF]);

  const exportCsv = () => {
    if (!grid) return;
    const head = ["Name", "Code", "HOD", "Zone", "State", ...Array.from({ length: daysInMonth }, (_, i) => i + 1), "Local", "Tour", "Leave", "Holiday", "Sunday", "Absent", "Total"];
    const rows = grid.map(({ u, cells, totals }) =>
      [u.name, u.code || "", u.manager || "", u.zone || "", u.state || "", ...cells, totals.p, totals.t, totals.l, totals.ho, totals.s, totals.a, totals.total]);
    const csv = [head, ...rows].map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = `attendance-${month}.csv`;
    a.click();
  };

  /* Export as a real Excel sheet WITH colours. A plain CSV cannot carry cell
     colour, so we write an HTML table (Excel opens .xls HTML and keeps the
     styles): Leave (L) and Absent (A) come out RED, like the screen grid. */
  const exportExcel = () => {
    if (!grid) return;
    const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
    const esc = (x) => String(x == null ? "" : x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const thS = 'style="background:#1f2d5a;color:#fff;border:1px solid #c9d2e3;padding:4px 6px;font-weight:bold;text-align:center"';
    const tdS = 'border:1px solid #c9d2e3;padding:3px 6px';
    const headCells = ["Name", "Code", "HOD", "Zone", "State", ...days, "Local", "Tour", "Leave", "Holiday", "Sunday", "Absent", "Total"]
      .map((h) => `<th ${thS}>${esc(h)}</th>`).join("");
    const bodyRows = grid.map(({ u, cells, totals }) => {
      const fixed = [u.name, u.code || "", u.manager || "", u.zone || "", u.state || ""]
        .map((x) => `<td style="${tdS}">${esc(x)}</td>`).join("");
      const dayCells = cells.map((c) => {
        const st = CODE_STYLE[c];
        const col = st ? `background:${st.bg};color:${st.color};font-weight:bold;` : "";
        return `<td style="${tdS};text-align:center;${col}">${esc(c)}</td>`;
      }).join("");
      const tot = [totals.p, totals.t, totals.l, totals.ho, totals.s, totals.a, totals.total]
        .map((x) => `<td style="${tdS};text-align:center">${esc(x)}</td>`).join("");
      return `<tr>${fixed}${dayCells}${tot}</tr>`;
    }).join("");
    const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head>`
      + `<body><table border="1"><thead><tr>${headCells}</tr></thead><tbody>${bodyRows}</tbody></table></body></html>`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "application/vnd.ms-excel" }));
    a.download = `attendance-${month}.xls`;
    a.click();
  };

  const dayHead = Array.from({ length: dayRange[1] - dayRange[0] + 1 }, (_, i) => {
    const d = dayRange[0] + i;
    const dow = new Date(Y, M - 1, d).getDay();
    return { d, w: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][dow], sun: dow === 0 };
  });

  return (
    <div style={{ padding: "0 4px 40px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <div>
          <div style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>SFA</div>
          <h2 style={{ fontFamily: "Bricolage Grotesque", fontSize: 22, fontWeight: 800, margin: "2px 0 0", display: "flex", alignItems: "center", gap: 8 }}>
            <CalendarDays size={20} /> Attendance Sheet
          </h2>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} style={selS} />
          <button className="btn" style={{ background: "#22a45d", color: "#fff", borderColor: "transparent" }} onClick={load} disabled={busy}>{busy ? "Loading…" : "Show"}</button>
          <input type="date" value={dFrom} onChange={(e) => setDFrom(e.target.value)} title="From date" style={selS} />
          <input type="date" value={dTo} onChange={(e) => setDTo(e.target.value)} title="To date" style={selS} />
          {/* #7 — Zone → State → HOD → User cascade */}
          <select value={zoneF} onChange={(e) => { setZoneF(e.target.value); setStateF("All States"); setHodF("All HOD"); setUserF("All Users"); }} style={selS}>{zones.map((z) => <option key={z}>{z}</option>)}</select>
          <select value={stateF} onChange={(e) => { setStateF(e.target.value); setHodF("All HOD"); setUserF("All Users"); }} style={selS}>{states.map((z) => <option key={z}>{z}</option>)}</select>
          <select value={hodF} onChange={(e) => { setHodF(e.target.value); setUserF("All Users"); }} style={selS}>{hods.map((c) => <option key={c}>{c}</option>)}</select>
          <select value={userF} onChange={(e) => setUserF(e.target.value)} style={selS}>{userNames.map((n) => <option key={n}>{n}</option>)}</select>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700, color: "var(--ink)", cursor: "pointer" }}>
            <input type="checkbox" checked={showInactive} onChange={(e) => { setShowInactive(e.target.checked); setStateF("All States"); setHodF("All HOD"); setUserF("All Users"); }} />
            Include inactive
          </label>
          <button className="btn btn-ghost" onClick={load} disabled={busy} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <RefreshCw size={14} className={busy ? "spin" : ""} /> Refresh
          </button>
          <button className="btn" onClick={exportCsv} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <Download size={14} /> CSV
          </button>
          <button className="btn btn-primary" onClick={exportExcel} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <Download size={14} /> Export Excel
          </button>
        </div>
      </div>

      {/* legend */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {Object.entries({ P: "Local", T: "Tour", L: "Leave", HO: "Holiday", S: "Weekly Off" }).map(([k, label]) => (
          <span key={k} style={{ fontSize: 11.5, fontWeight: 700, padding: "4px 10px", borderRadius: 8, background: CODE_STYLE[k].bg, color: CODE_STYLE[k].color }}>
            {k} — {label}
          </span>
        ))}
      </div>

      {!shown ? (
        <div style={{ background: "#fff", borderRadius: 14, boxShadow: "var(--shadow)", padding: 50, textAlign: "center", color: "var(--muted)" }}>
          Select month and filters, then click <b>Show</b> to load the attendance sheet.
        </div>
      ) : (
      <div style={{ background: "#fff", borderRadius: 14, boxShadow: "var(--shadow)", overflow: "hidden" }}>
        <div style={{ overflowX: "auto", maxHeight: "70vh", overflowY: "auto" }}>
          <table style={{ borderCollapse: "collapse", fontSize: 11.5, minWidth: 900 }}>
            <thead style={{ position: "sticky", top: 0, zIndex: 5 }}>
              <tr style={{ background: "#f4f6fc" }}>
                <th style={{ ...th, position: "sticky", left: 0, background: "#f4f6fc", zIndex: 6, minWidth: 160, textAlign: "left" }}>User</th>
                {dayHead.map((d) => (
                  <th key={d.d} style={{ ...th, minWidth: 30, background: d.sun ? "#e9edf6" : "#f4f6fc" }}>
                    <div>{d.d}</div><div style={{ fontSize: 9, color: "#8a93a8" }}>{d.w}</div>
                  </th>
                ))}
                {["P", "T", "L", "HO", "S", "A"].map((k) => <th key={k} style={{ ...th, background: CODE_STYLE[k].bg, color: CODE_STYLE[k].color }}>{k}</th>)}
                <th style={{ ...th, background: "#2a3260", color: "#fff" }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {grid === null ? (
                <SkeletonRows cols={daysInMonth + 9} rows={8} />
              ) : grid.length === 0 ? (
                <tr><td colSpan={daysInMonth + 9} style={{ padding: 30, textAlign: "center", color: "var(--muted)" }}>No users</td></tr>
              ) : grid.map(({ u, cells, totals }) => (
                <tr key={u.id} style={{ borderTop: "1px solid #eef1f8" }}>
                  <td style={{ padding: "7px 12px", fontWeight: 700, position: "sticky", left: 0, background: "#fff", whiteSpace: "nowrap", zIndex: 2 }}>
                    {u.name}
                    <div style={{ fontSize: 9.5, color: "var(--muted)", fontWeight: 600 }}>{[u.code, u.city].filter(Boolean).join(" · ")}</div>
                  </td>
                  {cells.slice(dayRange[0] - 1, dayRange[1]).map((c, i) => (
                    <td key={i} style={{
                      padding: "6px 3px", textAlign: "center", fontWeight: 800, fontSize: 10.5,
                      background: c ? CODE_STYLE[c].bg : (dayHead[i].sun ? "#fafbfd" : "#fff"),
                      color: c ? CODE_STYLE[c].color : "#c3cad8",
                    }}>{c || "·"}</td>
                  ))}
                  <td style={tot}>{totals.p}</td>
                  <td style={tot}>{totals.t}</td>
                  <td style={tot}>{totals.l}</td>
                  <td style={tot}>{totals.ho}</td>
                  <td style={tot}>{totals.s}</td>
                  <td style={{ ...tot, color: "#c03636" }}>{totals.a}</td>
                  <td style={{ ...tot, fontWeight: 900, background: "#eef1ff" }}>{totals.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </div>
  );
}

const selS = { padding: "8px 10px", borderRadius: 10, border: "1px solid var(--line)", fontSize: 12.5, background: "#fff" };
const th = { padding: "7px 5px", fontWeight: 800, fontSize: 10.5, color: "#4a5578", textAlign: "center", whiteSpace: "nowrap" };
const tot = { padding: "6px 8px", textAlign: "center", fontWeight: 800, fontSize: 11 };
