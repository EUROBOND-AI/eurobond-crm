import { useEffect, useMemo, useRef, useState } from "react";
import { SkeletonRows } from "../components/Loaders.jsx";
import { X } from "lucide-react";
import { PageHead, StatCard, ToolButtons } from "../components/ui.jsx";
import { api, auth } from "../lib/api.js";
import { scopeRows, visibleUsers, recordMatchesPlace, isUnderHod } from "../lib/scope.js";
import { canDelete, canApprove, canExport } from "../lib/perms.js";
import { LETTERHEAD } from "./letterhead.js";
import { PRODUCT_CATS, catCascade } from "../lib/productCats.js";
import jsPDF from "jspdf";
import html2canvas from "html2canvas";
import { usePager, Pager } from "../components/Pager.jsx";

/* Admin Quotation — same "From" reflects, quotation-to-quotation format,
   Action: Approve -> app shows approved + PDF auto-generates (company format).
   Mail: To=client, CC=chosen, sent from the server's configured mailbox,
   with a fixed draft. */
/* The rate each grade is meant to sell at, from the Products master. Admin only —
   the field app never sees these. A quotation is looked up by its grade, its
   colour code or its product name, because different screens fill in different
   ones of the three. */
/* The standard rate of each product, from the Products master.

   The three ways a product can be named are kept apart, because they are not
   equally precise. A colour code names exactly one row. A product name names
   one product. A grade covers many colour codes, and those can carry different
   rates — so putting all three in one map meant a grade answered with whatever
   row happened to be read last, and a quotation at the correct rate was marked
   as being below a rate belonging to another product entirely.

   A grade is therefore only allowed to answer when every row under it agrees
   on the price; where they disagree it answers with nothing, and the quotation
   is left alone rather than accused on a guess. */
/* The standard rate of the product a quotation line is for.

   One name is not enough to find it. The same colour code — "Solid & Metalic"
   — is used across many products at different rates, so a code on its own
   answered with whatever row was read last; and a quotation's "grade" field
   holds the product name, not the master's short grade code. What identifies a
   master row is the combination: the product, the code and the thickness.

   So the master is indexed under several combinations, from the most telling
   to the least, and each is only allowed to answer where every row under it
   agrees on the price. Where they disagree it answers with nothing and the
   quotation is left alone rather than accused on a guess. */
const STD_COMBOS = [
  ["product", "code", "thickness"],
  ["product", "code"],
  ["code", "thickness"],
  ["product", "thickness"],
  ["code"],
  ["product"],
  ["colour"],
  ["grade"],
];

