import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SkeletonList } from "../components/Loaders.jsx";
import { PageHead, StatCard, ToolButtons } from "../components/ui.jsx";
import { api, auth } from "../lib/api.js";
import { buildExpensePdf } from "../lib/expensePdf.js";
import { scopeRows, visibleUsers } from "../lib/scope.js";
import { HEADER_COLS, LINE_COLS, NUMATCARD_START, depoKey, headerRow, lineRows, downloadSheet, LOCATION, FIXED, SERIES, setSeriesOverride } from "../lib/sapExport.js";
import { usePager, Pager } from "../components/Pager.jsx";
import { canDelete } from "../lib/perms.js";
import { isPanelAdmin } from "../lib/scope.js";

/* Admin Expense — submitted statements with full format + bills, approve / reject.
   Photos/PDF open in the shared CRM lightbox (crm-lightbox event), not external links. */
const openLightbox = (url) => window.dispatchEvent(new CustomEvent("crm-lightbox", { detail: url }));

export default function ExpenseApprovals() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("Submitted");
  const [view, setView] = useState(null);
  const [users, setUsers] = useState([]);
  const [fZone, setFZone] = useState("");   // #7 — cascade Zone step
  const [fPerson, setFPerson] = useState("");
  const [fHod, setFHod] = useState("");
  const [fState, setFState] = useState("");
  const [applied, setApplied] = useState(null);
  const EXP_COLS = ["Employee", "Emp Code", "Period", "Entries", "Amount", "Submitted", "Status"];
  const [hiddenCols, setHiddenCols] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem("exp_hidden_cols") || "[]")); } catch { return new Set(); } });
  const [cfgOpen, setCfgOpen] = useState(false);
  const toggleCol = (c) => setHiddenCols((s) => { const n = new Set(s); n.has(c) ? n.delete(c) : n.add(c); localStorage.setItem("exp_hidden_cols", JSON.stringify([...n])); return n; });
  /* SAP push: in-app flow (no browser popups) + live progress */
  const [sapConfirm, setSapConfirm] = useState(null);  // { ids } awaiting confirm
  const [sapProg, setSapProg] = useState(null);        // { done, total } while pushing
  const [sapResult, setSapResult] = useState(null);    // { ok, skipped, bad[] } summary
  const [banner, setBanner] = useState("");            // in-app message (no browser alerts)
  useEffect(() => { if (banner) { const t = setTimeout(() => setBanner(""), 4000); return () => clearTimeout(t); } }, [banner]);
  const colVisible = (c) => !hiddenCols.has(c);
  const applyShow = () => setApplied({ zone: fZone, person: fPerson, hod: fHod, state: fState });
  /* #7 — a row's person -> their user record, for the Zone match */
  const zoneOk = (r, zone) => {
    if (!zone) return true;
    const nm = String(r.user || r._by || "").trim().toLowerCase();
    const u = (users || []).find((x) => String(x.name || "").trim().toLowerCase() === nm);
    return !!u && String(u.zone || "").trim().toLowerCase() === zone.trim().toLowerCase();
  };
  const [picked, setPicked] = useState(new Set());
  const [areaState, setAreaState] = useState({});
  const [refMaster, setRefMaster] = useState(null);   // { depo: lastUsed }
  const [refOpen, setRefOpen] = useState(false);
  const [seriesMaster, setSeriesMaster] = useState(null);  // { depo: series } — admin editable (yearly)
  const [seriesOpen, setSeriesOpen] = useState(false);
  const [working, setWorking] = useState(false);

  /* area name -> state, for the cost centre of each line */
  useEffect(() => {
    api.areasAll().then((d) => {
      const m = {};
      (d.areas || []).forEach(([n, st]) => { if (n) m[String(n).trim().toLowerCase()] = st; });
      setAreaState(m);
    }).catch(() => {});
  }, []);
  /* last Customer ref number used per depot (Accounts can edit it) */
  const loadRefMaster = async () => {
    try {
      const d = await api.settingsList();
      const row = (d.settings || []).find((x) => x.skey === "sap_numatcard");
      const saved = row ? JSON.parse(row.svalue || "{}") : {};
      const m = { ...NUMATCARD_START, ...saved };
      setRefMaster(m);
      return m;
    } catch { setRefMaster({ ...NUMATCARD_START }); return { ...NUMATCARD_START }; }
  };
  useEffect(() => { loadRefMaster(); }, []);
  const saveRefMaster = (m) => api.settingsSave("sap_numatcard", JSON.stringify(m), "SAP Customer ref number (last used per depot)");

  /* per-depot SAP numbering Series (changes once a year) — admin editable; the
     saved map overrides the built-in defaults for every header built after. */
  const loadSeriesMaster = async () => {
    try {
      const d = await api.settingsList();
      const row = (d.settings || []).find((x) => x.skey === "sap_series");
      const saved = row ? JSON.parse(row.svalue || "{}") : {};
      const m = { ...SERIES, ...saved };
      setSeriesMaster(m);
      setSeriesOverride(m);
      return m;
    } catch { setSeriesMaster({ ...SERIES }); setSeriesOverride({ ...SERIES }); return { ...SERIES }; }
  };
  useEffect(() => { loadSeriesMaster(); }, []);
  const saveSeriesMaster = (m) => api.settingsSave("sap_series", JSON.stringify(m), "SAP numbering Series per depot (yearly)");

  const userOf = (r) => users.find((u) => u.name === (r.user || r.createdBy || r._by)) || {};
  /* working-days left (Sundays NOT counted) to the 15-day submit→SAP window */
  const submitDaysLeft = (r) => {
    if (!r.submittedAt || r.sapDocEntry) return null;
    const s = String(r.submittedAt);
    let from = null;
    const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) from = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    else { const d = new Date(s); if (!isNaN(d.getTime())) from = d; }
    if (!from) return null;
    from.setHours(0, 0, 0, 0);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let elapsed = 0; const cur = new Date(from);
    while (cur < today) { cur.setDate(cur.getDate() + 1); if (cur.getDay() !== 0) elapsed++; }
    return 15 - elapsed;
  };
  const togglePick = (id) => setPicked((x) => { const n = new Set(x); n.has(id) ? n.delete(id) : n.add(id); return n; });

  /* Approved -> Coordination To Accounts */
  const moveToCoordination = async (ids) => {
    if (!ids.length) return;
    if (!window.confirm(`Move ${ids.length} statement(s) to Coordination To Accounts?`)) return;
    setWorking(true);
    for (const id of ids) {
      const r = rows.find((x) => x._id === id); if (!r) continue;
      try { await api.update("expense", id, { ...r, status: "Coordination", coordinationAt: new Date().toISOString() }); } catch {}
    }
    setPicked(new Set()); setWorking(false); load();
  };

  /* Coordination -> Uploaders. The day this happens is the SAP Tax Date, and
     each statement gets the next Customer ref number of its depot. */
  const sendToUploader = async (ids) => {
    if (!ids.length) return;
    if (!window.confirm(`Send ${ids.length} statement(s) to Accounts (Uploaders)?`)) return;
    setWorking(true);
    const m = { ...(await loadRefMaster()) };
    const now = new Date().toISOString();
    for (const id of ids) {
      const r = rows.find((x) => x._id === id); if (!r) continue;
      const dk = depoKey(r.depo || userOf(r).depo);
      let ref = r.sapRefNo;
      if (!ref && dk) { ref = (Number(m[dk]) || 0) + 1; m[dk] = ref; }
      /* Work the SAP values out now and keep them on the record, so the SAP
         button sends exactly what the two uploader files contain. */
      const u = userOf(r);
      const hv = headerRow({ ...r, sentToAccountsAt: now, sapRefNo: ref ?? "" }, u, new Date(), ref ?? "");
      const sapHeader = {
        series: hv[1], bplId: hv[4], docDate: hv[5], docDueDate: hv[6], taxDate: hv[7],
        cardCode: hv[8], numAtCard: hv[9], currency: hv[10], rate: hv[11],
        comments: hv[12], controlAccount: hv[13],
      };
      const sapLines = lineRows(r, areaState, u.state).map((l) => ({
        description: l[2], accountCode: l[3], lineTotal: l[4], taxCode: l[5],
        locationCode: l[6], wtLiable: l[7], currency: l[8], costingCode: l[9],
      }));
      try {
        await api.update("expense", id, {
          ...r, status: "Uploader", sentToAccountsAt: now, sapRefNo: ref ?? "",
          sapHeader, sapLines,
        });
      } catch {}
    }
    try { await saveRefMaster(m); } catch {}
    setRefMaster(m);
    setPicked(new Set()); setWorking(false); load();
  };

  /* the header uploader as a PDF, for filing with Accounts */
  const summaryPdf = async (list2) => {
    if (!list2.length) return;
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
    const pageW = 297, mL = 8;
    const from = list2.map((r) => r.periodFrom).filter(Boolean).sort()[0] || "";
    const to = list2.map((r) => r.periodTo).filter(Boolean).sort().slice(-1)[0] || "";
    pdf.setFont(undefined, "bold"); pdf.setFontSize(12);
    pdf.text("EXPENSE UPLOADER — SUMMARY", pageW / 2, 12, { align: "center" });
    pdf.setFontSize(9); pdf.setFont(undefined, "normal");
    pdf.text(`Period : ${from} to ${to}`, pageW / 2, 18, { align: "center" });

    const cols = HEADER_COLS[0].map((h, i) => ({ t: h, w: i === 12 ? 62 : (i === 0 || i === 3 ? 14 : 17) }));
    const totalW = cols.reduce((a, c) => a + c.w, 0);
    const sx = Math.max(mL, (pageW - totalW) / 2);
    let y = 24;
    const rowAt = (yy, h) => { let x = sx; pdf.rect(sx, yy, totalW, h); cols.forEach((c) => { pdf.line(x, yy, x, yy + h); x += c.w; }); pdf.line(x, yy, x, yy + h); };
    const head = () => {
      pdf.setFont(undefined, "bold"); pdf.setFontSize(6.2);
      rowAt(y, 7); let x = sx;
      cols.forEach((c) => { pdf.text(pdf.splitTextToSize(c.t, c.w - 2), x + c.w / 2, y + 3, { align: "center" }); x += c.w; });
      y += 7; pdf.setFont(undefined, "normal"); pdf.setFontSize(6.4);
    };
    head();
    const today = new Date();
    list2.forEach((r) => {
      const vals = headerRow(r, userOf(r), today).map((v) => String(v ?? ""));
      const wrapped = cols.map((c, i) => pdf.splitTextToSize(vals[i], c.w - 2));
      const h = Math.max(6, 2.2 + Math.max(...wrapped.map((w) => w.length)) * 2.6);
      if (y + h > 200) { pdf.addPage(); y = 14; head(); }
      rowAt(y, h);
      let x = sx;
      cols.forEach((c, i) => { pdf.text(wrapped[i], x + 1, y + 3.4); x += c.w; });
      y += h;
    });
    pdf.save(`Expense-Uploader-Summary-${from || ""}-to-${to || ""}.pdf`);
  };

  /* Create the SAP invoice straight from here — the same values as the files.
     In-app confirm → one-at-a-time push with live "x / n" progress → in-app
     result summary. No browser popups. */
  const pushSap = (ids) => {
    if (!ids.length) { setBanner("Select at least one statement."); return; }
    setSapConfirm({ ids });
  };
  const runSap = async () => {
    const ids = (sapConfirm && sapConfirm.ids) || [];
    setSapConfirm(null);
    if (!ids.length) return;
    setWorking(true);
    setSapProg({ done: 0, total: ids.length });
    const ok = [], skipped = [], bad = [];
    for (let i = 0; i < ids.length; i++) {
      try {
        const r = await api.sapPush(ids[i]);
        const res = (r.results || [])[0] || {};
        if (res.success) ok.push(res);
        else if (res.skipped) skipped.push(res);
        else bad.push({ id: ids[i], error: res.error || "SAP rejected the document" });
      } catch (e) { bad.push({ id: ids[i], error: e.message }); }
      setSapProg({ done: i + 1, total: ids.length });
    }
    setSapProg(null);
    setSapResult({ ok: ok.length, skipped: skipped.length, bad });
    setWorking(false);
    setPicked(new Set());
    load();
  };

  const downloadHeader = async (list2) => {
    if (!list2.length) { alert("Select at least one statement"); return; }
    const today = new Date();
    const rowsOut = list2.map((r) => headerRow(r, userOf(r), today));
    await downloadSheet(`SAP-Header-${today.toISOString().slice(0, 10)}.xlsx`, HEADER_COLS, rowsOut);
  };
  const downloadLines = async (r) => {
    const u = userOf(r);
    const out = lineRows(r, areaState, u.state);
    if (!out.length) { alert("No approved lines in this statement."); return; }
    const safe = String(r.user || "person").replace(/[^a-z0-9]+/gi, "-");
    await downloadSheet(`SAP-Lines-${safe}-${(r.periodTo || "").slice(0, 7)}.xlsx`, LINE_COLS, out);
  };

  const load = () => {
    setLoading(true);
    /* every page, not just the newest 500: a statement is created when it is
       prepared and only updated on submit, so an older one fell out of view */
    api.listAll("expense")
      .then((d) => setRows((d.records || []).map((r) => ({ _id: r.id, ...r.data, _by: r.created_by_name, _at: r.created_at }))))
      .catch(() => {})
      .finally(() => setLoading(false));
  };
  useEffect(load, []);
  useEffect(() => { api.listUsers().then((d) => setUsers((d.users || []).filter((u) => u.status == 1))).catch(() => {}); }, []);

  /* show every statement that was built (isFormat) AND any expense that reached
     a processing status, even if its isFormat flag never got set — that is how
     submitted ones were going missing from the admin. No further filtering: if a
     person entered a statement incompletely, it still shows here as-is so the
     office can see it and follow up with them directly. */
  const statements = scopeRows(
    rows.filter((r) => r.isFormat || ["Submitted", "Approved", "Coordination", "Uploader", "Rejected", "Reject"].includes(r.status)),
    users, ["user", "createdBy", "createdByName"]);
  /* Approving an expense, moving it to accounts, pushing it to SAP — that is
     the office team's work. A field manager reading this screen needs to see
     what has been sent in and what has been cleared, and nothing else: the
     later stages were visible to them, which reads as an invitation to act on
     a statement that is not theirs to act on. */
  const fullAccess = isPanelAdmin();
  const tabs = fullAccess
    ? ["Submitted", "Approved", "Coordination To Accounts", "Uploaders", "Rejected", "Not Submitted"]
    : ["Submitted", "Approved"];
  /* a tab that is no longer offered must not stay selected */
  useEffect(() => { if (!tabs.includes(tab)) setTab(tabs[0]); /* eslint-disable-next-line */ }, [fullAccess]);
  /* data appears only after the user clicks Show */
  const list = !applied ? [] : statements.filter((r) => {
    let ok = false;
    if (tab === "Submitted") ok = r.status === "Submitted";
    /* statements a person BUILT on the phone but has not yet submitted — so the
       office can see who has entered expenses and still owes a submit */
    else if (tab === "Not Submitted") ok = !["Submitted", "Approved", "Coordination", "Uploader", "Rejected", "Reject"].includes(r.status);
    else if (tab === "Approved") ok = r.status === "Approved";
    else if (tab === "Coordination To Accounts") ok = r.status === "Coordination";
    else if (tab === "Uploaders") ok = r.status === "Uploader";
    else if (tab === "Rejected") ok = r.status === "Rejected" || r.status === "Reject";
    if (!ok) return false;
    if (applied) {
      if (applied.zone && !zoneOk(r, applied.zone)) return false;
      if (applied.person && !((r.user || r._by || "").toLowerCase().includes(applied.person.toLowerCase()))) return false;
      if (applied.state && !((r.location || "").toLowerCase().includes(applied.state.toLowerCase()))) return false;
      if (applied.hod) {
        const u = users.find((x) => x.name === (r.user || r._by));
        if (!u || !((u.manager || "").toLowerCase().includes(applied.hod.toLowerCase()))) return false;
      }
    }
    return true;
  });
  const pager = usePager(list, 10, tab);

  /* counted from what the filters leave, so the cards agree with the list */
  /* until the filters have been applied with Show, the boxes stand at zero —
     the page is laid out straight away and the figures follow */
  const stats = useMemo(() => {
    if (!applied) return { subN: 0, subAmt: 0, appN: 0, appAmt: 0, allN: 0 };
    const base = applied ? statements.filter((r) => {
      if (applied.zone && !zoneOk(r, applied.zone)) return false;
      if (applied.person && !((r.user || r._by || "").toLowerCase().includes(applied.person.toLowerCase()))) return false;
      if (applied.state && !((r.location || "").toLowerCase().includes(applied.state.toLowerCase()))) return false;
      if (applied.hod) {
        const u = users.find((x) => x.name === (r.user || r._by));
        if (!u || !((u.manager || "").toLowerCase().includes(applied.hod.toLowerCase()))) return false;
      }
      return true;
    }) : statements;
    const sum = (l) => l.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const sub = base.filter((r) => r.status === "Submitted");
    const app = base.filter((r) => ["Approved", "Coordination", "Uploader"].includes(r.status));
    return { subN: sub.length, subAmt: sum(sub), appN: app.length, appAmt: sum(app), allN: base.length };
  }, [statements, applied, users]);

  return (
    <>
      {/* in-app message (replaces browser alerts) */}
      {banner && (
        <div style={{ position: "fixed", top: 16, left: "50%", transform: "translateX(-50%)", zIndex: 9000, background: "#1f2a44", color: "#fff", padding: "10px 18px", borderRadius: 10, fontSize: 13, fontWeight: 700, boxShadow: "0 8px 24px rgba(0,0,0,.25)" }}>{banner}</div>
      )}

      {/* SAP: confirm → progress → result, all in-app */}
      {sapConfirm && (
        <div onClick={() => setSapConfirm(null)} style={{ position: "fixed", inset: 0, zIndex: 9000, background: "rgba(10,15,30,.45)", display: "grid", placeItems: "center", padding: 20 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, padding: 24, maxWidth: 380, width: "100%", boxShadow: "0 24px 60px rgba(0,0,0,.3)", textAlign: "center" }}>
            <div style={{ fontSize: 40 }}>⇪</div>
            <div style={{ fontWeight: 800, fontSize: 17, margin: "8px 0 4px" }}>Create {sapConfirm.ids.length} invoice{sapConfirm.ids.length > 1 ? "s" : ""} in SAP?</div>
            <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 20 }}>This posts the selected statement{sapConfirm.ids.length > 1 ? "s" : ""} to SAP Business One.</div>
            <div style={{ display: "flex", gap: 10 }}>
              <button className="btn" style={{ flex: 1 }} onClick={() => setSapConfirm(null)}>Cancel</button>
              <button className="btn" style={{ flex: 1, background: "#0a6ed1", color: "#fff", borderColor: "transparent", fontWeight: 800 }} onClick={runSap}>Create</button>
            </div>
          </div>
        </div>
      )}
      {sapProg && (
        <div style={{ position: "fixed", inset: 0, zIndex: 9001, background: "rgba(10,15,30,.55)", display: "grid", placeItems: "center", padding: 20 }}>
          <div style={{ background: "#fff", borderRadius: 16, padding: 28, maxWidth: 380, width: "100%", boxShadow: "0 24px 60px rgba(0,0,0,.3)", textAlign: "center" }}>
            <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4 }}>Generating invoices…</div>
            <div style={{ fontSize: 30, fontWeight: 800, color: "#0a6ed1", margin: "6px 0" }}>{sapProg.done} / {sapProg.total}</div>
            <style>{`@keyframes ebIndet { 0%{left:-45%} 100%{left:100%} }`}</style>
            <div style={{ background: "#eef1f8", borderRadius: 999, height: 10, overflow: "hidden", margin: "12px 0 6px", position: "relative" }}>
              {sapProg.done >= sapProg.total ? (
                <div style={{ width: "100%", height: 10, background: "#1f9d55", borderRadius: 999 }} />
              ) : sapProg.total > 1 ? (
                <div style={{ width: `${Math.round((sapProg.done / sapProg.total) * 100)}%`, height: 10, background: "linear-gradient(90deg,#0a6ed1,#3aa0ff)", borderRadius: 999, transition: "width .25s" }} />
              ) : (
                /* single item: an animated moving bar so it never looks stuck at 0 */
                <div style={{ position: "absolute", top: 0, left: 0, height: 10, width: "45%", background: "linear-gradient(90deg,#0a6ed1,#3aa0ff)", borderRadius: 999, animation: "ebIndet 1.1s ease-in-out infinite" }} />
              )}
            </div>
            <div style={{ color: "var(--muted)", fontSize: 12 }}>Please wait — don't close this page.</div>
          </div>
        </div>
      )}
      {sapResult && (
        <div onClick={() => setSapResult(null)} style={{ position: "fixed", inset: 0, zIndex: 9001, background: "rgba(10,15,30,.45)", display: "grid", placeItems: "center", padding: 20 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, padding: 24, maxWidth: 420, width: "100%", boxShadow: "0 24px 60px rgba(0,0,0,.3)" }}>
            <div style={{ textAlign: "center", fontSize: 40 }}>{sapResult.bad.length ? "⚠️" : "✅"}</div>
            <div style={{ fontWeight: 800, fontSize: 17, textAlign: "center", margin: "6px 0 10px" }}>
              {sapResult.ok} invoice{sapResult.ok === 1 ? "" : "s"} created in SAP
            </div>
            {sapResult.skipped > 0 && <div style={{ fontSize: 13, color: "var(--muted)", textAlign: "center", marginBottom: 8 }}>{sapResult.skipped} already in SAP (skipped).</div>}
            {sapResult.bad.length > 0 && (
              <div style={{ background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 10, padding: 12, maxHeight: 220, overflowY: "auto", margin: "8px 0" }}>
                <div style={{ fontWeight: 800, fontSize: 12.5, color: "#b91c1c", marginBottom: 6 }}>Not sent ({sapResult.bad.length}):</div>
                {sapResult.bad.map((x, i) => <div key={i} style={{ fontSize: 12, color: "#7f1d1d", marginBottom: 4 }}>• {x.error}</div>)}
              </div>
            )}
            <button className="btn" style={{ width: "100%", marginTop: 10, background: "#0a6ed1", color: "#fff", borderColor: "transparent", fontWeight: 800 }} onClick={() => setSapResult(null)}>Done</button>
          </div>
        </div>
      )}

      <PageHead crumb="Dashboards / Expense" title="Expense Approvals" actions={
        <ToolButtons module="Expense"
          onRefresh={load}
          refreshing={loading}
          onExport={() => exportExpenseCsv(list)}
          onImport={() => alert("Expense statements are created by staff in the app.")}
          onHeaderConfig={() => setCfgOpen(true)}
          onLogs={() => alert("Logs — expense statements submitted from the field app.")}
          onReport={() => exportExpenseCsv(list)}
        />
      } />

      {/* filters */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end", background: "#fff", borderRadius: 12, padding: "12px 14px", marginBottom: 14, boxShadow: "var(--shadow)" }}>
        {/* #7 — Zone → State → HOD → Sales Person cascade (users-based), same as every module */}
        {(() => {
          const low = (x) => String(x || "").trim().toLowerCase();
          const vu = visibleUsers(users || []);
          const uniq = (a) => [...new Set(a.map((x) => String(x || "").trim()).filter(Boolean))].sort();
          const inZone = fZone ? vu.filter((u) => low(u.zone) === low(fZone)) : vu;
          const inState = fState ? inZone.filter((u) => [u.state, ...String(u.states || "").split(",")].map(low).includes(low(fState))) : inZone;
          const inHod = fHod ? inState.filter((u) => low(u.manager) === low(fHod)) : inState;
          const zones = uniq(vu.map((u) => u.zone));
          const states = uniq(inZone.flatMap((u) => [u.state, ...String(u.states || "").split(",")]));
          const hods = uniq(inState.filter((u) => /hod/i.test(u.role || "")).map((u) => u.name));
          const persons = uniq(inHod.map((u) => u.name));
          return (
            <>
              {zones.length > 0 && <div><label style={fLbl}>Zone</label>
                <select value={fZone} onChange={(e) => { setFZone(e.target.value); setFState(""); setFHod(""); setFPerson(""); }} style={fSel}><option value="">All</option>{zones.map((x) => <option key={x}>{x}</option>)}</select></div>}
              <div><label style={fLbl}>State</label>
                <select value={fState} onChange={(e) => { setFState(e.target.value); setFHod(""); setFPerson(""); }} style={fSel}><option value="">All</option>{states.map((x) => <option key={x}>{x}</option>)}</select></div>
              <div><label style={fLbl}>HOD</label>
                <select value={fHod} onChange={(e) => { setFHod(e.target.value); setFPerson(""); }} style={fSel}><option value="">All</option>{hods.map((x) => <option key={x}>{x}</option>)}</select></div>
              <div><label style={fLbl}>Sales Person</label>
                <select value={fPerson} onChange={(e) => setFPerson(e.target.value)} style={fSel}><option value="">All</option>{persons.map((x) => <option key={x}>{x}</option>)}</select></div>
            </>
          );
        })()}
        <button className="btn btn-primary" onClick={applyShow} style={{ height: 38 }}>Show</button>
        {applied && <button className="btn btn-ghost" onClick={() => { setApplied(null); setFZone(""); setFPerson(""); setFHod(""); setFState(""); }} style={{ height: 38 }}>Clear</button>}
      </div>

      <div className="stat-row">
        <StatCard label="Pending" value={stats.subN} sub={`₹${stats.subAmt.toLocaleString("en-IN")} to review`} color="#2563eb" />
        <StatCard label="Approved" value={stats.appN} sub={`₹${stats.appAmt.toLocaleString("en-IN")}`} color="#0f7a44" />
        <StatCard label="Statements" value={stats.allN} sub="Matching" />
      </div>

      <div style={{ display: "flex", gap: 8, margin: "14px 0" }}>
        {tabs.map((t) => (
          <button key={t} onClick={() => { setTab(t); setPicked(new Set()); }} className="btn" style={{ background: tab === t ? "#2b6fb8" : undefined, color: tab === t ? "#fff" : undefined, borderColor: tab === t ? "transparent" : undefined }}>{t === "Uploaders" ? "Invoices" : t}</button>
        ))}
      </div>

      {/* what can be done with the ticked statements on this tab */}
      {applied && ["Approved", "Coordination To Accounts", "Uploaders"].includes(tab) && list.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
          <span style={{ fontSize: 12.5, color: "var(--muted)", fontWeight: 700 }}>{picked.size} selected</span>
          {tab === "Approved" && (
            <button className="btn btn-primary" disabled={!picked.size || working} onClick={() => moveToCoordination([...picked])}>
              ➜ Move to Coordination To Accounts
            </button>
          )}
          {tab === "Coordination To Accounts" && (
            <button className="btn btn-primary" disabled={!picked.size || working} onClick={() => sendToUploader([...picked])}>
              ➜ Send to Uploader
            </button>
          )}
          {tab === "Uploaders" && (
            <>
              <button className="btn btn-primary" disabled={!picked.size} onClick={() => downloadHeader(list.filter((r) => picked.has(r._id)))}>
                ⬇ Header Uploader (selected)
              </button>
              <button className="btn btn-soft" onClick={() => downloadHeader(list)}>⬇ Header Uploader (all {list.length})</button>
              <button className="btn btn-soft" disabled={!list.length} onClick={() => summaryPdf(picked.size ? list.filter((r) => picked.has(r._id)) : list)}>⬇ Summary PDF</button>
              <button className="btn" style={{ background: "#0a6ed1", color: "#fff", borderColor: "transparent" }}
                disabled={!picked.size || working} onClick={() => pushSap([...picked])}>
                ⇪ SAP (selected)
              </button>
              <button className="btn btn-ghost" onClick={() => setRefOpen(true)}>Customer Ref No. master</button>
              <button className="btn btn-ghost" onClick={() => setSeriesOpen(true)}>Series master</button>
            </>
          )}
          {working && <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Working…</span>}
        </div>
      )}

      <div style={{ background: "#fff", borderRadius: 14, boxShadow: "var(--shadow)", overflow: "hidden" }}>
        {!applied ? <div style={{ padding: 40, textAlign: "center", color: "var(--muted)", fontWeight: 600 }}>Set filters and click <b>Show</b> to view.</div>
        : loading ? <div style={{ padding: 16 }}><SkeletonList rows={11} fill /></div>
        : list.length === 0 ? <div style={{ padding: 40, textAlign: "center", color: "var(--muted)" }}>No {tab.toLowerCase()} statements.</div>
        : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead><tr style={{ background: "#f4f6fc", textAlign: "left" }}>
                {["Approved", "Coordination To Accounts", "Uploaders"].includes(tab) && (
                  <th style={{ padding: "11px 14px" }}>
                    <input type="checkbox" checked={list.length > 0 && list.every((r) => picked.has(r._id))}
                      onChange={(e) => setPicked(e.target.checked ? new Set(list.map((r) => r._id)) : new Set())} />
                  </th>
                )}
                {["Employee", "Emp Code", "Period", "Entries", "Amount", "Submitted", "Status"].filter(colVisible)
                  .concat(tab === "Uploaders" ? ["Depot", "Ref No", "SAP"] : [])
                  .concat(["Action"]).concat(["Submitted", "Approved", "Coordination To Accounts"].includes(tab) ? ["Submit Time"] : []).map((h) => <th key={h} style={{ padding: "11px 14px", fontWeight: 800, fontSize: 12, color: "#4a5578" }}>{h}</th>)}
              </tr></thead>
              <tbody>
                {pager.slice.map((r) => (
                  <tr key={r._id} style={{ borderTop: "1px solid #eef1f8", background: picked.has(r._id) ? "#f2f6ff" : "transparent" }}>
                    {["Approved", "Coordination To Accounts", "Uploaders"].includes(tab) && (
                      <td style={{ padding: "10px 14px" }}><input type="checkbox" checked={picked.has(r._id)} onChange={() => togglePick(r._id)} /></td>
                    )}
                    {colVisible("Employee") && <td style={{ padding: "10px 14px", fontWeight: 700 }}><span onClick={() => setView(r)} style={{ color: "var(--accent)", cursor: "pointer" }}>{r.user || r._by}</span></td>}
                    {colVisible("Emp Code") && <td style={{ padding: "10px 14px" }}>{r.empCode || "—"}</td>}
                    {colVisible("Period") && <td style={{ padding: "10px 14px" }}>{r.periodFrom} → {r.periodTo}</td>}
                    {colVisible("Entries") && <td style={{ padding: "10px 14px" }}>{(r.items || []).length}</td>}
                    {colVisible("Amount") && <td style={{ padding: "10px 14px", fontWeight: 700 }}>₹{(r.amount || 0).toLocaleString("en-IN")}</td>}
                    {colVisible("Submitted") && <td style={{ padding: "10px 14px" }}>{r.submittedAt || "—"}</td>}
                    {colVisible("Status") && <td style={{ padding: "10px 14px" }}><span style={{ fontWeight: 700, color: r.status === "Approved" ? "#0f7a44" : r.status === "Rejected" ? "#c03636" : "#2563eb" }}>{r.status === "Coordination" ? "Coordination" : r.status === "Uploader" ? "With Accounts" : r.status}</span></td>}
                    {tab === "Uploaders" && <td style={{ padding: "10px 14px" }}>{r.depo || userOf(r).depo || "—"}</td>}
                    {tab === "Uploaders" && <td style={{ padding: "10px 14px", fontWeight: 700 }}>{r.sapRefNo || "—"}</td>}
                    {tab === "Uploaders" && (
                      <td style={{ padding: "10px 14px", fontSize: 12 }}>
                        {r.sapDocNum || r.sapDocEntry ? (
                          <span style={{ color: "#0f7a44", fontWeight: 700 }}>
                            In SAP{r.sapDocNum ? ` · ${r.sapDocNum}` : ""}
                            {r.sapPushedBy ? <span style={{ display: "block", fontWeight: 600, fontSize: 10.5, color: "var(--muted)" }}>by {r.sapPushedBy}{r.sapPushedAt ? ` · ${new Date(r.sapPushedAt).toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}</span> : null}
                          </span>
                        ) : r.sapError ? (
                          <span style={{ color: "#c0392b", fontWeight: 700 }} title={r.sapError}>✕ {String(r.sapError).slice(0, 40)}</span>
                        ) : (
                          <span style={{ color: "var(--muted)" }}>Waiting for SAP</span>
                        )}
                      </td>
                    )}
                    <td style={{ padding: "10px 14px", display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button className="btn btn-primary" style={{ padding: "5px 12px" }} onClick={() => setView(r)}>Open</button>
                      {tab === "Approved" && (
                        <button className="btn btn-soft" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => moveToCoordination([r._id])}>➜ Coordination</button>
                      )}
                      {tab === "Coordination To Accounts" && (
                        <>
                          <button className="btn btn-soft" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => buildExpensePdf(r, true, { adminSummary: true }).catch((e) => alert(e.message))}>PDF</button>
                          <button className="btn btn-soft" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => buildExpensePdf(r, false, { adminSummary: true }).catch((e) => alert(e.message))}>PDF + Bills</button>
                          <button className="btn btn-primary" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => sendToUploader([r._id])}>➜ Uploader</button>
                        </>
                      )}
                      {tab === "Uploaders" && (
                        <>
                          <button className="btn btn-soft" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => downloadHeader([r])}>⬇ Header</button>
                          <button className="btn btn-primary" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => downloadLines(r)}>⬇ Lines</button>
                          <button className="btn btn-soft" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => buildExpensePdf(r, true, { adminSummary: true }).catch((e) => alert(e.message))}>PDF</button>
                          <button className="btn" style={{ padding: "5px 10px", fontSize: 12, background: r.sapDocEntry ? "#e7f7ef" : "#0a6ed1", color: r.sapDocEntry ? "#0f7a44" : "#fff", borderColor: "transparent" }}
                            disabled={working || !!r.sapDocEntry} onClick={() => pushSap([r._id])}>
                            {r.sapDocEntry ? `In SAP ${r.sapDocNum || ""}` : "⇪ SAP"}
                          </button>
                        </>
                      )}
                      {/* only for roles the Roles & Permission grid allows to
                          delete Expense — this button used to show for everyone */}
                      {canDelete("Expense") && (
                        <button className="btn btn-danger" style={{ padding: "5px 10px", fontSize: 12 }}
                          onClick={async () => {
                            if (!window.confirm("Delete this expense statement? This cannot be undone.")) return;
                            try { await api.remove("expense", r._id || r.id); load(); } catch (e) { alert(e.message); }
                          }}>Delete</button>
                      )}
                    </td>
                    {["Submitted", "Approved", "Coordination To Accounts"].includes(tab) && (() => {
                      const left = submitDaysLeft(r);
                      if (left == null) return <td style={{ padding: "10px 14px", color: "var(--muted)" }}>—</td>;
                      const txt = left < 0 ? `Overdue ${-left}d` : left === 0 ? "Due today" : `${left} day${left === 1 ? "" : "s"} left`;
                      const col = left < 0 ? "#c0392b" : left <= 2 ? "#e0574a" : left <= 5 ? "#d98324" : "#0f7a44";
                      return <td style={{ padding: "10px 14px", fontWeight: 800, color: col }}>{txt}</td>;
                    })()}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <Pager pager={pager} />

      {cfgOpen && (
        <div className="modal-mask" onClick={() => setCfgOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 340 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Show / Hide Columns</h3>
              <button className="btn btn-ghost" style={{ padding: 4 }} onClick={() => setCfgOpen(false)}>✕</button>
            </div>
            <div style={{ display: "grid", gap: 8 }}>
              {EXP_COLS.map((c) => (
                <label key={c} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13.5, cursor: "pointer" }}>
                  <input type="checkbox" checked={colVisible(c)} onChange={() => toggleCol(c)} style={{ width: 16, height: 16 }} />
                  {c}
                </label>
              ))}
            </div>
            <div style={{ marginTop: 14, fontSize: 11.5, color: "var(--muted)" }}>Your choice is saved on this device.</div>
          </div>
        </div>
      )}

      {refOpen && refMaster && (
        <div className="modal-mask" onClick={() => setRefOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <h3 style={{ marginTop: 0 }}>Customer Ref No. — last used per depot</h3>
            <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 0 }}>
              The next statement sent to Accounts gets this number + 1. Change it only if SAP was updated by hand.
            </p>
            <div style={{ maxHeight: 360, overflowY: "auto", display: "grid", gridTemplateColumns: "1fr 110px", gap: 6, alignItems: "center" }}>
              {Object.keys(refMaster).sort().map((k) => (
                <div key={k} style={{ display: "contents" }}>
                  <span style={{ fontSize: 13, textTransform: "capitalize" }}>{k === "ho" ? "HO" : k}</span>
                  <input type="number" value={refMaster[k]} onChange={(e) => setRefMaster((m) => ({ ...m, [k]: Number(e.target.value) || 0 }))}
                    style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid var(--line)", fontSize: 13 }} />
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              <button className="btn" style={{ flex: 1 }} onClick={() => { setRefOpen(false); loadRefMaster(); }}>Cancel</button>
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={async () => {
                try { await saveRefMaster(refMaster); setRefOpen(false); } catch (e) { alert(e.message); }
              }}>Save</button>
            </div>
          </div>
        </div>
      )}

      {seriesOpen && seriesMaster && (
        <div className="modal-mask" onClick={() => setSeriesOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <h3 style={{ marginTop: 0 }}>SAP numbering Series — per depot</h3>
            <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 0 }}>
              The series each depot's invoices use. These change once a year — update them here when SAP changes them, no code needed.
            </p>
            <div style={{ maxHeight: 360, overflowY: "auto", display: "grid", gridTemplateColumns: "1fr 110px", gap: 6, alignItems: "center" }}>
              {Object.keys(seriesMaster).sort().map((k) => (
                <div key={k} style={{ display: "contents" }}>
                  <span style={{ fontSize: 13, textTransform: "capitalize" }}>{k === "ho" ? "HO" : k}</span>
                  <input type="number" value={seriesMaster[k]} onChange={(e) => setSeriesMaster((m) => ({ ...m, [k]: Number(e.target.value) || 0 }))}
                    style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid var(--line)", fontSize: 13 }} />
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              <button className="btn" style={{ flex: 1 }} onClick={() => { setSeriesOpen(false); loadSeriesMaster(); }}>Cancel</button>
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={async () => {
                try { await saveSeriesMaster(seriesMaster); setSeriesOverride(seriesMaster); setSeriesOpen(false); } catch (e) { setBanner(e.message); }
              }}>Save</button>
            </div>
          </div>
        </div>
      )}

      {view && <ExpenseReview r={view} ownerState={userOf(view).state || ""} onClose={() => setView(null)} onDone={() => { setView(null); load(); }} />}
    </>
  );
}

/* same category + expense-type lists the phone uses, so the admin edit offers
   exactly the same dropdowns (Local was missing, Category & Origin were plain
   text boxes). */
const EXP_CATEGORIES = ["Flight", "Train", "Bus", "Local Transportation / Taxi", "Car Rental", "Fuel / Petrol / Diesel", "Hotel", "Relative Stay", "House Rent", "Food & Meals", "Parking", "Toll Charges", "Car Maintenance", "Bike Maintenance", "Stationery", "Xerox / Photocopy", "Courier", "Phone Recharge", "Business Promotion", "Damage & Customer Claim", "Miscellaneous"];
const EXP_STATIONS = ["Local", "Exstation", "Outstation"];

function ExpenseReview({ r, ownerState, onClose, onDone }) {
  const items = r.items || [];
  const total = items.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const [busy, setBusy] = useState(false);
  /* area list for the Origin-to-Destination dropdown, WITH the A/B/C tier, just
     like the phone form (which shows "Area (A)"). Loaded for the statement
     owner's state so the tiers match; falls back to the plain all-areas list. */
  const [areaNames, setAreaNames] = useState([]);
  useEffect(() => {
    if (ownerState) {
      api.areasByState(ownerState)
        .then((d) => {
          const rows = d.areaRows || (d.areas || []).map((n) => (Array.isArray(n) ? { name: n[0], tier: "A" } : { name: n, tier: "A" }));
          const list = rows.map((a) => `${a.name} (${a.tier || "A"})`).filter(Boolean);
          if (list.length) setAreaNames(list); else throw new Error("empty");
        })
        .catch(() => api.areasAll().then((d) => setAreaNames((d.areas || []).map(([n]) => n).filter(Boolean))).catch(() => {}));
    } else {
      api.areasAll().then((d) => setAreaNames((d.areas || []).map(([n]) => n).filter(Boolean))).catch(() => {});
    }
  }, [ownerState]);
  const [remark, setRemark] = useState("");
  const [attach, setAttach] = useState("");
  /* read-only for anyone who is not the office team: the statement opens, the
     entries and the bills are all there to look at, but nothing can be decided */
  const canDecide = isPanelAdmin();
  /* re-approval mode: turns an already-approved statement back into the full
     approve screen (per-row approved-amount inputs + Approve), so the admin can
     change any amount, not just a single total */
  const [reapprove, setReapprove] = useState(false);
  const [itemApproved, setItemApproved] = useState({});
  const [approvedAmt, setApprovedAmt] = useState(total);
  const [rejectedIdx, setRejectedIdx] = useState(new Set());   // per-entry reject

  const toggleReject = (i) => setRejectedIdx((s) => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; });
  const approvedTotal = items.filter((_, i) => !rejectedIdx.has(i)).reduce((s, x) => s + (Number(x.amount) || 0), 0);

  /* admin-side edit of the submitted entries — users often forget to fill a
     field fully, so the office can correct Date / Origin→Dest / Description /
     KM / Category / Amount here and save it back to the same statement. */
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(items);
  const num = (v) => Number(String(v ?? "").replace(/[^\d.]/g, "")) || 0;
  const startEdit = () => { setDraft(items.map((x) => ({ ...x }))); setEditing(true); };
  const cancelEdit = () => { setEditing(false); setDraft(items); };
  const setCell = (i, k, v) => setDraft((d) => d.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  /* ---- Power BI style per-column filter + sort on the line items ----
     keyed by the ORIGINAL index (_ix) so reject / approve / edit never point at
     the wrong row once the view is sorted or filtered. Only in view mode. */
  const EXP_COLS = ["SI No", "Date", "Ex/Out-station", "Origin to Destination", "Description", "KM", "Category", "Amount", "Approved Amount", "Bill", "Approved By"];
  const NUM_COLS = new Set([0, 5, 7, 8]);
  /* special-approval attachment per entry (bill missing / taken with the head's
     approval): admin attaches the approval document here */
  const [apprDocs, setApprDocs] = useState({});
  const [savingAppr, setSavingAppr] = useState(-1);
  const uploadAppr = async (i, file) => {
    if (!file) return;
    setSavingAppr(i);
    try {
      const u = await api.uploadPhoto(file, "expense");
      const newItems = items.map((it, idx) => (idx === i ? { ...it, specialApprovalDoc: u.url } : it));
      await api.update("expense", r._id, { ...r, items: newItems });
      r.items = newItems;
      setApprDocs((m) => ({ ...m, [i]: u.url }));
    } catch (e) { setRemark(""); alert(e.message); }
    setSavingAppr(-1);
  };
  const [sort, setSort] = useState(null);           // { col, dir }
  const [colFilters, setColFilters] = useState({}); // { col: Set(values) }
  const [pop, setPop] = useState(null);             // open funnel { col, x, y }
  const [psearch, setPsearch] = useState("");
  const colText = (it, c) => {
    switch (c) {
      case 0: return String((it._ix ?? 0) + 1);
      case 1: return it.date || "";
      case 2: return it.station || "";
      case 3: return it.desc || "";
      case 4: return it.description || "";
      case 5: return String(it.km ?? "");
      case 6: return it.category || "";
      case 7: return String(it.amount ?? "");
      case 8: return String(itemApproved[it._ix] ?? it.approvedAmount ?? it.amount ?? "");
      case 9: return it.photo ? "View" : "—";
      case 10: return (apprDocs[it._ix] ?? it.specialApprovalDoc) ? "Attached" : "—";
      default: return "";
    }
  };
  const baseRows = (editing ? draft : items).map((x, ix) => ({ ...x, _ix: ix }));
  const rowsView = useMemo(() => {
    if (editing) return baseRows;
    let out = baseRows.filter((it) => Object.entries(colFilters).every(([c, set]) => !set || set.size === 0 || set.has(colText(it, Number(c)))));
    if (sort) {
      const c = sort.col, dir = sort.dir === "desc" ? -1 : 1;
      out = [...out].sort((a, b) => NUM_COLS.has(c)
        ? ((Number(colText(a, c).replace(/[^\d.-]/g, "")) || 0) - (Number(colText(b, c).replace(/[^\d.-]/g, "")) || 0)) * dir
        : colText(a, c).localeCompare(colText(b, c)) * dir);
    }
    return out;
    // eslint-disable-next-line
  }, [editing, draft, items, colFilters, sort, itemApproved]);
  const toggleSort = (c) => setSort((s) => (s && s.col === c ? (s.dir === "asc" ? { col: c, dir: "desc" } : null) : { col: c, dir: "asc" }));
  const openFunnel = (c, e) => { const rc = e.currentTarget.getBoundingClientRect(); setPsearch(""); setPop({ col: c, x: Math.min(rc.left, window.innerWidth - 240), y: rc.bottom + 4 }); };
  const colVals = (c) => Array.from(new Set(baseRows.map((it) => colText(it, c)))).sort();
  const curSet = pop ? (colFilters[pop.col] || new Set()) : null;
  const toggleVal = (v) => setColFilters((f) => { const s = new Set(f[pop.col] || []); s.has(v) ? s.delete(v) : s.add(v); return { ...f, [pop.col]: s }; });
  const shownTotal = editing ? draft.reduce((s, x) => s + num(x.amount), 0) : total;
  const saveEdit = async () => {
    const clean = draft.map((x) => ({ ...x, amount: num(x.amount), km: String(x.km ?? "").trim() }));
    const sum = clean.reduce((a, b) => a + num(b.amount), 0);
    if (!window.confirm(`Save these changes? New statement total ₹${sum.toLocaleString("en-IN")}`)) return;
    setBusy(true);
    try {
      await api.update("expense", r._id, { ...r, items: clean, amount: sum, editedBy: (auth.user?.name || auth.user?.username || "Admin"), editedAt: new Date().toLocaleString("en-IN") });
      onDone();
    } catch (e) { alert(e.message); setBusy(false); }
  };
  const edInput = { width: "100%", minWidth: 70, padding: "5px 7px", borderRadius: 7, border: "1px solid var(--line)", fontSize: 12, boxSizing: "border-box" };

  const downloadPdf = async () => {
    setBusy(true);
    try { await buildExpensePdf(r, true, { adminSummary: true }); } catch (e) { alert("PDF failed: " + e.message); }
    setBusy(false);
  };
  const downloadPdfBills = async () => {
    setBusy(true);
    try { await buildExpensePdf(r, false, { adminSummary: true }); } catch (e) { alert("PDF failed: " + e.message); }
    setBusy(false);
  };

  const approve = async () => {
    /* save the per-row approved amounts and use their sum as the statement total */
    const newItems = items.map((it, i) => ({
      ...it,
      approvedAmount: rejectedIdx.has(i) ? 0 : Number(itemApproved[i] ?? it.approvedAmount ?? it.amount ?? 0),
    }));
    const sum = newItems.reduce((a, b) => a + (Number(b.approvedAmount) || 0), 0);
    if (!window.confirm(`${reapprove ? "Re-approve" : "Approve"} this statement for ₹${sum.toLocaleString("en-IN")}?`)) return;
    setBusy(true);
    try {
      await api.update("expense", r._id, { ...r, items: newItems, status: "Approved", approvedAmount: sum, reApproved: reapprove || r.reApproved || false, approvedBy: (auth.user?.name || auth.user?.username || "Admin"), approvedAt: new Date().toLocaleString("en-IN"), rejectRemark: "", rejectAttachment: "" });
      try { await api.create("notification", { title: reapprove ? "Expense Re-approved ✓" : "Expense Approved ✓", message: `Your expense statement (₹${sum.toLocaleString("en-IN")}) has been ${reapprove ? "re-approved" : "approved"}.`, to: r.user || r.createdBy || "", forUser: r.createdById, link: "/app/expense", at: new Date().toISOString() }); } catch {}
      onDone();
    } catch (e) { alert(e.message); setBusy(false); }
  };

  const doReject = async () => {
    if (!remark.trim()) { alert("Please enter a reject reason."); return; }
    setBusy(true);
    try {
      const allRejected = rejectedIdx.size === items.length;
      /* flag only the selected entries as rejected; keep the rest as-is */
      const newItems = items.map((it, i) => rejectedIdx.has(i)
        ? { ...it, rejected: true, rejectRemark: remark.trim() }
        : { ...it, rejected: false });
      const rejItems = items.filter((_, i) => rejectedIdx.has(i)).map((it) => it.category + " (₹" + (Number(it.amount) || 0).toLocaleString("en-IN") + ")");
      await api.update("expense", r._id, {
        ...r,
        items: newItems,
        /* any rejected entry → statement goes to Rejected tab so user can fix & resubmit */
        status: "Rejected",
        partialRejected: !allRejected,
        rejectRemark: remark.trim(),
        rejectAttachment: attach || "",
        rejectedList: rejItems,
        approvedTotal,
        rejectedAt: new Date().toLocaleString("en-IN"),
      });
      const msg = allRejected
        ? `Your expense statement was rejected: ${remark.trim()}`
        : `Some entries were rejected (${rejItems.join(", ")}): ${remark.trim()}. Please correct and re-submit those.`;
      try { await api.create("notification", { title: "Expense Rejected", message: msg, forUser: r.createdById, to: r.createdBy || "", link: "/app/expense", at: new Date().toISOString() }); } catch {}
      onDone();
    } catch (e) { alert(e.message); setBusy(false); }
  };

  const uploadAttach = async (file) => {
    if (!file) return;
    try { const u = await api.uploadPhoto(file, "expense"); setAttach(u.url); } catch (e) { alert(e.message); }
  };

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: "min(96vw, 920px)", maxWidth: "96vw", maxHeight: "92vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Expense Statement — {r.user}</h3>
          <div style={{ display: "flex", gap: 8 }}>
            {canDecide && !editing && (
              <button className="btn btn-soft" disabled={busy} onClick={startEdit}>✎ Edit</button>
            )}
            {editing && (
              <>
                <button className="btn" style={{ background: "#0f7a44", color: "#fff", borderColor: "transparent" }} disabled={busy} onClick={saveEdit}>💾 Save</button>
                <button className="btn btn-ghost" disabled={busy} onClick={cancelEdit}>Cancel</button>
              </>
            )}
            <button className="btn btn-soft" disabled={busy} onClick={downloadPdf}>⬇ PDF</button>
            <button className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose}>✕</button>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontSize: 12.5, marginBottom: 12, background: "#f7f9ff", padding: 12, borderRadius: 10 }}>
          <div><b>Name:</b> {r.user}</div>
          <div><b>Emp Code:</b> {r.empCode || "—"}</div>
          <div><b>Designation:</b> {r.designation || "—"}</div>
          <div><b>Grade:</b> {r.grade || "—"}</div>
          <div><b>Location:</b> {r.location || "—"}</div>
          <div><b>Period:</b> {r.periodFrom} → {r.periodTo}</div>
        </div>

        {/* area suggestions for the Origin-to-Destination boxes above */}
        <datalist id="eb-exp-areas">{areaNames.map((n) => <option key={n} value={n} />)}</datalist>
        <div style={{ maxHeight: "56vh", overflow: "auto", border: "1px solid #eef1f8", borderRadius: 10 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
            <thead><tr style={{ background: "#f4f6fc", position: "sticky", top: 0 }}>
              {EXP_COLS.map((h, c) => {
                const active = colFilters[c] && colFilters[c].size > 0;
                const arrow = sort && sort.col === c ? (sort.dir === "asc" ? " ▲" : " ▼") : "";
                return (
                  <th key={h} style={{ padding: "8px 10px", textAlign: "left", fontWeight: 800, fontSize: 11.5, whiteSpace: "nowrap" }}>
                    <span onClick={editing ? undefined : () => toggleSort(c)} style={{ cursor: editing ? "default" : "pointer" }}>{h}{arrow}</span>
                    {!editing && (
                      <span onClick={(e) => openFunnel(c, e)} title="Filter" style={{ cursor: "pointer", marginLeft: 4, fontSize: 10, color: active ? "var(--accent)" : "#aab2c5" }}>▾</span>
                    )}
                  </th>
                );
              })}
              {r.status === "Submitted" && canDecide && !editing && <th style={{ padding: "8px 10px", textAlign: "center", fontWeight: 800, fontSize: 11.5, color: "#c03636" }}>Action</th>}
            </tr></thead>
            <tbody>
              {rowsView.map((it) => { const i = it._ix; return (
                <tr key={i} style={{ borderTop: "1px solid #eef1f8", background: rejectedIdx.has(i) ? "#fdecec" : undefined }}>
                  <td style={{ padding: "8px 10px" }}>{i + 1}</td>
                  {editing ? (
                    <>
                      <td style={{ padding: "6px 8px" }}><input type="date" value={it.date || ""} onChange={(e) => setCell(i, "date", e.target.value)} style={edInput} /></td>
                      <td style={{ padding: "6px 8px" }}>
                        <select value={it.station || ""} onChange={(e) => setCell(i, "station", e.target.value)} style={edInput}>
                          <option value="">—</option>
                          {EXP_STATIONS.map((s) => <option key={s}>{s}</option>)}
                          {it.station && !EXP_STATIONS.includes(it.station) && <option>{it.station}</option>}
                        </select>
                      </td>
                      <td style={{ padding: "6px 8px", minWidth: 150 }}>
                        <input list="eb-exp-areas" value={it.desc || ""} onChange={(e) => setCell(i, "desc", e.target.value)} placeholder="Origin to Destination" style={edInput} />
                      </td>
                      <td style={{ padding: "6px 8px", minWidth: 130 }}><input value={it.description || ""} onChange={(e) => setCell(i, "description", e.target.value)} placeholder="Description" style={edInput} /></td>
                      <td style={{ padding: "6px 8px" }}><input value={it.km || ""} onChange={(e) => setCell(i, "km", e.target.value.replace(/[^\d.]/g, ""))} style={{ ...edInput, width: 70 }} /></td>
                      <td style={{ padding: "6px 8px", minWidth: 130 }}>
                        <select value={it.category || ""} onChange={(e) => setCell(i, "category", e.target.value)} style={edInput}>
                          <option value="">Select Category</option>
                          {EXP_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                          {it.category && !EXP_CATEGORIES.includes(it.category) && <option>{it.category}</option>}
                        </select>
                      </td>
                      <td style={{ padding: "6px 8px" }}><input value={it.amount ?? ""} onChange={(e) => setCell(i, "amount", e.target.value.replace(/[^\d.]/g, ""))} style={{ ...edInput, width: 90 }} /></td>
                    </>
                  ) : (
                    <>
                      <td style={{ padding: "8px 10px", whiteSpace: "nowrap" }}>{it.date}</td>
                      <td style={{ padding: "8px 10px" }}>{it.station || "—"}</td>
                      <td style={{ padding: "8px 10px" }}>{it.desc || "—"}</td>
                      <td style={{ padding: "8px 10px" }}>{it.description || "—"}</td>
                      <td style={{ padding: "8px 10px" }}>{it.km || "—"}</td>
                      <td style={{ padding: "8px 10px" }}>{it.category}</td>
                      <td style={{ padding: "8px 10px", fontWeight: 700, textDecoration: rejectedIdx.has(i) ? "line-through" : undefined }}>₹{(Number(it.amount) || 0).toLocaleString("en-IN")}</td>
                    </>
                  )}
                  <td style={{ padding: "6px 8px" }}>
                    {editing ? <span style={{ color: "var(--muted)", fontSize: 11.5 }}>—</span> : (
                      /* pre-filled with the claimed amount; admin can change it */
                      <input value={itemApproved[i] ?? (it.approvedAmount ?? it.amount ?? "")}
                        onChange={(e) => setItemApproved((m) => ({ ...m, [i]: e.target.value.replace(/[^\d.]/g, "") }))}
                        style={{ width: 92, padding: "5px 7px", borderRadius: 7, border: "1px solid var(--line)", fontSize: 12 }} />
                    )}
                  </td>
                  <td style={{ padding: "8px 10px" }}>{(() => {
                    const atts = Array.isArray(it.attachments) && it.attachments.length ? it.attachments : (it.photo ? [it.photo] : []);
                    if (!atts.length) return "—";
                    return atts.map((u, k) => <span key={k} onClick={() => openLightbox(u)} style={{ color: "var(--accent)", cursor: "pointer", fontWeight: 700, marginRight: 8 }}>View{atts.length > 1 ? ` ${k + 1}` : ""}</span>);
                  })()}</td>
                  {/* Approved By — special-approval attachment (bill missing / head's approval) */}
                  <td style={{ padding: "8px 10px", whiteSpace: "nowrap" }}>{(() => {
                    const doc = apprDocs[i] ?? it.specialApprovalDoc;
                    return (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        {doc && <span onClick={() => openLightbox(doc)} style={{ color: "var(--accent)", cursor: "pointer", fontWeight: 700 }}>View</span>}
                        {canDecide && !editing && (
                          <label style={{ cursor: "pointer", color: "#0a6ed1", fontWeight: 700, fontSize: 11 }}>
                            {savingAppr === i ? "…" : doc ? "Replace" : "＋ Attach"}
                            <input type="file" accept="image/*,application/pdf" style={{ display: "none" }} onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; uploadAppr(i, f); }} />
                          </label>
                        )}
                        {!doc && !canDecide && "—"}
                      </span>
                    );
                  })()}</td>
                  {r.status === "Submitted" && canDecide && !editing && (
                    <td style={{ padding: "8px 10px", textAlign: "center" }}>
                      <button onClick={() => toggleReject(i)} style={{ padding: "4px 10px", borderRadius: 7, border: "none", cursor: "pointer", fontSize: 11, fontWeight: 700, background: rejectedIdx.has(i) ? "#c03636" : "#fdecec", color: rejectedIdx.has(i) ? "#fff" : "#c03636" }}>
                        {rejectedIdx.has(i) ? "✓ Rejected" : "Reject"}
                      </button>
                    </td>
                  )}
                </tr>
              ); })}
            </tbody>
          </table>
        </div>
        {/* Power BI funnel popover for a column */}
        {pop && createPortal(
          <>
            <div onClick={() => setPop(null)} style={{ position: "fixed", inset: 0, zIndex: 3000 }} />
            <div style={{ position: "fixed", left: pop.x, top: pop.y, zIndex: 3001, background: "#fff", border: "1px solid #dde2ef", borderRadius: 10, boxShadow: "0 8px 28px rgba(20,25,60,.18)", width: 226, padding: 10 }}>
              <input autoFocus value={psearch} onChange={(e) => setPsearch(e.target.value)} placeholder="Search…" style={{ width: "100%", padding: "6px 8px", borderRadius: 7, border: "1px solid #d7dcef", fontSize: 12, marginBottom: 6, boxSizing: "border-box" }} />
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginBottom: 4 }}>
                <span onClick={() => setColFilters((f) => ({ ...f, [pop.col]: new Set(colVals(pop.col)) }))} style={{ color: "var(--accent)", cursor: "pointer", fontWeight: 700 }}>Select all</span>
                <span onClick={() => setColFilters((f) => ({ ...f, [pop.col]: new Set() }))} style={{ color: "#c03636", cursor: "pointer", fontWeight: 700 }}>Clear</span>
              </div>
              <div style={{ maxHeight: 190, overflow: "auto" }}>
                {colVals(pop.col).filter((v) => !psearch || String(v).toLowerCase().includes(psearch.toLowerCase())).map((v) => (
                  <label key={v} style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12, padding: "3px 2px", cursor: "pointer" }}>
                    <input type="checkbox" checked={!!curSet && curSet.has(v)} onChange={() => toggleVal(v)} />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v || "(blank)"}</span>
                  </label>
                ))}
              </div>
              <button onClick={() => setPop(null)} className="btn btn-primary" style={{ width: "100%", marginTop: 8, padding: "6px 0", fontSize: 12 }}>OK</button>
            </div>
          </>, document.body)}

        <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 4px", fontWeight: 800, fontSize: 15 }}>
          <span>TOTAL</span><span>₹{shownTotal.toLocaleString("en-IN")}</span>
        </div>

        {editing ? (
          <div style={{ marginTop: 10, display: "flex", gap: 8, alignItems: "center" }}>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>Editing entries — change any field above, then Save.</div>
            <div style={{ flex: 1 }} />
            <button className="btn btn-ghost" disabled={busy} onClick={cancelEdit}>Cancel</button>
            <button className="btn" style={{ background: "#0f7a44", color: "#fff", borderColor: "transparent" }} disabled={busy} onClick={saveEdit}>💾 Save</button>
          </div>
        ) : ((r.status === "Submitted" || reapprove) && canDecide) ? (
          rejectedIdx.size > 0 ? (
            <div style={{ marginTop: 10, background: "#fdf1f1", borderRadius: 10, padding: 12 }}>
              <div style={{ fontSize: 12.5, color: "#7a2323", marginBottom: 8, fontWeight: 700 }}>
                {rejectedIdx.size === items.length ? "All entries marked — whole statement will be rejected." : `${rejectedIdx.size} entry(s) marked for rejection · Remaining approved: ₹${approvedTotal.toLocaleString("en-IN")}`}
              </div>
              <label style={{ fontSize: 12, fontWeight: 700 }}>Reject Reason *</label>
              <textarea value={remark} onChange={(e) => setRemark(e.target.value)} rows={2} style={{ width: "100%", margin: "6px 0 10px", padding: 8, borderRadius: 8, border: "1px solid var(--line)" }} placeholder="What needs to be corrected…" />
              <label style={{ fontSize: 12, fontWeight: 700 }}>Attachment (optional)</label>
              <input type="file" accept="image/*,application/pdf" onChange={(e) => uploadAttach(e.target.files[0])} style={{ margin: "6px 0", fontSize: 12 }} />
              {attach && <div style={{ fontSize: 11.5, color: "#0f7a44" }}>✓ attached</div>}
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <button className="btn btn-ghost" onClick={() => setRejectedIdx(new Set())}>Clear</button>
                <div style={{ flex: 1 }} />
                <button className="btn btn-danger" disabled={busy} onClick={doReject}>Confirm Reject ({rejectedIdx.size})</button>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: "#0f7a44" }}>
                Approved Total: ₹{Object.keys(itemApproved).length || items.length
                  ? items.reduce((sum, it, i) => sum + (rejectedIdx.has(i) ? 0 : Number(itemApproved[i] ?? it.approvedAmount ?? it.amount ?? 0)), 0).toLocaleString("en-IN")
                  : 0}
              </div>
              <div style={{ flex: 1 }} />
              <div style={{ fontSize: 11.5, color: "var(--muted)" }}>{reapprove ? "Change any Approved Amount above, then Re-approve" : "Tip: use per-row \"Reject\" to reject only some entries"}</div>
              {reapprove && <button className="btn btn-ghost" disabled={busy} onClick={() => setReapprove(false)}>Cancel</button>}
              <button className="btn" style={{ background: "#0f7a44", color: "#fff", borderColor: "transparent" }} disabled={busy} onClick={approve}>{reapprove ? "Re-approve" : "Approve"}</button>
            </div>
          )
        ) : (() => {
          /* Approved, Coordination and Uploader are all APPROVED-and-moved-forward
             states — only a real Rejected/Reject status is a rejection. Before,
             anything that was not exactly "Approved" showed as "Rejected", so a
             statement pushed on to Coordination/Accounts wrongly read "Rejected". */
          const isRej = r.status === "Rejected" || r.status === "Reject";
          const label = r.status === "Coordination" ? "Approved · sent to Accounts"
            : r.status === "Uploader" ? "Approved · with Uploaders"
            : "Approved";
          return (
            <div style={{ marginTop: 10, textAlign: "center", fontWeight: 700, color: isRej ? "#c03636" : "#0f7a44" }}>
              {isRej ? `Rejected: ${r.rejectRemark || ""}` : `✓ ${label} · ₹${Number(r.approvedAmount || total).toLocaleString("en-IN")}`}
              {/* #3 — who approved/rejected it, and when */}
              {(r.approvedBy || r.approvedAt) && (
                <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--muted)", marginTop: 3 }}>
                  {isRej ? "actioned by" : "by"} {r.approvedBy || "Admin"}{r.approvedAt ? ` · ${r.approvedAt}` : ""}{r.reApproved ? " · re-approved" : ""}
                </div>
              )}
              {/* Re-approval — only while it is still at Approved (not yet pushed
                  to Accounts), and only for someone who can decide. Changes the
                  approved amount and approves again. */}
              {!isRej && r.status === "Approved" && canDecide && !editing && (
                <div style={{ marginTop: 10 }}>
                  <button className="btn btn-soft" disabled={busy} onClick={() => setReapprove(true)}>✎ Re-approve (change amounts)</button>
                </div>
              )}
            </div>
          );
        })()}
      </div>
    </div>
  );
}

const fLbl = { display: "block", fontSize: 11, fontWeight: 700, color: "#64748b", marginBottom: 4 };
const fSel = { padding: "8px 10px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, minWidth: 150 };

function exportExpenseCsv(list) {
  const head = ["Employee", "Emp Code", "Designation", "Grade", "Location", "Period From", "Period To", "Entries", "Amount", "Status", "Submitted"];
  const body = (list || []).map((r) => [r.user || r._by, r.empCode, r.designation, r.grade, r.location, r.periodFrom, r.periodTo, (r.items || []).length, r.amount, r.status, r.submittedAt]);
  const csv = [head, ...body].map((row) => row.map((x) => `"${String(x ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "expense-statements.csv"; a.click();
}