const stdNorm = (x) => String(x ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/* quotation category label -> shared master config key */
const QCAT_KEY = { Louvers: "louvers", Fins: "fins", Shapes: "shapes" };

function useStdPrices() {
  const [find, setFind] = useState(() => () => ({ std: 0, from: "" }));
  useEffect(() => {
    /* standard rate for a Louvers/Fins/Shapes line — matched against its own
       records master by every cascade field (Code, Size, Series, Colour Code,
       Grade Name); an empty field matches an empty master value, so a series
       with no colour code still matches. */
    const catMaps = {};   // label -> { key -> price }
    let acpFind = null;
    const norm = (x) => String(x ?? "").trim().replace(/\s+/g, " ").toLowerCase();
    const rebuild = () => setFind(() => (it, rec) => {
      const cat = it.category;
      if (cat && QCAT_KEY[cat]) {
        const cfg = PRODUCT_CATS[QCAT_KEY[cat]];
        const cascade = catCascade(cfg);
        const key = cascade.map((f) => norm(it[f.k])).join("||");
        const v = (catMaps[cat] || {})[key];
        if (v) return { std: v, from: cascade.map((f) => it[f.k]).filter(Boolean).join(" · ") };
        return { std: 0, from: "" };
      }
      return acpFind ? acpFind(it, rec) : { std: 0, from: "" };
    });
    /* load each records master and index its rows by the cascade key */
    Object.entries(QCAT_KEY).forEach(([label, k]) => {
      const cfg = PRODUCT_CATS[k];
      api.listAll(cfg.module).then((d) => {
        const map = {};
        (d.records || []).map((r) => r.data || {}).forEach((row) => {
          if (!(Number(row.price) > 0)) return;
          const key = catCascade(cfg).map((f) => norm(row[f.k])).join("||");
          map[key] = Number(row.price);
        });
        catMaps[label] = map;
        rebuild();
      }).catch(() => {});
    });
    if (!api.productsAll) { rebuild(); return; }
    api.productsAll().then((d) => {
      const rows = (d.rows || d.products || []).filter((r) => r && Number(r.price) > 0);
      /* combination -> key -> set of prices seen under it */
      const bags = STD_COMBOS.map(() => ({}));
      rows.forEach((r) => {
        const of = {
          product: r.productName,
          code: r.code,
          colour: r.colour,
          grade: r.grade,
          thickness: r.thickness,
        };
        STD_COMBOS.forEach((combo, i) => {
          const parts = combo.map((f) => stdNorm(of[f]));
          if (parts.some((p) => !p)) return;          // a combination needs all its parts
          const key = parts.join("||");
          (bags[i][key] = bags[i][key] || new Set()).add(Number(r.price));
        });
      });
      const maps = bags.map((bag) => {
        const out = {};
        Object.entries(bag).forEach(([k, set]) => { if (set.size === 1) out[k] = [...set][0]; });
        return out;
      });
      acpFind = (it, rec) => {
        const of = {
          product: it.productName || rec.productName || it.grade || rec.grade,
          code: it.colourCode || it.colour || rec.colour,
          colour: it.colour || rec.colour,
          grade: it.grade || rec.grade,
          thickness: it.thickness || rec.thickness,
        };
        for (let i = 0; i < STD_COMBOS.length; i++) {
          const parts = STD_COMBOS[i].map((f) => stdNorm(of[f]));
          if (parts.some((p) => !p)) continue;
          const v = maps[i][parts.join("||")];
          if (v) return { std: v, from: STD_COMBOS[i].map((f) => of[f]).join(" · ") };
        }
        return { std: 0, from: "" };
      };
      rebuild();
    }).catch(() => {});
  }, []);
  return find;
}

export default function QuotationAdmin() {
  const stdRateFor = useStdPrices();        // standard rate of a quotation line, from the Products master
  /* Older quotations have no designation on the record, so look it up from App
     Users and attach it just before printing. */
  const desigRef = useRef({});
  const emailRef = useRef({});
  useEffect(() => {
    api.listUsers().then((d) => {
      const m = {};
      const e = {};
      (d.users || []).forEach((u) => {
        if (!u.name) return;
        m[u.name] = u.designation || u.role || "";
        e[u.name] = u.email || "";
      });
      desigRef.current = m;
      emailRef.current = e;
    }).catch(() => {});
  }, []);
  const withDesignation = (q) => ({
    ...q,
    createdByDesignation: q.createdByDesignation || q.designation || desigRef.current[q.createdBy] || "",
    createdByEmail: q.createdByEmail || emailRef.current[q.createdBy] || "",
  });
  const [rows, setRows] = useState(null);
  const [colSearch, setColSearch] = useState({});
  const [view, setView] = useState(null);
  const [mailFor, setMailFor] = useState(null);
  const [showAdd, setShowAdd] = useState(() => {
    try { return new URLSearchParams(window.location.search).get("prefill") === "1" && !!localStorage.getItem("eb_quote_prefill"); } catch { return false; }
  });
  const [busy, setBusy] = useState(false);
  const [fStatus, setFStatus] = useState("");
  const [tab, setTab] = useState("all");   // Project-Projection-style status tabs
  const [fZone, setFZone] = useState("");    // #7 — cascade Zone/State/HOD
  const [fStateQ, setFStateQ] = useState("");
  const [fHodQ, setFHodQ] = useState("");
  const [fPerson, setFPerson] = useState("");
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [applied, setApplied] = useState(null);
  const [qUsers, setQUsers] = useState([]);
  const QUOTE_COLS = ["Quotation No", "Firm", "Project", "Attn", "Mobile", "Email", "Grade", "Thickness", "Colour Code", "Rate/SqMtr", "Rate/SqFt", "Created By", "Status"];
  const [hiddenCols, setHiddenCols] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem("quote_hidden_cols") || "[]")); } catch { return new Set(); } });
  const [cfgOpen, setCfgOpen] = useState(false);
  const toggleCol = (c) => setHiddenCols((s) => { const n = new Set(s); n.has(c) ? n.delete(c) : n.add(c); localStorage.setItem("quote_hidden_cols", JSON.stringify([...n])); return n; });
  const colVisible = (c) => !hiddenCols.has(c);
  const applyShow = () => setApplied({ status: fStatus, zone: fZone, state: fStateQ, hod: fHodQ, person: fPerson, from: fFrom, to: fTo });
  /* clicking a status tab filters + shows straight away, like Project Projection */
  const pickTab = (t) => {
    setTab(t);
    const st = t === "all" ? "" : (t === "Loss" ? "Lost" : t);
    setFStatus(st);
    setApplied({ status: st, zone: fZone, state: fStateQ, hod: fHodQ, person: fPerson, from: fFrom, to: fTo });
  };

  const load = () => api.list("quotation", false)
    .then((d) => setRows((d.records || []).map((r) => ({ _id: r.id, ...r.data }))))
    .catch(() => setRows([]));
  useEffect(() => { load(); api.listUsers().then((d) => setQUsers((d.users || []).filter((u) => u.status == 1))).catch(() => {}); }, []);

  /* The boxes count what this login may see, which is what the table shows.

     They were counted from the raw fetch instead, so a manager whose team had
     written no quotations still read "Total 13 · Approved 13" over a table
     saying none were found — thirteen quotations belonging to other teams,
     which is both confusing and more than they are allowed to know.

     Declared ABOVE the list that reads it. A useMemo factory runs while the
     screen is being drawn, so a const declared further down the file does not
     exist yet at that moment and the screen dies with "Cannot access ... before
     initialization" — which is exactly what it did. */
  const scoped = useMemo(() => scopeRows(rows || [], qUsers, ["createdBy", "by", "salesPerson"]), [rows, qUsers]);

  const list = useMemo(() => {
    let l = scoped;
    const anyColSearch = Object.values(colSearch).some((v) => String(v || "").trim());
    if (!applied && !anyColSearch) return [];   // nothing until Show is clicked
    if (applied) {
      if (applied.status) l = l.filter((r) => (r.status || "Pending") === applied.status);
      if (applied.zone || applied.state || applied.hod) l = l.filter((r) => recordMatchesPlace(r, qUsers, { zone: applied.zone, state: applied.state, hod: applied.hod }));
      if (applied.person) l = l.filter((r) => (r.createdBy || "") === applied.person);
      if (applied.from) l = l.filter((r) => { const d = (r.createdAt2 || r._created || "").slice(0, 10); return !d || d >= applied.from; });
      if (applied.to) l = l.filter((r) => { const d = (r.createdAt2 || r._created || "").slice(0, 10); return !d || d <= applied.to; });
    }
    Object.entries(colSearch).forEach(([k, v]) => {
      const vv = String(v || "").toLowerCase();
      if (vv) l = l.filter((r) => String(r[k] ?? "").toLowerCase().includes(vv));
    });
    /* most-recently edited / approved / created first, so a just-edited
       quotation jumps to the top of the list */
    /* kotta ga add chesinadi eppudu pyna undaali, edit chesina position marakudadu —
       anduke _id (server creation order) descending tho matrame sort. mundu updatedAt
       tho sort chesi undevallam, anduke edit chesthe pyki ekki, kotta quotation (updatedAt
       lekunda) kindaki potundi. */
    l = [...l].sort((a, b) => (Number(b._id) || 0) - (Number(a._id) || 0));
    return l;
  }, [scoped, colSearch, applied]);
  const pager = usePager(list, 10, "");

  const approve = async (q) => {
    setBusy(true);
    try {
      await api.update("quotation", q._id, { ...q, status: "Approved", approvedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      /* notify the field user that admin approved */
      try { await api.create("notification", { title: "Quotation Approved", message: `Your quotation ${q.quoteNo || q.id} has been approved.`, forUser: q.createdById, to: q.createdBy || "", link: "/app/m/quotation", at: new Date().toISOString() }); } catch {}
      load();
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  const pending = scoped.filter((r) => (r.status || "Pending") === "Pending").length;

  const importCsv = async (file) => {
    if (!file) return;
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) { alert("CSV is empty."); return; }
      const parse = (line) => { const out = []; let cur = "", inQ = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"') { if (inQ && line[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; } else if (c === "," && !inQ) { out.push(cur); cur = ""; } else cur += c; } out.push(cur); return out; };
      const head = parse(lines[0]).map((h) => h.trim().toLowerCase());
      const idx = (names) => head.findIndex((h) => names.some((n) => h.includes(n)));
      const ci = { party: idx(["firm", "party", "customer"]), project: idx(["project"]), contact: idx(["attn", "contact"]), mobile: idx(["mobile", "phone"]), email: idx(["email"]), grade: idx(["grade"]), rate: idx(["rate"]) };
      let added = 0;
      for (let i = 1; i < lines.length; i++) {
        const c = parse(lines[i]);
        const party = ci.party >= 0 ? (c[ci.party] || "").trim() : "";
        if (!party) continue;
        const rec = { partyName: party, projectName: ci.project >= 0 ? (c[ci.project] || "").trim() : "", contactName: ci.contact >= 0 ? (c[ci.contact] || "").trim() : "", mobile: ci.mobile >= 0 ? (c[ci.mobile] || "").trim() : "", clientEmail: ci.email >= 0 ? (c[ci.email] || "").trim() : "", grade: ci.grade >= 0 ? (c[ci.grade] || "").trim() : "", rate: ci.rate >= 0 ? (c[ci.rate] || "").trim() : "", createdBy: "Imported", status: "Pending", imported: true };
        try { await api.create("quotation", rec); added++; } catch {}
      }
      alert(`${added} quotations imported.`);
      load();
    } catch (e) { alert("Import failed: " + e.message); }
  };

  const exportCsv = () => {
    const head = ["Quotation No", "From", "Project", "Created By", "Grade", "Rate/SqFt", "Status", "Client Email"];
    const body = (list || []).map((r) => [r.quoteNo || r.id, r.partyName || r.customer, r.projectName, r.createdBy, r.grade || (r.items && r.items[0] && r.items[0].grade), r.rate, r.status || "Pending", r.clientEmail || ""]);
    const csv = [head, ...body].map((row) => row.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "quotations.csv"; a.click();
  };
  const approved = scoped.filter((r) => r.status === "Approved").length;
  const won = scoped.filter((r) => r.status === "Win").length;
  const lost = scoped.filter((r) => r.status === "Lost").length;

  return (
    <div>
      <PageHead crumb="SFA" title="Quotation List" actions={
        <ToolButtons module="Quotation"
          onAdd={() => setShowAdd(true)}
          addLabel="Add Quotation"
          onRefresh={load}
          onExport={exportCsv}
          onImport={() => document.getElementById("quote-import-file").click()}
          onHeaderConfig={() => setCfgOpen(true)}
          onLogs={() => alert("Logs — quotations created from field app.")}
          onReport={exportCsv}
        />
      } />
      <input id="quote-import-file" type="file" accept=".csv" hidden onChange={(e) => importCsv(e.target.files[0])} />

      {/* zero until Show has been pressed, the same as everywhere else — the
          boxes are part of the page, the figures are the answer */}
      <div className="stat-row">
        <StatCard label="Total" value={applied ? scoped.length : 0} sub="All quotations" />
        <StatCard label="Pending" value={applied ? pending : 0} sub="Awaiting approval" color="#f59e0b" />
        <StatCard label="Approved" value={applied ? approved : 0} sub="Approved" color="#2563eb" />
        <StatCard label="Won" value={applied ? won : 0} sub="Win" color="#059669" />
        <StatCard label="Lost" value={applied ? lost : 0} sub="Loss" color="#c03636" />
      </div>

      {/* status tabs — incoming → approved → win → loss (like Project Projection) */}
      <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
        {[["all", "All", scoped.length], ["Pending", "Pending", pending], ["Approved", "Approved", approved], ["Win", "Win", won], ["Loss", "Loss", lost]].map(([k, lbl, ct]) => (
          <button key={k} onClick={() => pickTab(k)} style={{ padding: "8px 16px", borderRadius: 9, border: "1.5px solid " + (tab === k ? "#4a7bff" : "#d4d9e6"), background: tab === k ? "#4a7bff" : "#fff", color: tab === k ? "#fff" : "#55607a", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>{lbl} <span style={{ opacity: .8 }}>({ct})</span></button>
        ))}
      </div>

      {/* filters + Show */}
      <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 14, background: "#fff", padding: 14, borderRadius: 12, boxShadow: "var(--shadow)" }}>
        <div><label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>Status</label>
          <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} style={{ padding: "9px 12px", borderRadius: 9, border: "1px solid #dde2ef", fontSize: 12.5 }}>
            <option value="">All</option><option>Pending</option><option>Approved</option><option>Win</option><option>Lost</option>
          </select></div>
        {/* #7 — Zone → State → HOD → Created By cascade (users-based), same as every module */}
        {(() => {
          const low = (x) => String(x || "").trim().toLowerCase();
          const vu = visibleUsers(qUsers || []);
          const uniq = (a) => [...new Set(a.map((x) => String(x || "").trim()).filter(Boolean))].sort();
          const inZone = fZone ? vu.filter((u) => low(u.zone) === low(fZone)) : vu;
          const inState = fStateQ ? inZone.filter((u) => [u.state, ...String(u.states || "").split(",")].map(low).includes(low(fStateQ))) : inZone;
          const inHod = fHodQ ? inState.filter((u) => isUnderHod(qUsers, u.name, fHodQ)) : inState;
          const zones = uniq(vu.map((u) => u.zone));
          const states = uniq(inZone.flatMap((u) => [u.state, ...String(u.states || "").split(",")]));
          const hods = uniq(inState.filter((u) => /hod/i.test(u.role || "")).map((u) => u.name));
          const persons = uniq(inHod.map((u) => u.name));
          const s = { padding: "9px 12px", borderRadius: 9, border: "1px solid #dde2ef", fontSize: 12.5 };
          return (
            <>
              {zones.length > 0 && <div><label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>Zone</label>
                <select value={fZone} onChange={(e) => { setFZone(e.target.value); setFStateQ(""); setFHodQ(""); setFPerson(""); }} style={s}><option value="">All Zones</option>{zones.map((x) => <option key={x}>{x}</option>)}</select></div>}
              <div><label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>State</label>
                <select value={fStateQ} onChange={(e) => { setFStateQ(e.target.value); setFHodQ(""); setFPerson(""); }} style={s}><option value="">All States</option>{states.map((x) => <option key={x}>{x}</option>)}</select></div>
              <div><label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>HOD</label>
                <select value={fHodQ} onChange={(e) => { setFHodQ(e.target.value); setFPerson(""); }} style={s}><option value="">All HOD</option>{hods.map((x) => <option key={x}>{x}</option>)}</select></div>
              <div><label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>Created By</label>
                <select value={fPerson} onChange={(e) => setFPerson(e.target.value)} style={s}><option value="">All Sales Persons</option>{persons.map((p) => <option key={p}>{p}</option>)}</select></div>
            </>
          );
        })()}
        <div><label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>From Date</label>
          <input type="date" value={fFrom} onChange={(e) => setFFrom(e.target.value)} style={{ padding: "9px 12px", borderRadius: 9, border: "1px solid #dde2ef", fontSize: 12.5 }} /></div>
        <div><label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>To Date</label>
          <input type="date" value={fTo} onChange={(e) => setFTo(e.target.value)} style={{ padding: "9px 12px", borderRadius: 9, border: "1px solid #dde2ef", fontSize: 12.5 }} /></div>
        <button className="btn" style={{ background: "#22a45d", color: "#fff", borderColor: "transparent" }} onClick={applyShow}>Show</button>
        {applied && <button className="btn btn-soft" onClick={() => { setApplied(null); setTab("all"); setFStatus(""); setFZone(""); setFStateQ(""); setFHodQ(""); setFPerson(""); setFFrom(""); setFTo(""); }}>Clear</button>}
      </div>

      <div style={{ background: "#fff", borderRadius: 14, boxShadow: "var(--shadow)", overflow: "hidden" }}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: "#f4f6fc", textAlign: "left" }}>
                {["Quotation No", "Firm", "Project", "Attn", "Mobile", "Email", "Grade", "Thickness", "Colour Code", "Rate/SqMtr", "Rate/SqFt", "Created By", "Status"].filter(colVisible).concat(["Action"]).map((h) => (
                  <th key={h} style={{ padding: "11px 14px", fontWeight: 800, fontSize: 12, color: "#4a5578", whiteSpace: "nowrap" }}>{h}</th>
                ))}
              </tr>
              <tr style={{ background: "#fafbff" }}>
                {[["quoteNo", "Quotation No"], ["partyName", "Firm"], ["projectName", "Project"], ["contactName", "Attn"], ["mobile", "Mobile"], ["clientEmail", "Email"], [null, "Grade"], [null, "Thickness"], [null, "Colour Code"], [null, "Rate/SqMtr"], [null, "Rate/SqFt"], ["createdBy", "Created By"], ["status", "Status"], [null, "Action"]].filter(([, col]) => !col || col === "Action" || colVisible(col)).map(([k], i) => (
                  <th key={i} style={{ padding: "6px 10px" }}>
                    {k && <input value={colSearch[k] || ""} onChange={(e) => setColSearch((c) => ({ ...c, [k]: e.target.value }))} placeholder="Search…"
                      style={{ width: "100%", padding: "5px 8px", borderRadius: 7, border: "1px solid var(--line)", fontSize: 11.5, background: "#fff" }} />}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows === null ? (
                applied
                  ? <SkeletonRows cols={14} rows={8} />
                  : <tr><td colSpan={14} style={{ padding: 40, textAlign: "center", color: "var(--muted)" }}>Use filters and click Show to load quotations.</td></tr>
              ) : list.length === 0 ? (
                <tr><td colSpan={14} style={{ padding: 40, textAlign: "center", color: "var(--muted)" }}>{applied ? "No quotations found for the selected filter." : "Use filters and click Show to load quotations."}</td></tr>
              ) : pager.slice.map((r, i) => (
                <tr key={i} style={{ borderTop: "1px solid #eef1f8" }}>
                  {colVisible("Quotation No") && <td style={{ padding: "11px 14px", fontWeight: 700 }}>
                    <span onClick={() => setView(r)} style={{ color: "var(--accent)", cursor: "pointer", textDecoration: "underline" }}>{r.quoteNo || r.id}</span>
                  </td>}
                  {colVisible("Firm") && <td style={{ padding: "11px 14px" }}>{r.partyName || r.customer}</td>}
                  {colVisible("Project") && <td style={{ padding: "11px 14px" }}>{r.projectName || "—"}</td>}
                  {colVisible("Attn") && <td style={{ padding: "11px 14px" }}>{r.contactName || "—"}</td>}
                  {colVisible("Mobile") && <td style={{ padding: "11px 14px" }}>{r.contactNumber || r.mobile || "—"}</td>}
                  {colVisible("Email") && <td style={{ padding: "11px 14px" }}>{r.clientEmail || "—"}</td>}
                  {/* Every item on the quotation, a line each, so the columns
                      stay side by side.

                      Only the first item was shown, so a quotation with two or
                      three products looked like one and the rate check could
                      only ever see that first line — the rest had to be opened
                      to be looked at. */}
                  {colVisible("Grade") && <td style={{ padding: "11px 14px", verticalAlign: "top" }}>
                    {qItems(r).map((it, k) => <div key={k} style={{ padding: "3px 0", borderTop: k ? "1px dashed #d7dcef" : "none" }}>{it.grade || "—"}{it.fins ? " (Running Feet)" : ""}</div>)}
                  </td>}
                  {colVisible("Thickness") && <td style={{ padding: "11px 14px", fontSize: 11, verticalAlign: "top" }}>
                    {qItems(r).map((it, k) => <div key={k} style={{ padding: "3px 0", borderTop: k ? "1px dashed #d7dcef" : "none" }}>{it.thickness || "—"}</div>)}
                  </td>}
                  {colVisible("Colour Code") && <td style={{ padding: "11px 14px", verticalAlign: "top" }}>
                    {qItems(r).map((it, k) => <div key={k} style={{ padding: "3px 0", borderTop: k ? "1px dashed #d7dcef" : "none" }}>{it.colourCode || it.colour || "—"}</div>)}
                  </td>}
                  {colVisible("Rate/SqMtr") && <td style={{ padding: "11px 14px", verticalAlign: "top" }}>
                    {qItems(r).map((it, k) => <div key={k} style={{ padding: "3px 0", borderTop: k ? "1px dashed #d7dcef" : "none" }}>{!it.fins && it.ratePerSqm ? `₹${it.ratePerSqm}` : "—"}</div>)}
                  </td>}
                  {colVisible("Rate/SqFt") && <td style={{ padding: "11px 14px", verticalAlign: "top" }}>
                    {/* The standard rate is the floor. A line written BELOW it is
                        the one that needs a second look, so it is called out; at
                        the standard or above is fine and is left alone. Each line
                        is judged against its own product. */}
                    {qItems(r).map((it, k) => {
                      const { std, from } = stdRateFor(it, r);
                      const rate = Number(it.rate);
                      const under = std > 0 && rate > 0 && rate < std;
                      return (
                        <div key={k} style={{ padding: "3px 0", borderTop: k ? "1px dashed #d7dcef" : "none", color: under ? "#c0392b" : "inherit", fontWeight: under ? 800 : 400 }}
                          title={std ? `${under ? "Below the s" : "S"}tandard rate ₹${std}${from ? ` — ${from}` : ""}` : "No standard rate found for this product"}>
                          {rate ? `₹${it.rate}` : "—"}{under ? " ▼" : ""}
                        </div>
                      );
                    })}
                  </td>}
                  {colVisible("Created By") && <td style={{ padding: "11px 14px" }}>{r.createdBy || "—"}</td>}
                  {colVisible("Status") && <td style={{ padding: "11px 14px" }}>
                    <span style={{ fontSize: 11, fontWeight: 800, padding: "2px 9px", borderRadius: 8,
                      background: r.status === "Win" ? "#e5f9f1" : r.status === "Approved" ? "#e8f0ff" : "#fef3e2",
                      color: r.status === "Win" ? "#059669" : r.status === "Approved" ? "#2563eb" : "#c07f00" }}>
                      {r.status || "Pending"}
                    </span>
                    {/* #21 — mail chesaka, ye admin mail chesaro + eppudu chesaro
                        green "Mailed" badge tho Status kindana chupistundi */}
                    {r.mailStatus === "Mailed" && (
                      <div style={{ marginTop: 4 }}>
                        <span style={{ fontSize: 10, fontWeight: 800, padding: "2px 8px", borderRadius: 8, background: "#e5f9f1", color: "#059669" }}>✓ Mailed</span>
                        {r.mailedBy ? <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2 }}>by {r.mailedBy}{r.mailedAt ? <><br />{r.mailedAt}</> : null}</div> : null}
                      </div>
                    )}
                  </td>}
                  <td style={{ padding: "11px 14px" }}>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button className="btn btn-ghost" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => setView(r)}>View</button>
                      {/* What this role may actually do, from Roles & Permission.
                          These buttons used to show for everyone — a role with
                          only View ticked could still approve, mail and delete
                          quotations, so the grid decided nothing here. */}
                      {(r.status || "Pending") === "Pending" && canApprove("Quotation") && <button className="btn btn-primary" style={{ padding: "4px 10px", fontSize: 12 }} disabled={busy} onClick={() => approve(r)}>Approve</button>}
                      {r.status === "Approved" && canExport("Quotation") && <button className="btn btn-soft" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => downloadQuotePdf(withDesignation(r))}>PDF</button>}
                      {r.status === "Approved" && canExport("Quotation") && <button className="btn btn-soft" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => setMailFor(r)}>Mail</button>}
                      {canDelete("Quotation") && <button className="btn btn-danger" style={{ padding: "4px 10px", fontSize: 12 }} onClick={async () => { if (window.confirm(`Delete quotation ${r.quoteNo || r.id}?`)) { try { await api.remove("quotation", r._id); load(); } catch (e) { alert(e.message); } } }}>Delete</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* The rows were already being sliced ten at a time, but the page
              buttons were never drawn — so a list of a hundred quotations
              showed its first ten and looked as though that was all of them. */}
          <div style={{ padding: "0 14px 14px" }}><Pager pager={pager} /></div>
        </div>
      </div>

      {cfgOpen && (
        <div className="modal-mask" onClick={() => setCfgOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 340 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Show / Hide Columns</h3>
              <button className="btn btn-ghost" style={{ padding: 4 }} onClick={() => setCfgOpen(false)}><X size={16} /></button>
            </div>
            <div style={{ display: "grid", gap: 8, maxHeight: "60vh", overflowY: "auto" }}>
              {QUOTE_COLS.map((c) => (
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

      {view && <QuoteAdminView q={view} onClose={() => setView(null)} onPdf={() => downloadQuotePdf(withDesignation(view))} />}
      {mailFor && <MailModal q={mailFor} onClose={() => { setMailFor(null); load(); }} />}
      {showAdd && <AdminQuoteForm onClose={() => setShowAdd(false)} onSaved={() => { setShowAdd(false); load(); }} />}
    </div>
  );
}

function QuoteAdminView({ q, onClose, onPdf }) {
  const items = qItems(q);
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>{q.quoteNo || q.id}</h3>
          <button className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose}><X size={16} /></button>
        </div>
        <div style={{ display: "grid", gap: 6, fontSize: 13.5 }}>
          <div><b>From:</b> {q.partyName || q.customer}</div>
          {q.projectName && <div><b>Project:</b> {q.projectName}</div>}
          {q.contactName && <div><b>Attn:</b> {q.contactName} {q.contactNumber ? `(${q.contactNumber})` : ""}</div>}
          {q.clientEmail && <div><b>Mail ID:</b> {q.clientEmail}</div>}
          {q.address && <div><b>Address:</b> {q.address}</div>}
          <div><b>Created By:</b> {q.createdBy} · {q.createdAt}</div>
          <div><b>Status:</b> {q.status || "Pending"}</div>
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, marginTop: 14 }}>
          <thead><tr style={{ background: "#f4f6fc" }}>
            <th style={{ padding: 8, textAlign: "left" }}>Sr</th><th style={{ padding: 8, textAlign: "left" }}>Grade</th>
            <th style={{ padding: 8, textAlign: "left" }}>Colour</th><th style={{ padding: 8, textAlign: "left" }}>Rate/Sq.Mtr</th><th style={{ padding: 8, textAlign: "left" }}>Rate/Sq.Ft</th>
          </tr></thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i} style={{ borderTop: "1px solid #eef" }}>
                <td style={{ padding: 8 }}>{i + 1}</td>
                {/* Running Feet is what the line itself says it is, not where it
                    happens to sit. Going by position called every line after the
                    first a Running Feet line and hid its per-sq-mtr rate, so two
                    ordinary items looked wrong here while the PDF read right. */}
                <td style={{ padding: 8 }}>{it.grade} {it.thickness ? <span style={{ fontSize: 10, color: "#888" }}>({it.thickness})</span> : ""} {it.fins ? "(Running Feet)" : ""}</td>
                <td style={{ padding: 8 }}>{colourCell(it)}</td>
                <td style={{ padding: 8 }}>{!it.fins && it.ratePerSqm ? `INR ${it.ratePerSqm}` : "—"}</td>
                <td style={{ padding: 8 }}>INR {it.rate}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {q.tc && (
          <div style={{ marginTop: 14, fontSize: 12.5, display: "grid", gap: 3 }}>
            <div><b>Taxes:</b> {q.tc.taxes} &nbsp; <b>Freight:</b> {q.tc.freight}</div>
            <div><b>Delivery:</b> {q.tc.delivery} &nbsp; <b>Payment:</b> {q.tc.payment} &nbsp; <b>Validity:</b> {q.tc.validity}</div>
            <div><b>Billing:</b> {q.tc.billing}</div>
            {q.tc.remarks && <div><b>Remarks:</b> {q.tc.remarks}</div>}
          </div>
        )}
        {q.status === "Win" && (() => {
          const list = Array.isArray(q.winInvoices) && q.winInvoices.length
            ? q.winInvoices
            : ((q.winInvoice || q.winSqm || q.winAmount) ? [{ url: q.winInvoice || "", sqm: q.winSqm || "", amount: q.winAmount || "" }] : []);
          const tot = (k) => list.reduce((t, x) => t + (parseFloat(x[k]) || 0), 0);
          const sqmT = q.winSqm || (tot("sqm") ? Math.round(tot("sqm") * 100) / 100 : "");
          const amtT = q.winAmount || tot("amount");
          return (
            <div style={{ marginTop: 14, background: "#f3faf6", border: "1px solid #cfe8d8", borderRadius: 10, padding: "12px 14px" }}>
              <div style={{ fontWeight: 800, fontSize: 13.5, color: "#0f7a44", marginBottom: 6 }}>🏆 Won{sqmT ? ` · ${sqmT} sq.mtr` : ""}{amtT ? ` · ₹${Number(amtT).toLocaleString("en-IN")}` : ""}</div>
              {list.map((x, i) => (
                <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12.5, padding: "4px 0", borderTop: i ? "1px solid #dcefe3" : "none" }}>
                  <span>#{i + 1} {x.sqm ? x.sqm + " sq.mtr" : ""}{x.amount ? " · ₹" + Number(x.amount).toLocaleString("en-IN") : ""}{x.at ? " · " + String(x.at).split(",")[0] : ""}</span>
                  {x.url && <a href={x.url} target="_blank" rel="noreferrer" style={{ color: "var(--accent)", fontWeight: 700 }}>{String(x.url).toLowerCase().includes(".pdf") ? "Invoice PDF" : "View invoice"}</a>}
                </div>
              ))}
            </div>
          );
        })()}
        {q.status === "Lost" && (
          <div style={{ marginTop: 14, background: "#fdecec", border: "1px solid #f3c2c2", borderRadius: 10, padding: "12px 14px" }}>
            <div style={{ fontWeight: 800, fontSize: 13.5, color: "#c03636", marginBottom: 4 }}>✗ Lost</div>
            <div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{q.lossRemark || "—"}</div>
          </div>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "center" }}>
          <button className="btn btn-primary" style={{ padding: "10px 30px" }} onClick={onPdf}>⬇ Download PDF</button>
        </div>
      </div>
    </div>
  );
}

/* Mail modal — To=client, CC=chosen, sent from whichever mailbox the server
   is configured with, plus a fixed draft */
function MailModal({ q, onClose }) {
  const [to, setTo] = useState(q.clientEmail || "");
  const [cc, setCc] = useState("sales1@eurobondacp.com, sales2@eurobondacp.com, sales4@eurobondacp.com, rahul@eurobondacp.com");
  const defaultDraft = `Dear Sir,

Please find attached the quotation for your kind perusal.

Additionally, we would like to draw your attention to our corporate video available at the following link: https://youtu.be/yjuw53dhZQI
Moreover, you may be interested in viewing our fire test video at: https://www.youtube.com/watch?v=I2oZhmtIfA4
Eurobond E-Catalogues Drive Link - https://drive.google.com/drive/folders/1ZWifdqR6t2x9JVH7c1Vv-45pjCzYxMmh?usp=sharing

Confidentiality Clause:
This quotation is confidential and intended solely for the recipient named above. Please do not disclose, copy, or distribute the contents to any third party without prior written consent from EURO PANEL PRODUCTS LIMITED

We look forward to the pleasure of hearing from you shortly.

CHITRA
MANAGER - SALES CO-ORDINATOR

EURO PANEL PRODUCTS LIMITED
T: +91 22 29686521 I M: 8828238388
E: sales@eurobondacp.com I W: www.eurobondacp.com
A: 12th Floor, Solitaire Business Center, Borivali Sheela CHS Ltd,
Market Road, Opp. Ajanta Talkies, Borivali West,
Mumbai - 400092, Maharashtra, India`;
  /* asked of the server rather than written in here, so this line and the mail
     itself can never disagree */
  const [fromAddr, setFromAddr] = useState("");
  useEffect(() => { api.mailFrom("quote").then((d) => setFromAddr((d && d.from) || "")).catch(() => {}); }, []);
  const [draft, setDraft] = useState(defaultDraft);
  const [subject, setSubject] = useState(`Quotation ${q.quoteNo || q.id} - Eurobond`);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  /* a replacement PDF the user picked instead of the auto-generated quotation */
  const [altFile, setAltFile] = useState(null);   // { name, base64 }
  const defaultName = `Quotation-${(q.quoteNo || q.id).replace(/\//g, "-")}.pdf`;

  /* open the attachment that will actually be sent, so the user can check it (and
     send a different / corrected PDF) before mailing */
  const openAttachment = async () => {
    setOpening(true);
    try {
      const b64 = altFile ? altFile.base64 : await buildQuotePdfBase64(q);
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([arr], { type: "application/pdf" }));
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { alert("Could not open PDF: " + e.message); }
    setOpening(false);
  };

  /* let the user replace the auto PDF with their own file before sending */
  const pickFile = (file) => {
    if (!file) return;
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) { alert("Please choose a PDF file."); return; }
    const reader = new FileReader();
    reader.onload = () => { const s = String(reader.result || ""); setAltFile({ name: file.name, base64: s.split(",")[1] || "" }); };
    reader.readAsDataURL(file);
  };

  const send = async () => {
    if (!to) { alert("Client email required"); return; }
    setBusy(true);
    try {
      /* send the user's replacement PDF if they picked one, else build the
         quotation as a real PDF (letterhead) attachment */
      const pdfB64 = altFile ? altFile.base64 : await buildQuotePdfBase64(q);
      const res = await api.sendMail({
        to, cc, subject, body: draft, sender: "quote",
        attachment: { name: altFile ? altFile.name : defaultName, mime: "application/pdf", base64: pdfB64 },
      });
      if (res && res.sent) {
        /* #21 — mail-sent status + who mailed (admin name) ni record meeda stamp cheddam,
           tarvata list lo Status pakkana colour tho kanipistundi */
        const mailedBy = auth.user?.name || auth.user?.username || "Admin";
        const mailedAt = new Date().toLocaleString("en-IN");
        try { await api.update("quotation", q._id, { ...q, mailStatus: "Mailed", mailedBy, mailedAt }); } catch {}
        try { await api.create("notification", { title: "Quotation Sent", message: `Quotation ${q.quoteNo || q.id} sent to client.`, forUser: q.createdById, to: q.createdBy || "", link: "/app/m/quotation", at: new Date().toISOString() }); } catch {}
        alert("✓ Mail sent to client with quotation PDF.");
        onClose();
      } else {
        alert("Mail could not be sent.\n\n" + (res && res.error ? res.error : "Please check the mail server settings.") + "\n\nThe quotation was NOT emailed.");
        setBusy(false);
      }
    } catch (e) {
      alert("Mail failed: " + e.message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Mail Quotation — {q.quoteNo || q.id}</h3>
          <button className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose}><X size={16} /></button>
        </div>
        <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>From: {fromAddr || "…"}</div>
        {/* the attachment that will be sent — openable, and replaceable with your own PDF */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", background: "#f5f8ff", border: "1px solid #e3e9f8", borderRadius: 10, padding: "9px 11px", marginBottom: 12 }}>
          <span style={{ fontSize: 16 }}>📎</span>
          <span style={{ fontSize: 12.5, fontWeight: 700, flex: 1, minWidth: 120, wordBreak: "break-all" }}>{altFile ? altFile.name : defaultName}{altFile && <span style={{ fontWeight: 600, color: "#0f7a44" }}> · your file</span>}</span>
          <button type="button" className="btn btn-soft" style={{ padding: "5px 12px", fontSize: 12 }} disabled={opening} onClick={openAttachment}>{opening ? "Opening…" : "Open"}</button>
          <label className="btn btn-ghost" style={{ padding: "5px 12px", fontSize: 12, cursor: "pointer", margin: 0 }}>
            {altFile ? "Change" : "Replace PDF"}
            <input type="file" accept="application/pdf" style={{ display: "none" }} onChange={(e) => pickFile(e.target.files[0])} />
          </label>
          {altFile && <button type="button" className="btn btn-ghost" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => setAltFile(null)}>Use default</button>}
        </div>
        <label style={{ fontSize: 12.5, fontWeight: 700 }}>To (Client Email)</label>
        <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="client@example.com" style={{ width: "100%", padding: 10, borderRadius: 10, border: "1px solid var(--line)", margin: "6px 0 12px" }} />
        <label style={{ fontSize: 12.5, fontWeight: 700 }}>CC</label>
        <input value={cc} onChange={(e) => setCc(e.target.value)} placeholder="cc@example.com" style={{ width: "100%", padding: 10, borderRadius: 10, border: "1px solid var(--line)", margin: "6px 0 12px" }} />
        <label style={{ fontSize: 12.5, fontWeight: 700 }}>Subject</label>
        <input value={subject} onChange={(e) => setSubject(e.target.value)} style={{ width: "100%", padding: 10, borderRadius: 10, border: "1px solid var(--line)", margin: "6px 0 12px" }} />
        <label style={{ fontSize: 12.5, fontWeight: 700 }}>Message (editable)</label>
        <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={10} style={{ width: "100%", padding: 10, borderRadius: 10, border: "1px solid var(--line)", margin: "6px 0 14px", fontSize: 11.5 }} />
        <button className="btn btn-primary" style={{ width: "100%" }} disabled={busy} onClick={send}>{busy ? "Sending…" : "Send Mail with PDF"}</button>
      </div>
    </div>
  );
}

/* Build the quotation as a real PDF (letterhead bg) -> base64 (no data: prefix) */
async function buildQuotePdfBase64(q) {
  const holder = document.createElement("div");
  holder.style.position = "fixed";
  holder.style.left = "-9999px";
  holder.style.top = "0";
  holder.style.width = "794px";
  holder.innerHTML = quotePageHtml(q);
  document.body.appendChild(holder);
  const page = holder.querySelector(".page");
  try {
    const canvas = await html2canvas(page, { scale: 2, useCORS: true, backgroundColor: "#ffffff" });
    const img = canvas.toDataURL("image/jpeg", 0.92);
    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    pdf.addImage(img, "JPEG", 0, 0, 210, 297);
    const dataUri = pdf.output("datauristring");
    return dataUri.substring(dataUri.indexOf(",") + 1);
  } finally {
    document.body.removeChild(holder);
  }
}


/* A scanned card can come back in block capitals, so every address is written
   the same way here: each line in Title Case, PIN codes and short state codes
   left alone. */
function tidyAddress(addr) {
  return String(addr || "")
    .split(/\s*,\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => part.split(/\s+/).map((w) => {
      if (/^\d/.test(w) || w.length <= 2) return w.toUpperCase() === w && w.length <= 3 ? w : w;
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    }).join(" "))
    .join(",<br>");
}
const tidyName = (n) => String(n || "").trim().split(/\s+/)
  .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w)).join(" ");

/* A product description, written the way the rest of the quotation is written.

   A product picked from the Products master arrives in block capitals, while
   one typed by hand comes in ordinary case. Set side by side in the same table
   the capitals read as a different typeface altogether, which is what made the
   products box look unlike the rest of the page.

   Only a description that is entirely in capitals is touched — one already in
   mixed case was written deliberately and is left exactly as it is. Grades and
   measurements stay in capitals, because "ACP 4MM FR" is the name of the thing
   and "Acp 4mm Fr" would be wrong: anything holding a digit keeps its case, and
   so do the short forms used on these panels. */
const KEEP_CAPS = new Set([
  "ACP", "ACB", "FR", "HPL", "PVDF", "PE", "MM", "SQ", "MTR", "FT", "AL", "LDPE", "HDPE",
  "A2", "B1", "B2", "UV", "PVC", "GI", "MS", "SS", "RAL", "NCS", "ECO", "XT", "HD", "ID", "OD",
]);
function tidyProduct(name) {
  const text = String(name || "").trim();
  if (!text) return "";
  /* already mixed case -> written by hand, leave it be */
  if (text !== text.toUpperCase()) return text;
  return text.split(/(\s+)/).map((w) => {
    if (!w.trim()) return w;                       // keep the spacing as it is
    const bare = w.replace(/[^A-Za-z0-9.]/g, "");
    if (/\d/.test(bare)) return w;                 // 4MM, 0.5, 1220X2440
    if (KEEP_CAPS.has(bare.toUpperCase())) return w;
    if (bare.length <= 2) return w;
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  }).join("");
}

/* The Color Code / Series cell.

   Two problems showed up in a real quotation. The series arrived from the
   Products master in block capitals, like the description did, so this column
   stayed shouting after the description had been settled. And where a product
   carries no separate code the code and the colour hold the same words, which
   printed as "SOLID & METALLIC SERIES · SOLID & METALLIC SERIES" — the same
   thing twice with a dot between. The repeat is dropped and the words are
   written the way the rest of the quotation is written. */
function colourCell(it) {
  const code = tidyProduct(it.colourCode);
  const colour = tidyProduct(it.colour);
  if (!code) return colour || "";
  if (!colour) return code;
  if (code.toUpperCase() === colour.toUpperCase()) return colour;
  return code + " \u00b7 " + colour;
}

/* A rate always printed with its paise: 160 reads as 160.00, so a column of
   rates lines up and nobody has to wonder whether a figure was rounded. */
function rate2(v) {
  const n = Number(String(v ?? "").replace(/[^\d.]/g, ""));
  if (!isFinite(n) || !n) return String(v ?? "");
  return n.toFixed(2);
}

/* The lines of a quotation.

   Older records kept a single grade and rate on the record itself rather than
   an items list, so both shapes are read and either way the caller gets a
   list it can walk. */
function qItems(q) {
  if (Array.isArray(q.items) && q.items.length) return q.items;
  return [{ grade: q.grade, colour: q.colour, colourCode: q.colourCode, thickness: q.thickness, rate: q.rate, ratePerSqm: q.ratePerSqm }];
}

/* The quotation's lines split into their product categories, each kept as its
   own box on the PDF with its heading. A line with no category is ACP (that is
   what every quotation held before categories existed), so an all-ACP
   quotation is simply one box titled "ACP Products". Order follows the first
   time each category appears. */
const CAT_LABEL = { ACP: "ACP Products", Louvers: "Louvers", Fins: "Fins", Shapes: "Shapes" };
function catGroups(items) {
  const order = [], map = {};
  (items || []).forEach((it) => {
    const c = it.category || "ACP";
    if (!map[c]) { map[c] = []; order.push(c); }
    map[c].push(it);
  });
  return order.map((c) => ({ category: c, label: CAT_LABEL[c] || c, items: map[c] }));
}
/* Only Shapes carries a size column now (Louvers/Fins dropped Width/Size from
   the master). The size is read from it.shapeSize (older rows used it.measure). */
const MEASURE_COL = { Shapes: "Shape Size" };
const hasMeasure = (category) => category === "Shapes";
const measureVal = (it) => it.shapeSize || it.measure || "—";
/* the new master fields, shown as a sub-line under the code in the PDF box */
const catDesc = (it) => [it.seriesName, it.baseGrade].filter(Boolean).join(" · ");
/* Rate/Sq.Mtr shows on every box now. Use the stored value when present, else
   derive it from the Sq.Ft rate (× 10.764); a Running-Feet line has none. */
const sqmtrVal = (it) => {
  if (it.fins) return "—";
  if (it.ratePerSqm) return it.ratePerSqm;
  const r = Number(it.rate);
  return r ? +(r * 10.764).toFixed(2) : "—";
};

/* The person the quotation is addressed to, as three labelled lines.

   It used to run along one line with the number and the address in brackets,
   which reads as an aside rather than as the contact details of the person
   expected to act on it. A line each, each one bold, and a line only when
   there is something to put on it. */
function attnBlock(q, mt = 12) {
  const name = String(q.contactName || "").trim();
  const mob = String(q.contactNumber || q.mobile || "").trim();
  const mail = String(q.clientEmail || q.contactEmail || "").trim();
  /* the label is bold, the value is not — the name and number should read as
     the answer to the label, not as another heading */
  const line = (k, v) => v ? `<div><b>${k} :</b> ${v}</div>` : "";
  return `<div style="margin-top:${mt}px;line-height:1.5">`
    + line("Kind Attn", name) + line("Mob. No", mob) + line("Email", mail)
    + `</div>`;
}

/* A4 page HTML with letterhead background (for html2canvas capture) */
function quotePageHtml(q) {
  const items = qItems(q);
  const tc = q.tc || {};
  /* one box (table) per category, each with its own heading */
  const tablesHtml = catGroups(items).map((g) => {
    const meas = hasMeasure(g.category);   // only Shapes has a size column
    const isFins = g.category === "Fins";   // one flat Running-Feet rate, no Sq.Mtr/Sq.Ft
    const measHead = meas ? `<th style="border:1px solid #999;padding:7px">${MEASURE_COL[g.category] || "Size"}</th>` : "";
    const rowsHtml = g.items.map((it, i) => `<tr>
      <td style="text-align:center;border:1px solid #999;padding:7px">${i + 1}</td>
      <td style="text-align:center;border:1px solid #999;padding:7px">${tidyProduct(it.grade)}${it.thickness ? `<span style="display:block">(${it.thickness})</span>` : ""}${catDesc(it) ? `<span style="display:block;font-size:11px;color:#666">${catDesc(it)}</span>` : ""}</td>
      <td style="text-align:center;border:1px solid #999;padding:7px">${colourCell(it)}</td>
      ${meas ? `<td style="text-align:center;border:1px solid #999;padding:7px">${measureVal(it)}</td>` : ""}
      ${isFins ? "" : `<td style="text-align:center;border:1px solid #999;padding:7px">${sqmtrVal(it)}</td>`}
      <td style="text-align:center;border:1px solid #999;padding:7px">${rate2(it.rate)}</td>
    </tr>`).join("");
    return `<div style="font-weight:bold;margin:12px 0 4px">${g.label}</div>
    <table style="width:100%;border-collapse:collapse;margin:0 0 6px;font-family:Arial;font-size:13px;color:#1a1a1a">
      <thead><tr style="background:#f0f0f0">
        <th style="border:1px solid #999;padding:7px">Sr.No</th><th style="border:1px solid #999;padding:7px">Description</th>
        <th style="border:1px solid #999;padding:7px">Color Code/Series</th>${measHead}${isFins ? "" : `<th style="border:1px solid #999;padding:7px">Rate/Sq.Mtr (INR)</th>`}<th style="border:1px solid #999;padding:7px">${isFins ? "Running Feet (INR)" : "Rate/Sq.Ft (INR)"}</th>
      </tr></thead><tbody>${rowsHtml}</tbody>
    </table>`;
  }).join("");
  return `<div class="page" style="position:relative;width:794px;min-height:1123px;padding:158px 68px 128px;font-family:Arial;font-size:13px;color:#1a1a1a;box-sizing:border-box;background-image:url('${LETTERHEAD}');background-size:794px 1123px;background-repeat:no-repeat">
    <div style="display:flex;justify-content:space-between"><b>DATE: ${q.createdAt || new Date().toLocaleDateString("en-GB")}</b><b>${q.quoteNo || q.id}</b></div>
    <!-- the firm, not the person: "To," addresses the company, and the person
         is named on the Kind Attn line just below -->
    <div style="margin-top:14px"><b>To,</b><br>${q.partyName || q.customer || ""}<br>${(q.address || "").replace(/,/g, ",<br>")}</div>
    <div style="margin-top:10px">Project Name : ${q.projectName || ""}</div>
    ${attnBlock(q)}
    <div style="margin-top:6px"><b>Sub :-Quotation For Eurobond</b></div>
    <p>Sir,<br>In reference to the discussion held with you regarding the said subject, we are pleased to quote our most preferred rates & other terms and conditions for the same as follows.</p>
    <div style="margin:12px 0">${tablesHtml}</div>
    <h3 style="margin:6px 0">Terms & Conditions:-</h3>
    <div>Taxes : ${tc.taxes || ""}</div><div>Freight : ${tc.freight || ""}</div>
    <div>Delivery Time : ${tc.delivery || ""}</div><div>Payment : ${tc.payment || ""}</div>
    <div>Validity : ${tc.validity || ""}</div><div>Billing : ${tc.billing || "Billing will be in Sq. Mt."}</div>
    ${tc.remarks ? `<div>Remarks : ${tc.remarks}</div>` : ""}
    <p><b>Note : Unloading of the material will be in scope of Client.</b></p>
    <p>Anticipating healthy business relation with your esteemed organization.</p>
    <div style="margin-top:22px"><b>Thanks & Regards,</b><br><b>EURO PANEL PRODUCTS LIMITED</b><br>${q.createdBy || ""}<br>${q.createdByDesignation || q.designation || ""}<br>${q.createdByPhone ? "Mob : " + q.createdByPhone : ""}</div>
  </div>`;
}

/* Quotation as HTML string (for mail attachment) — letterhead format */
function quoteHtml(q) {
  const items = qItems(q);
  const tc = q.tc || {};
  const tablesHtml = catGroups(items).map((g) => {
    const meas = hasMeasure(g.category);
    const isFins = g.category === "Fins";
    const measHead = meas ? `<th style="border:1px solid #999;padding:8px">${MEASURE_COL[g.category] || "Size"}</th>` : "";
    const rowsHtml = g.items.map((it, i) => `<tr>
      <td style="text-align:center;border:1px solid #999;padding:8px">${i + 1}</td>
      <td style="text-align:center;border:1px solid #999;padding:8px">${tidyProduct(it.grade)}${it.thickness ? `<br><span>(${it.thickness})</span>` : ""}${catDesc(it) ? `<br><span style="font-size:11px;color:#666">${catDesc(it)}</span>` : ""}</td>
      <td style="text-align:center;border:1px solid #999;padding:8px">${colourCell(it)}</td>
      ${meas ? `<td style="text-align:center;border:1px solid #999;padding:8px">${measureVal(it)}</td>` : ""}
      ${isFins ? "" : `<td style="text-align:center;border:1px solid #999;padding:8px">${sqmtrVal(it)}</td>`}
      <td style="text-align:center;border:1px solid #999;padding:8px">${rate2(it.rate)}</td>
    </tr>`).join("");
    return `<div style="font-weight:bold;margin:12px 0 4px">${g.label}</div>
    <table style="width:100%;border-collapse:collapse;margin:0 0 6px;font-family:Arial;font-size:13px;color:#1a1a1a">
      <thead><tr style="background:#f0f0f0">
        <th style="border:1px solid #999;padding:8px">Sr.No</th><th style="border:1px solid #999;padding:8px">Description</th>
        <th style="border:1px solid #999;padding:8px">Color Code/Series</th>${measHead}${isFins ? "" : `<th style="border:1px solid #999;padding:8px">Rate/Sq.Mtr (INR)</th>`}<th style="border:1px solid #999;padding:8px">${isFins ? "Running Feet (INR)" : "Rate/Sq.Ft (INR)"}</th>
      </tr></thead><tbody>${rowsHtml}</tbody>
    </table>`;
  }).join("");
  return `<html><head><meta charset="utf-8"><title>${q.quoteNo || q.id}</title></head>
  <body style="font-family:Arial;color:#1a1a1a;font-size:13px;max-width:800px;margin:auto;padding:20px">
    <div style="text-align:center;margin-bottom:16px"><img src="https://crm.eurobond.co.in/eurobond-logo.png" style="height:44px" alt="EUROBOND"/></div>
    <div style="display:flex;justify-content:space-between"><b>DATE: ${q.createdAt || new Date().toLocaleDateString("en-GB")}</b><b>${q.quoteNo || q.id}</b></div>
    <!-- the firm, not the person: "To," addresses the company, and the person
         is named on the Kind Attn line just below -->
    <div style="margin-top:14px"><b>To,</b><br>${q.partyName || q.customer || ""}<br>${(q.address || "").replace(/,/g, ",<br>")}</div>
    <div style="margin-top:10px">Project Name : ${q.projectName || ""}</div>
    ${attnBlock(q)}
    <div style="margin-top:6px"><b>Sub :-Quotation For Eurobond</b></div>
    <p>Sir,<br>In reference to the discussion held with you regarding the said subject, we are pleased to quote our most preferred rates & other terms and conditions for the same as follows.</p>
    <div style="margin:12px 0">${tablesHtml}</div>
    <h3>Terms & Conditions:-</h3>
    <div>Taxes : ${tc.taxes || ""}</div><div>Freight : ${tc.freight || ""}</div>
    <div>Delivery Time : ${tc.delivery || ""}</div><div>Payment : ${tc.payment || ""}</div>
    <div>Validity : ${tc.validity || ""}</div><div>Billing : ${tc.billing || "Billing will be in Sq. Mt."}</div>
    ${tc.remarks ? `<div>Remarks : ${tc.remarks}</div>` : ""}
    <p><b>Note : Unloading of the material will be in scope of Client.</b></p>
    <p>Anticipating healthy business relation with your esteemed organization.</p>
    <div style="margin-top:24px"><b>Thanks & Regards,</b><br><b>EURO PANEL PRODUCTS LIMITED</b><br>${q.createdBy || ""}<br>${q.createdByDesignation || q.designation || ""}<br>${q.createdByPhone ? "Mob : " + q.createdByPhone : ""}</div>
  </body></html>`;
}

/* Company-format PDF (print window) — EP/08/160/26-27 numbering, letterhead style */
function downloadQuotePdf(q) {
  const items = qItems(q);
  /* a Running-Feet box (every line in it is Running Feet): drop the Sq.Mtr rate
     column, rename the Sq.Ft rate to "Running/Sq.Ft", and don't tag each line */
  const stripRF = (s) => String(s || "").replace(/\s*\(running\s*feet\)\s*/ig, " ").trim();
  const w = window.open("", "_blank");
  /* one box (table) per category, each with its own heading and Sr.No from 1 */
  const tablesHtml = catGroups(items).map((g) => {
    const acp = g.category === "ACP";
    const isFins = g.category === "Fins";    // flat Running-Feet rate, no Sq.Mtr/Sq.Ft
    const allFins = acp && g.items.length > 0 && g.items.every((it) => it.fins);   // legacy ACP running-feet box
    const meas = !acp;                 // extra Width/Size column for Louvers/Fins/Shapes
    const showSqmtr = !allFins && !isFins;        // Rate/Sq.Mtr on every box except Fins / legacy all-fins
    const rowsHtml = g.items.map((it, i) => `<tr>
      <td class="srno">${i + 1}</td>
      <td class="desc"><span class="gr">${allFins ? stripRF(tidyProduct(it.grade)) : tidyProduct(it.grade)}</span>${it.thickness ? `<span class="thk">(${it.thickness})</span>` : ""}${(!allFins && !isFins && it.fins) ? " (Running Feet)" : ""}</td>
      <td class="colour">${colourCell(it)}</td>
      ${meas ? `<td class="rate">${measureVal(it)}</td>` : ""}
      ${showSqmtr ? `<td class="rate">${sqmtrVal(it)}</td>` : ""}
      <td class="rate">${rate2(it.rate)}</td>
    </tr>`).join("");
    return `<div class="catname">${g.label}</div>
      <table class="items">
        <thead><tr><th>Sr.No</th><th>Description</th><th>Color Code/Series</th>${meas ? `<th>${MEASURE_COL[g.category] || "Size"}</th>` : ""}${showSqmtr ? "<th>Rate/Sq.Mtr</th>" : ""}<th>${allFins ? "Running/Sq.Ft" : isFins ? "Running Feet" : "Rate/Sq.Ft"}</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>`;
  }).join("");
  const tc = q.tc || {};
  w.document.write(`<html><head><title>${q.quoteNo || q.id}</title>
  <style>
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body { margin:0; padding:0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body{font-family:Arial;color:#1a1a1a;font-size:12.5px;width:210mm;position:relative}
    /* Letterhead as a position:fixed image: the browser repaints a fixed element
       on EVERY printed page, so page 2, 3 ... all carry the same letterhead.
       A real <img> (not a CSS background) also survives when the PDF is edited. */
    .lh{position:fixed;top:0;left:0;width:210mm;height:297mm;z-index:0;}
    /* The whole quotation sits inside one table. A table's thead repeats at the
       TOP of every page and its tfoot at the BOTTOM of every page, so these two
       empty bands reserve the letterhead's header/footer area on EVERY page and
       the text can never sit on top of the letterhead. */
    table.sheet{width:100%;border-collapse:collapse;position:relative;z-index:1}
    table.sheet>thead>tr>td{height:34mm;border:none;padding:0}
    table.sheet>tfoot>tr>td{height:30mm;border:none;padding:0}
    table.sheet>tbody>tr>td{border:none;padding:0;vertical-align:top}
    .content{padding:0 16mm}
    .top{display:flex;justify-content:space-between;align-items:flex-start}
    .qno{font-weight:bold}
    /* the products table; its own header row repeats if the table runs onto a
       second page, and a single row is never split across a page break */
    table.items{width:100%;border-collapse:collapse;margin:2px 0 10px}
    /* category heading above each box; stays with its table across page breaks */
    .catname{font-weight:bold;font-size:13px;margin:12px 0 2px;page-break-after:avoid}
    table.items thead{display:table-header-group}
    table.items tr{page-break-inside:avoid}
    table.items td,table.items th{border:1px solid #999;padding:7px 9px;vertical-align:middle;font-family:Arial;font-size:12.5px;color:#1a1a1a}
    table.items th{background:rgba(240,240,240,.85);text-align:center;white-space:nowrap}
    td.srno{text-align:center;width:7%}
    td.desc{text-align:center;width:57%}
    td.colour{text-align:center;width:14%}
    td.rate{text-align:center;width:11%}
    /* terms line up in one column with a clear gap, whatever the label length */
    table.tc{border-collapse:collapse;margin:6px 0 10px;width:100%}
    table.tc td{border:none;padding:3px 0;vertical-align:top;font-size:13px}
    table.tc td.k{width:170px;white-space:nowrap}
    table.tc td.c{width:14px;text-align:center}
    table.tc td.v{padding-left:6px}
    .gr{white-space:nowrap}
    .thk{display:block;margin-top:2px;white-space:nowrap}
    .sign{margin-top:26px;page-break-inside:avoid}
    /* page number, bottom-right of each page, only shown when 2+ pages (added by the script below) */
    .pageno{position:absolute;right:16mm;text-align:right;font-size:10.5px;color:#444}
    h3{margin:6px 0}
    p{margin:8px 0}
  </style></head><body>
    <img class="lh" src="${LETTERHEAD}" alt="" />
    <table class="sheet">
      <thead><tr><td></td></tr></thead>
      <tfoot><tr><td></td></tr></tfoot>
      <tbody><tr><td>
        <div class="content">
          <div class="top">
            <div><b>DATE: ${q.createdAt || new Date().toLocaleDateString("en-GB")}</b></div>
            <div class="qno">${q.quoteNo || q.id}</div>
          </div>
          <div style="margin-top:14px">
            <b>To,</b><br>${tidyName(q.partyName || q.customer || "")}<br>${tidyAddress(q.address)}
          </div>
          <div style="margin-top:10px">Project Name : ${q.projectName || ""}</div>
          ${attnBlock({ ...q, contactName: tidyName(q.contactName || "") })}
          <div style="margin-top:6px"><b>Sub :-Quotation For Eurobond</b></div>
          <p>Sir,<br>In reference to the discusssion held with you regarding the said subject, we are please to quote our most preferred rates & others terms and condition for the same as follows.</p>
          ${tablesHtml}
          <h3>Terms &amp; Conditions:-</h3>
          <table class="tc">
            ${[
              ["Taxes", tc.taxes],
              ["Freight", tc.freight],
              ["Delivery Time", tc.delivery],
              ["Payment", tc.payment],
              ["Validity", tc.validity],
              ["Billing", tc.billing || "Billing will be in Sq. Mt."],
              ...(tc.remarks ? [["Remarks", tc.remarks]] : []),
            ].map(([k, v]) => `<tr><td class="k">${k}</td><td class="c">:</td><td class="v">${v || ""}</td></tr>`).join("")}
          </table>
          <p><b>Note : Unloading of the material will in scope of Client.</b></p>
          <p>Anticipating healthy business relation with your esteemed organization.</p>
          <div class="sign">
            <b>Thanks & Regards,</b><br>
            <b>EURO PANEL PRODUCTS LIMITED</b><br>
            ${q.createdBy || ""}<br>
            ${q.createdByDesignation || q.designation || ""}<br>
            ${q.createdByEmail ? "Email : " + q.createdByEmail + "<br>" : ""}
            ${q.createdByPhone ? "Mob : " + q.createdByPhone : ""}
          </div>
        </div>
      </td></tr></tbody>
    </table>
    <script>(function(){var MM=96/25.4,perPage=(297-34-30)*MM,pageH=297*MM;var c=document.querySelector('.content');if(!c)return;var H=c.scrollHeight;var pages=Math.max(1,Math.ceil((H-2)/perPage));if(pages>1){for(var i=0;i<pages;i++){var d=document.createElement('div');d.className='pageno';d.textContent='Page '+(i+1)+' of '+pages;d.style.top=((i+1)*pageH-14*MM)+'px';document.body.appendChild(d);}}})();<\/script>
  </body></html>`);
  w.document.close();
  setTimeout(() => w.print(), 500);
}

/* Admin direct quotation create — grade/colour cascade from products master */
/* Searchable dropdown — type to filter + select */
export function AdminSearchSelect({ value, onChange, options, placeholder, disabled, getLabel }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const label = getLabel ? getLabel(value) : value;
  const ql = q.trim().toLowerCase();
  const filtered = ql ? options.filter((o) => (getLabel ? getLabel(o) : o).toLowerCase().includes(ql)) : options;
  return (
    <div style={{ position: "relative", marginBottom: 8 }}>
      <div onClick={() => !disabled && setOpen((v) => !v)} style={{ width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: disabled ? "#f0f0f4" : "#fff", cursor: disabled ? "not-allowed" : "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", color: label ? "#1c2340" : "#9aa2bd" }}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label || placeholder}</span>
        <span>▾</span>
      </div>
      {open && !disabled && (
        <div style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, background: "#fff", borderRadius: 10, boxShadow: "0 12px 30px rgba(20,25,60,.25)", zIndex: 60, maxHeight: 240, overflowY: "auto" }}>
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

function AdminQuoteForm({ onClose, onSaved }) {
  /* pre-fill from a customer if the user came here via Customers > Quotation */
  const pf = (() => { try { const v = localStorage.getItem("eb_quote_prefill"); if (v) { localStorage.removeItem("eb_quote_prefill"); return JSON.parse(v); } } catch {} return null; })();
  const [f, setF] = useState({
    partyName: pf?.customer || pf?.party || "", projectName: "", address: pf?.address || "",
    contactName: pf?.contactName || "", contactNumber: pf?.mobile || "", clientEmail: pf?.email || "",
  });
  const [rows, setRows] = useState([{ grade: "", thickness: "", colour: "", colourCode: "", rate: "" }]);
  const [gradeNames, setGradeNames] = useState([]);
  const [colourMap, setColourMap] = useState({});
  const [tc, setTc] = useState({ taxes: "Exclusive 18% GST", freight: "Exclusive", delivery: "15-20 days", payment: "100% advance", validity: "3 days", billing: "Billing will be in Sq. Mt.", remarks: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.productNames && api.productNames().then((d) => setGradeNames(d.names || [])).catch(() => {}); }, []);
  const loadColours = async (name) => {
    if (!name || colourMap[name]) return;
    try { const d = await api.productsByName(name); setColourMap((m) => ({ ...m, [name]: d.rows || [] })); } catch {}
  };
  const setRow = (i, k, v) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  const financialYear = () => {
    const d = new Date(), y = d.getFullYear() % 100, m = d.getMonth();
    return m >= 3 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
  };
  const nextNo = async () => {
    const mm = String(new Date().getMonth() + 1).padStart(2, "0");
    let running = 160;
    try {
      const d = await api.list("quotation", false);
      const nums = (d.records || []).map((r) => { const s = String(r.data?.baseNo || r.data?.quoteNo || ""); const m = s.match(/EP\/\d+\/(\d+)/); return m ? +m[1] : 0; });
      if (nums.length) running = Math.max(running, ...nums) + 1;
    } catch {}
    return `EP/${mm}/${running}/${financialYear()}`;
  };

  const save = async () => {
    if (!f.partyName) { alert("Firm Name required"); return; }
    setBusy(true);
    try {
      const quoteNo = await nextNo();
      const items = rows.filter((r) => r.rate).map((r) => (
        !r.fins
          ? { grade: r.grade, colour: r.colour, colourCode: r.colourCode, thickness: r.thickness, rate: Number(r.rate), ratePerSqm: +(Number(r.rate) * 10.764).toFixed(2) }
          : { grade: r.grade, colour: r.colour, colourCode: r.colourCode, thickness: r.thickness, rate: Number(r.rate), fins: true }
      ));
      await api.create("quotation", {
        ...f, items, tc, quoteNo, baseNo: quoteNo, editCount: 0,
        grade: items[0]?.grade, colour: items[0]?.colour, rate: items[0]?.rate, ratePerSqm: items[0]?.ratePerSqm,
        status: "Pending",
        /* the quotation is created by whoever is logged in — the panel owner
           shows as their own login name, an individual shows as themselves,
           instead of everyone showing "Admin" */
        createdBy: auth.user?.name || "Admin",
        createdById: auth.user?.id || null,
        createdByDesignation: auth.user?.designation || "",
        createdByEmail: auth.user?.email || "",
        createdByMobile: auth.user?.mobile || "",
        createdAt: new Date().toLocaleDateString("en-GB"),
        updatedAt: new Date().toISOString(),
      });
      onSaved();
    } catch (e) { alert(e.message); setBusy(false); }
  };

  const inp = { width: "100%", marginBottom: 10, padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13 };

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>Add Quotation</h3>
          <button className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose}><X size={16} /></button>
        </div>
        <label style={{ fontSize: 12, fontWeight: 700 }}>Firm Name *</label>
        <input value={f.partyName} onChange={(e) => setF({ ...f, partyName: e.target.value })} style={inp} />
        <label style={{ fontSize: 12, fontWeight: 700 }}>Project Name</label>
        <input value={f.projectName} onChange={(e) => setF({ ...f, projectName: e.target.value })} style={inp} />
        <label style={{ fontSize: 12, fontWeight: 700 }}>Address</label>
        <input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} style={inp} />
        <div style={{ display: "flex", gap: 8 }}>
          <div style={{ flex: 1 }}><label style={{ fontSize: 12, fontWeight: 700 }}>Attn</label><input value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} style={inp} /></div>
          <div style={{ flex: 1 }}><label style={{ fontSize: 12, fontWeight: 700 }}>Mobile</label><input value={f.contactNumber} onChange={(e) => setF({ ...f, contactNumber: e.target.value.replace(/\D/g, "") })} style={inp} /></div>
        </div>
        <label style={{ fontSize: 12, fontWeight: 700 }}>Mail ID</label>
        <input type="email" value={f.clientEmail} onChange={(e) => setF({ ...f, clientEmail: e.target.value })} style={inp} />

        <div style={{ fontWeight: 800, fontSize: 13, margin: "10px 0 8px" }}>Items</div>
        {rows.map((r, i) => {
          const colours = colourMap[r.grade] || [];
          const isFins = r.fins;
          return (
            <div key={i} style={{ background: "#f7f9ff", borderRadius: 10, padding: 10, marginBottom: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--muted)" }}>Item {i + 1}</span>
                {rows.length > 1 && <button onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} style={{ background: "none", border: "none", color: "#c03636", fontWeight: 700, fontSize: 11.5, cursor: "pointer" }}>Remove</button>}
              </div>
              {/* grade and colour belong to the item either way — a Running Feet
                  rate is still quoted for a product */}
              {true && (
                <>
                  <AdminSearchSelect value={r.grade} placeholder="— Search & select grade —" options={gradeNames}
                    onChange={(g) => { setRow(i, "grade", g); setRow(i, "colour", ""); setRow(i, "colourCode", ""); setRow(i, "thickness", ""); loadColours(g); }} />
                  <AdminSearchSelect value={r.colourCode ? { code: r.colourCode, colour: r.colour } : null}
                    placeholder={r.grade ? "— Search & select colour —" : "Select grade first"} disabled={!r.grade}
                    options={colours} getLabel={(c) => c ? `${c.code} · ${c.colour}` : ""}
                    onChange={(c) => { setRow(i, "colourCode", c.code); setRow(i, "colour", c.colour); setRow(i, "thickness", c.thickness || ""); }} />
                  {r.thickness && <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>Thickness: {r.thickness}</div>}
                </>
              )}
              {/* one rate, quoted one way or the other — a Running Feet rate used
                  to be a second item row, so the product appeared twice */}
              <div style={{ display: "flex", background: "#eef1ff", borderRadius: 8, padding: 3, marginBottom: 7 }}>
                {[["sqft", "Rate (per Sq.Ft)"], ["rft", "Running Feet Rate"]].map(([k, lbl]) => {
                  const on = k === "rft" ? !!isFins : !isFins;
                  return (
                    <button key={k} type="button" onClick={() => setRow(i, "fins", k === "rft")}
                      style={{ flex: 1, padding: "6px 6px", borderRadius: 6, border: "none", fontWeight: 700, fontSize: 11, cursor: "pointer",
                        background: on ? "var(--navy)" : "transparent", color: on ? "#fff" : "var(--navy)" }}>
                      {lbl}
                    </button>
                  );
                })}
              </div>
              <input inputMode="decimal" value={r.rate} onChange={(e) => setRow(i, "rate", e.target.value.replace(/[^\d.]/g, ""))} placeholder={r.fins ? "Rate (per Running ft ₹)" : "Rate (per sq ft ₹)"} style={{ ...inp, marginBottom: 0 }} />
              {!isFins && r.rate && <div style={{ fontSize: 11, color: "#1f7a44", marginTop: 5, fontWeight: 700 }}>= ₹{(Number(r.rate) * 10.764).toFixed(2)} / sq.mtr</div>}
            </div>
          );
        })}
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <button onClick={() => setRows((rs) => [...rs, { grade: "", thickness: "", colour: "", colourCode: "", rate: "" }])} style={{ flex: 1, padding: 8, borderRadius: 9, border: "1.5px dashed var(--navy)", background: "#fff", color: "var(--navy)", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>➕ Add Item</button>
        </div>

        <div style={{ fontWeight: 800, fontSize: 13, margin: "6px 0 8px" }}>Terms & Conditions</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <div><label style={{ fontSize: 11 }}>Taxes</label><input value={tc.taxes} onChange={(e) => setTc({ ...tc, taxes: e.target.value })} style={inp} /></div>
          <div><label style={{ fontSize: 11 }}>Freight</label><input value={tc.freight} onChange={(e) => setTc({ ...tc, freight: e.target.value })} style={inp} /></div>
          <div><label style={{ fontSize: 11 }}>Delivery</label><input value={tc.delivery} onChange={(e) => setTc({ ...tc, delivery: e.target.value })} style={inp} /></div>
          <div><label style={{ fontSize: 11 }}>Payment</label><input value={tc.payment} onChange={(e) => setTc({ ...tc, payment: e.target.value })} style={inp} /></div>
          <div><label style={{ fontSize: 11 }}>Validity</label><input value={tc.validity} onChange={(e) => setTc({ ...tc, validity: e.target.value })} style={inp} /></div>
        </div>
        <label style={{ fontSize: 11 }}>Remarks</label>
        <input value={tc.remarks} onChange={(e) => setTc({ ...tc, remarks: e.target.value })} style={inp} />

        <button className="btn btn-primary" style={{ width: "100%", marginTop: 8 }} disabled={busy || !f.partyName} onClick={save}>{busy ? "Saving…" : "Save Quotation"}</button>
      </div>
    </div>
  );
}
