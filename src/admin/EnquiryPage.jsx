import { useEffect, useMemo, useRef, useState } from "react";
import { SkeletonRows } from "../components/Loaders.jsx";
import { Edit3, UserPlus, Trash2, Share2, X, Search, Ban, RefreshCw, MessageSquare, Copy, Send } from "lucide-react";
import { PageHead } from "../components/ui.jsx";
import { api, auth } from "../lib/api.js";
import { scopeRows, visibleUsers, hodNamesOf } from "../lib/scope.js";
import { canAdd, canDelete, canModify } from "../lib/perms.js";
import { isPanelAdmin } from "../lib/scope.js";

const LEAD_SOURCES = [
  "IndiaMart", "Social Media", "Direct Call", "Exhibition", "DCCHAT",
  "IndiaMart (ARCHER)", "Google AD (Eurobond)", "Google AD (Archer)",
  "Website Archer", "Website Eurobond", "Display Centers", "WhatsApp Bot", "Export", "Other",
];
/* An export enquiry still came in through one of the ordinary channels — an
   IndiaMart listing, a stand at an exhibition, a direct call — so "Export"
   alone loses where it actually came from. Choosing it asks for that second
   answer, which is kept as subFrom and filtered on its own. */
const EXPORT_SOURCE = "Export";
const SUB_SOURCES = LEAD_SOURCES.filter((x) => x !== EXPORT_SOURCE);
const UOMS = ["Sq.Mtr", "Sq.Ft", "Nos", "Kg", "Ton", "Sheet"];

/* enquiry date (yyyy-mm-dd) for range filter */
const statusBg = (s) => { const st = (s || "pending").toLowerCase(); return st === "win" ? "#e5f9f1" : st === "loss" ? "#fdecec" : st === "assigned" ? "#e8f0ff" : st === "processing" ? "#f3efff" : st === "spam" ? "#fdecec" : "#fef3e2"; };
const statusFg = (s) => { const st = (s || "pending").toLowerCase(); return st === "win" ? "#059669" : st === "loss" ? "#c0392b" : st === "assigned" ? "#2563eb" : st === "processing" ? "#6c5ce7" : st === "spam" ? "#c0392b" : "#c07f00"; };
/* When the enquiry came in.

   IndiaMART records carry it; older ones only have the row's own timestamp,
   which is close enough — that is the moment the sync wrote it. */
function enqTime(r) {
  if (r.time) return r.time;
  const m = String(r.createdAt || "").match(/(\d{1,2}:\d{2})\s*([ap]\.?m\.?)?/i);
  if (m) return (m[1] + " " + (m[2] || "")).trim();
  const c = String(r._created || "");
  if (c.length >= 16) {
    const [h, mi] = c.slice(11, 16).split(":");
    const hr = Number(h);
    const ampm = hr >= 12 ? "pm" : "am";
    const h12 = hr % 12 === 0 ? 12 : hr % 12;
    return `${h12}:${mi} ${ampm}`;
  }
  return "";
}

/* The month as a name, always.

   IndiaMART leads were stored as "Oct" and anything entered or imported here
   as "10", so the column read both ways down the same page. The name is shown
   whichever way it was stored, and new rows are written as the name. */
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function monthLabel(r) {
  const raw = String(r.month ?? "").trim();
  if (/^\d{1,2}$/.test(raw)) return MONTH_NAMES[Number(raw) - 1] || raw;
  if (raw) return raw.slice(0, 3);
  const c = String(r._created || "");
  if (c.length >= 7) return MONTH_NAMES[Number(c.slice(5, 7)) - 1] || "";
  return "";
}

function enqDate(r) {
  /* prefer the actual enquiry/lead date over the sync (_created) date */
  if (r.date) {
    const p = String(r.date).split(/[-/]/);
    if (p.length === 3 && p[2].length === 4) return `${p[2]}-${p[1].padStart(2, "0")}-${p[0].padStart(2, "0")}`;
    if (p.length === 3 && p[0].length === 4) return `${p[0]}-${p[1].padStart(2, "0")}-${p[2].padStart(2, "0")}`;
  }
  if (r.enquiryDate) return String(r.enquiryDate).slice(0, 10);
  if (r._created) return String(r._created).slice(0, 10);
  return null;
}

/* How far back the admin Enquiry list keeps IndiaMart leads loaded.  The list
   used to pull only the newest 500 rows with no date cut, so as fresh leads
   arrived the oldest fell out of view and the start date kept creeping forward.
   Now it loads a fixed date window (every page of it) so the same ~2 months of
   backup is always there, and nothing already assigned ever drops off. */
const ENQ_WINDOW_DAYS = 75;                 // a little over the 1½ months we must always show
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
const minusDays = (ymd, n) => { const d = new Date(ymd); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };

/* Split one CSV line into its fields.

   A pattern asking for at least one character between commas drops an empty
   field altogether, which shifted every later value one column to the left —
   so a sheet with a blank cell imported the wrong thing into every column
   after it. This walks the line, keeping empty fields empty and commas inside
   quotes part of their value. */
function csvFields(line) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/* A long enquiry message in a table cell.

   The IndiaMART text runs to six or seven lines and arrives as HTML with <br>
   between them, which stretched the column across the screen and printed the
   tags as text. A short preview is shown with "read more" to open the rest in
   place, and the markup is turned back into line breaks. */
function LongCell({ text, limit = 90 }) {
  const [open, setOpen] = useState(false);
  const clean = String(text || "")
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .trim();
  if (!clean) return "—";
  if (clean.length <= limit) return <span style={{ whiteSpace: "pre-line" }}>{clean}</span>;
  const link = { color: "var(--accent)", cursor: "pointer", fontWeight: 700, fontSize: 11.5 };
  return (
    <span style={{ whiteSpace: "pre-line" }}>
      {open ? clean : clean.slice(0, limit).trimEnd() + "… "}
      <span onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }} style={link}>
        {open ? " read less" : "read more"}
      </span>
    </span>
  );
}

/* Enquiry (admin) — BreezeCRM style. India Mart + manual leads, assign to sales person. */
export default function EnquiryPage() {
  const [rows, setRows] = useState(null);
  const [users, setUsers] = useState([]);
  const [colSearch, setColSearch] = useState({});
  const [search, setSearch] = useState("");
  const [sourceSel, setSourceSel] = useState([...LEAD_SOURCES]);   // Enquiry From dropdown
  const [subSel, setSubSel] = useState([...SUB_SOURCES]);          // Sub From, for exports
  const [subOpen, setSubOpen] = useState(false);
  const subRef = useRef(null);
  const [srcOpen, setSrcOpen] = useState(false);
  const srcRef = useRef(null);
  /* close the "Enquiry From" dropdown when clicking anywhere outside it */
  useEffect(() => {
    if (!srcOpen) return;
    const onDoc = (e) => { if (srcRef.current && !srcRef.current.contains(e.target)) setSrcOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [srcOpen]);
  useEffect(() => {
    if (!subOpen) return;
    const onDoc = (e) => { if (subRef.current && !subRef.current.contains(e.target)) setSubOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [subOpen]);
  const [fromDate, setFromDate] = useState(() => new Date().toISOString().slice(0, 10));   // default: today; admin widens it by hand
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  /* Several states at once: one person covers more than one, and picking them
     one at a time meant running the same report over and over. Empty means all. */
  const [stateSel, setStateSel] = useState([]);
  const [stOpen, setStOpen] = useState(false);
  const [fHod, setFHod] = useState("");
  const [fUser, setFUser] = useState("");
  const stRef = useRef(null);
  useEffect(() => {
    if (!stOpen) return;
    const onDoc = (e) => { if (stRef.current && !stRef.current.contains(e.target)) setStOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [stOpen]);
  const today = new Date().toISOString().slice(0, 10);
  const [applied, setApplied] = useState({ from: today, to: today, sources: [...LEAD_SOURCES], shown: false });   // data shows only after Show is clicked
  const [tab, setTab] = useState("Enquiries");   // status tabs
  const [showAdd, setShowAdd] = useState(false);
  const [editRow, setEditRow] = useState(null);
  const [viewRow, setViewRow] = useState(null);
  const [msgFor, setMsgFor] = useState(null);
  const [imSync, setImSync] = useState(false);

  const syncIndiamart = async () => {
    setImSync(true);
    try {
      const r = await api.indiamartSync();
      const errs = (r.errors && r.errors.length) ? "\n\nNote: " + r.errors.join("; ") : "";
      alert(`IndiaMart sync done.\nFetched: ${r.fetched || 0}\nNew leads added: ${r.added || 0}${errs}`);
      load();
    } catch (e) { alert("Sync failed: " + e.message); }
    setImSync(false);
  };
  const [assignFor, setAssignFor] = useState(null);
  const [reassign, setReassign] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const TABS = ["Enquiries", "Pending to Assign", "Assigned", "Processing", "Pending", "Spam", "Duplicate", "Reassign", "Win", "Loss"];

  /* the oldest date currently pulled from the server; lets a plain load()
     after assign / delete / sync keep whatever window the admin last opened */
  const loadedFrom = useRef(null);
  const load = (fromD) => {
    const from = fromD || loadedFrom.current || daysAgo(ENQ_WINDOW_DAYS);
    loadedFrom.current = from;
    /* listAll walks every page, so the whole window loads — not just the
       newest 500 — and assigned leads never roll out of sight */
    return api.listAll("enquiry", false, { from, limit: 1000 })
      .then((d) => setRows((d.records || []).map((r) => ({ ...r.data, _id: r.id, _created: r.created_at }))))
      .catch(() => setRows([]));
  };
  /* Admin is kept in the list now — enquiries can be assigned to an admin too. */
  useEffect(() => { load(); api.listUsers().then((d) => setUsers(d.users || d.records || [])).catch(() => {}); }, []);

  /* auto-sync IndiaMart leads once per hour when admin opens Enquiry */
  useEffect(() => {
    const key = "imSync_" + new Date().toISOString().slice(0, 13);   // per hour
    if (!localStorage.getItem(key)) {
      api.indiamartSync().then((r) => { localStorage.setItem(key, "1"); if (r.added > 0) load(); }).catch(() => {});
    }
  }, []);

  /* The same buyer sent twice.

     IndiaMART delivers the same enquiry more than once, so a number that
     appears on more than one row is flagged — those rows are shown in red
     until somebody moves the extra ones to Duplicate. A row already marked is
     left out of the count, so the one that is kept stops being red once its
     copies have been moved away. */
  const dupNumbers = useMemo(() => {
    const seen = {};
    (rows || []).forEach((r) => {
      if (r.isDuplicate) return;
      const n = String(r.contact || r.phone || "").replace(/\D/g, "").slice(-10);
      if (n.length < 10) return;
      seen[n] = (seen[n] || 0) + 1;
    });
    return new Set(Object.keys(seen).filter((n) => seen[n] > 1));
  }, [rows]);

  const isDupRow = (r) => {
    if (r.isDuplicate) return false;
    const n = String(r.contact || r.phone || "").replace(/\D/g, "").slice(-10);
    return n.length === 10 && dupNumbers.has(n);
  };

  /* Has the person it went to said anything at all?

     A remark, a next call or visit, or a message from them all count. Nothing
     at the slightest means it is still sitting with them untouched. */
  const heardBack = (r) => {
    if (String(r.lastRemark || "").trim()) return true;
    if (Array.isArray(r.remarks) && r.remarks.length) return true;
    if (r.nextFollowDate || r.nextDate) return true;
    const c = Array.isArray(r.chat) ? r.chat : [];
    return c.some((m) => m && !m.admin);
  };

  const matchesTab = (r, t) => {
    const st = (r.status || "Pending").toLowerCase();
    const assignedTo = r.assignedTo || r.passto || "";
    const dup = !!r.isDuplicate;
    /* a copy is not work waiting to be done, so it only shows under Duplicate */
    if (dup && t !== "Duplicate" && t !== "Enquiries") return false;
    switch (t) {
      case "Enquiries": return true;
      /* nobody on it yet. Spam and closed ones are not waiting to be given to
         anyone, so they stay out of this list. */
      case "Pending to Assign":
        return !assignedTo && st !== "spam" && st !== "win" && st !== "loss";
      case "Assigned": return st === "assigned";
      /* they have entered a remark or a next call — it is moving */
      case "Processing": return st === "processing" || (!!assignedTo && heardBack(r) && st !== "spam" && st !== "win" && st !== "loss");
      /* given to someone and still not a word back from them */
      case "Pending": return !!assignedTo && !heardBack(r) && st !== "spam" && st !== "win" && st !== "loss";
      case "Spam": return st === "spam";
      case "Duplicate": return dup;
      case "Reassign": return !!r.reassigned;
      case "Win": return st === "win";
      case "Loss": return st === "loss";
      default: return true;
    }
  };

  /* Everything the filters leave, before the tab is applied — so each tab can
     say how many it holds without the tabs disagreeing with the table. */
  const scoped = useMemo(() => {
    let l = rows || [];
    if (!applied.shown) return [];   // nothing until Show is clicked
    l = scopeRows(l, users, ["assignedTo", "assigned_to", "createdBy", "by"]);   // role visibility
    /* Enquiry From (applied via Show) */
    if (applied.sources.length < LEAD_SOURCES.length) l = l.filter((r) => applied.sources.includes(r.leadFrom || r.leadSource));
    /* narrowing an export by where it actually came from; leads that are not
       exports are untouched by it */
    if (applied.subs && applied.subs.length && applied.subs.length < SUB_SOURCES.length) {
      l = l.filter((r) => (r.leadFrom || r.leadSource) !== EXPORT_SOURCE || applied.subs.includes(r.subFrom || ""));
    }
    /* date range (applied via Show) */
    if (applied.from) l = l.filter((r) => { const d = enqDate(r); return d && d >= applied.from; });
    if (applied.to) l = l.filter((r) => { const d = enqDate(r); return d && d <= applied.to; });
    if (stateSel.length) l = l.filter((r) => stateSel.includes(r.state || ""));
    if (fUser) l = l.filter((r) => [r.assignedTo, r.passto, r.createdBy, r.by].filter(Boolean).includes(fUser));
    if (fHod) {
      const mgrOf = {}; (users || []).forEach((u) => { if (u.name) mgrOf[String(u.name).toLowerCase()] = u.manager || ""; });
      l = l.filter((r) => { const a = r.assignedTo || r.passto || r.createdBy || r.by || ""; return a && String(mgrOf[String(a).toLowerCase()] || "").toLowerCase() === String(fHod).toLowerCase(); });
    }
    if (search) {
      const q = search.toLowerCase();
      l = l.filter((r) => {
        if (Object.values(r).some((v) => String(v ?? "").toLowerCase().includes(q))) return true;
        /* also match the assigned person's employee code + name from users */
        const names = [r.assignedTo, r.passto, r.createdBy, r.by].filter(Boolean);
        for (const who of names) {
          const u = users.find((x) => x.name === who || x.name === String(who).trim());
          if (u) {
            const codes = [u.code, u.empCode, u.data?.code, u.data?.empCode].filter(Boolean).map((c) => String(c).toLowerCase());
            if (codes.some((c) => c.includes(q))) return true;
          }
        }
        return false;
      });
    }
    Object.entries(colSearch).forEach(([k, v]) => {
      const vv = String(v || "").toLowerCase();
      if (vv) l = l.filter((r) => String(r[k] ?? "").toLowerCase().includes(vv));
    });
    return l;
  }, [rows, search, colSearch, applied, users, stateSel, fHod, fUser]);

  const list = useMemo(() => scoped.filter((r) => matchesTab(r, tab)), [scoped, tab]);
  const tabCounts = useMemo(() => {
    const m = {};
    TABS.forEach((t) => { m[t] = scoped.filter((r) => matchesTab(r, t)).length; });
    return m;
  }, [scoped]);

  /* The introduction, sent from the server.

     It used to open WhatsApp Web with the message typed out, which meant it
     left from whichever account the person at the keyboard was signed in to
     rather than from the company's number — and the "only once" rule was a
     hidden button, which is not a rule. The server sends it on the approved
     template and refuses a second one, so two people clicking at the same
     moment cannot send it twice. */
  const [introBusy, setIntroBusy] = useState(null);
  const sendIntro = async (r) => {
    const person = String(r.assignedTo || r.passto || "").trim();
    if (!person) { alert("Assign this enquiry to a sales person first."); return; }
    const num = String(r.contact || r.phone || "").replace(/\D/g, "");
    if (num.length < 10) { alert("This enquiry has no valid mobile number."); return; }
    if (!window.confirm(`Send ${person}'s contact details to ${r.company || r.customer || "this customer"} on WhatsApp?\n\nIt goes from the company WhatsApp number, and can only be sent once.`)) return;

    setIntroBusy(r._id);
    try {
      const d = await api.enquiryIntro(r._id);
      const at = d.at ? new Date(d.at).toLocaleString("en-IN") : new Date().toLocaleString("en-IN");
      setRows((list) => (list || []).map((x) => (x._id === r._id ? { ...x, introSentAt: at, introPerson: d.person || person } : x)));
      alert(d.already
        ? `Already sent on ${at}${d.person ? " — " + d.person + "'s details" : ""}.`
        : `Sent. ${d.person || person}'s details have gone to the customer.`);
    } catch (e) {
      alert("Could not send: " + (e && e.message ? e.message : e));
    }
    setIntroBusy(null);
  };

  const applyShow = () => {
    /* if the admin asks for a date older than what is already loaded, pull that
       wider window from the server (7-day buffer covers lead-date vs sync-date skew) */
    if (!loadedFrom.current || fromDate < loadedFrom.current) load(minusDays(fromDate, 7));
    setApplied({ from: fromDate, to: toDate, sources: [...sourceSel], subs: [...subSel], shown: true });
    setPage(1);
  };

  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const pageRows = list.slice((page - 1) * pageSize, page * pageSize);

  const toggle = (id) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = () => setSelected((s) => s.size === pageRows.length ? new Set() : new Set(pageRows.map((r) => r._id)));

  const del = async (r) => { if (!confirm(`Delete enquiry from ${r.company || r.customer || "this lead"}?`)) return; try { await api.remove("enquiry", r._id); load(); } catch (e) { alert(e.message); } };

  const doAssign = async (userId, userName, isReassign) => {
    if (!window.confirm(`${isReassign ? "Re-Assign" : "Assign"} to ${userName}?`)) return;
    const ids = assignFor === "bulk" ? [...selected] : [assignFor._id || assignFor.id];
    try {
      for (const id of ids) {
        const row = (rows || []).find((r) => (r._id || r.id) === id);
        if (!row) continue;
        const assignee = (users || []).find((u) => (u.name || u.data?.name) === userName);
        const hodName = assignee ? (assignee.manager || assignee.manager_name || assignee.hod || assignee.reportingManager || assignee.data?.manager || "") : "";
        await api.update("enquiry", id, {
          ...row, assignedTo: userName, assignedToId: userId,
          passto: userName, hod: hodName || row.hod || "",
          status: "Assigned",
          assignDate: new Date().toLocaleDateString("en-GB"),
          assignTime: new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
          /* which backend login did this — about ten people share the panel */
          assignedBy: auth.user?.name || auth.user?.username || "Admin",
          reassigned: isReassign ? true : !!row.reassigned,
          reassignDate: isReassign ? new Date().toLocaleDateString("en-GB") : (row.reassignDate || ""),
        });
        try { await api.create("notification", { title: isReassign ? "Enquiry Re-Assigned" : "New Enquiry Assigned", message: `${row.company || row.customer || "A lead"} enquiry assigned to you.`, to: userName, forUser: userId, link: "/app/m/enquiry", at: new Date().toISOString() }); } catch {}
      }
      setAssignFor(null); setReassign(false); setSelected(new Set()); load();
    } catch (e) { alert(e.message); }
  };

  const exportCsv = () => {
    const head = ["Sl#", "Lead From", "Sub From", "Year", "Month", "Date", "Time", "Company", "Contact Person", "Contact", "Email", "State", "Area", "Full Address", "HOD", "Passto", "Product Required", "Quantity", "UOM", "Panel Thickness", "Coil Thickness", "Grade", "Enquiry Details", "Status", "Assign Date", "Assign Time", "Assigned By", "Last Remark", "Amount", "Order (Sq. Meter)", "Attachment Link"];
    const invLink = (r) => r.winInvoice || ((r.winInvoices || []).find((x) => x.url) || {}).url || "";
    const body = list.map((r, i) => [i + 1, r.leadFrom || r.leadSource, r.subFrom || "", r.year, monthLabel(r), r.date, enqTime(r), r.company || r.customer, r.contactPerson || "", r.contact || r.phone, r.email, r.state, r.area || r.city, r.address || r.fullAddress || "", r.hod, r.passto || r.assignedTo, r.product, r.quantity || "", r.uom || "", r.panelThickness || "", r.coilThickness || "", r.grade || "", r.enquiryDetails, r.status || "Pending", r.assignDate, r.assignTime || "", r.assignedBy || "", r.lastRemark || "", r.winAmount || "", r.winSqm || "", invLink(r)]);
    const csv = [head, ...body].map((row) => row.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    /* ﻿ = UTF-8 BOM so Excel reads ₹ and other characters correctly
       (without it ₹ turned into "â‚¹") */
    a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = "enquiries.csv"; a.click();
  };

  const downloadFormat = () => {
    /* all enquiry fields + a sample row */
    const head = ["Date", "Customer Name", "Contact Person", "Phone No", "Email",
      "State", "Area", "Location", "Full Address", "Lead From", "Sub From", "Product Required", "Quantity", "UOM",
      "Order Value", "Enquiry Details", "HOD", "Passto", "Status"];
    const sample = [new Date().toISOString().slice(0, 10), "ABC Constructions", "Ramesh Kumar",
      "9876543210", "ramesh@example.com", "Telangana", "Hyderabad", "Banjara Hills",
      "Plot 14, Road No 2, Banjara Hills, Hyderabad, Telangana - 500034",
      "IndiaMart", "", "4MM ACP", "500", "Sq.Mtr", "250000", "Needs quotation for facade",
      "HOD Name", "Sales Person Name", "Pending"];
    const csv = [head, sample].map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(",")).join("\n") + "\n";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "enquiry_import_format.csv"; a.click();
  };

  const importFile = async (file) => {
    if (!file) return;
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      const header = csvFields(lines[0]).map((h) => h.toLowerCase());
      const idx = (k) => header.findIndex((h) => h.includes(k));
      let ok = 0;
      for (let i = 1; i < lines.length; i++) {
        const cols = csvFields(lines[i]);
        const g = (k) => { const j = idx(k); return j >= 0 ? cols[j] : ""; };
        const cust = g("customer") || g("company");
        if (!cust) continue;
        const now = new Date();
        await api.create("enquiry", {
          date: g("date") || now.toLocaleDateString("en-GB"), year: String(now.getFullYear()), month: MONTH_NAMES[now.getMonth()],
          company: cust, customer: cust, contactPerson: g("contact person"), contact: g("phone"), phone: g("phone"),
          email: g("email"), area: g("location") || g("area"),
          /* the state was never read from the sheet, so every imported enquiry
             arrived with none and fell out of the State filter */
          state: g("state"),
          /* the full address as the enquiry gave it, pincode included */
          address: g("full address") || g("address"),
          leadFrom: g("lead from") || "Other",
          subFrom: g("sub from") || "",
          product: g("product"), quantity: g("quantity"), uom: g("uom"), orderValue: g("order value"),
          enquiryDetails: g("enquiry details"), status: "Pending",
        });
        ok++;
      }
      alert(`Imported ${ok} enquiries.`);
      load();
    } catch (e) { alert("Import failed: " + e.message); }
  };

  const th = { padding: "10px 10px", fontWeight: 800, fontSize: 11.5, color: "#fff", textAlign: "left", whiteSpace: "nowrap" };
  const td = { padding: "9px 10px", fontSize: 12.5, borderBottom: "1px solid #eef1f8", whiteSpace: "nowrap" };

  const iconBtn = (bg) => ({ width: 30, height: 30, borderRadius: "50%", border: "none", display: "inline-grid", placeItems: "center", cursor: "pointer", color: "#fff", background: bg, marginRight: 5 });

  return (
    <div>
      <PageHead crumb="SFA" title="Enquiry List" actions={
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-soft" onClick={load} title="Reload from the server">↻ Refresh</button>
          {/* Raising an enquiry by hand is office work — a field manager reads
              this list and assigns from it, they do not create leads here. */}
          {isPanelAdmin() && canAdd("Enquiry") && <button className="btn" style={{ background: "#22a45d", color: "#fff", borderColor: "transparent" }} onClick={() => setShowAdd(true)}>Add New</button>}
          {canModify("Enquiry") && <button className="btn" style={{ background: "#3fb6d3", color: "#fff", borderColor: "transparent" }} disabled={selected.size === 0} onClick={() => setAssignFor("bulk")}>Bulk Assign</button>}
          {canModify("Enquiry") && <button className="btn btn-primary" disabled={selected.size === 0} onClick={() => { setReassign(true); setAssignFor("bulk"); }}>Bulk Re-Assign</button>}
          <button className="btn" style={{ background: "#2b6fb8", color: "#fff", borderColor: "transparent" }} onClick={downloadFormat}>Download Format</button>
          <label className="btn" style={{ background: "#1f3a68", color: "#fff", borderColor: "transparent", cursor: "pointer" }}>Import File<input type="file" accept=".csv" hidden onChange={(e) => importFile(e.target.files[0])} /></label>
        </div>
      } />

      {/* status tabs */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
        {TABS.map((t) => {
          const on = tab === t;
          return <button key={t} onClick={() => { setTab(t); setPage(1); }}
            style={{ padding: "8px 14px", borderRadius: 10, fontSize: 12.5, fontWeight: 700, cursor: "pointer", border: "1px solid " + (on ? "#2b6fb8" : "#ccd2e6"), background: on ? "linear-gradient(135deg,#1f3a68,#2b6fb8)" : "#fff", color: on ? "#fff" : "#5a6484" }}>
            {t} <span style={{ opacity: 0.85, fontWeight: 800 }}>({tabCounts[t] || 0})</span>
          </button>;
        })}
      </div>

      {/* filters row: Enquiry From dropdown + date range + Show */}
      <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 14, background: "#fff", padding: 14, borderRadius: 12, boxShadow: "var(--shadow-3d)" }}>
        <div ref={srcRef} style={{ position: "relative", minWidth: 240 }}>
          <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>Enquiry From</label>
          <div onClick={() => setSrcOpen((v) => !v)} style={{ padding: "9px 12px", borderRadius: 9, border: "1px solid #dde2ef", fontSize: 12.5, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", background: "#fff" }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 200 }}>
              {sourceSel.length === LEAD_SOURCES.length ? "All" : sourceSel.length === 0 ? "None" : sourceSel.join(", ")}
            </span>
            <span style={{ marginLeft: 8 }}>▾</span>
          </div>
          {srcOpen && (
            <div style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, background: "#fff", borderRadius: 10, boxShadow: "0 12px 30px rgba(20,25,60,.25)", zIndex: 50, padding: 8, maxHeight: 280, overflowY: "auto" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
                <input type="checkbox" checked={sourceSel.length === LEAD_SOURCES.length} onChange={(e) => setSourceSel(e.target.checked ? [...LEAD_SOURCES] : [])} /> All
              </label>
              <div style={{ borderTop: "1px solid #eef1f8", margin: "4px 0" }} />
              {LEAD_SOURCES.map((s) => (
                <label key={s} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", fontSize: 12.5, cursor: "pointer" }}>
                  <input type="checkbox" checked={sourceSel.includes(s)} onChange={(e) => setSourceSel((f) => e.target.checked ? [...f, s] : f.filter((x) => x !== s))} /> {s}
                </label>
              ))}
            </div>
          )}
        </div>
        {/* only worth showing when exports are part of what is being asked for */}
        {sourceSel.includes(EXPORT_SOURCE) && (
          <div ref={subRef} style={{ position: "relative", minWidth: 220 }}>
            <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>Sub From (Export)</label>
            <div onClick={() => setSubOpen((v) => !v)} style={{ padding: "9px 12px", borderRadius: 9, border: "1px solid #dde2ef", fontSize: 12.5, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", background: "#fff" }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 180 }}>
                {subSel.length === SUB_SOURCES.length ? "All" : subSel.length === 0 ? "None" : subSel.join(", ")}
              </span>
              <span style={{ marginLeft: 8 }}>▾</span>
            </div>
            {subOpen && (
              <div style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, background: "#fff", borderRadius: 10, boxShadow: "0 12px 30px rgba(20,25,60,.25)", zIndex: 50, padding: 8, maxHeight: 280, overflowY: "auto" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
                  <input type="checkbox" checked={subSel.length === SUB_SOURCES.length} onChange={(e) => setSubSel(e.target.checked ? [...SUB_SOURCES] : [])} /> All
                </label>
                <div style={{ borderTop: "1px solid #eef1f8", margin: "4px 0" }} />
                {SUB_SOURCES.map((x) => (
                  <label key={x} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", fontSize: 12.5, cursor: "pointer" }}>
                    <input type="checkbox" checked={subSel.includes(x)} onChange={(e) => setSubSel((f) => e.target.checked ? [...f, x] : f.filter((y) => y !== x))} /> {x}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        <div>
          <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>From Date</label>
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} style={{ padding: "9px 12px", borderRadius: 9, border: "1px solid #dde2ef", fontSize: 12.5 }} />
        </div>
        <div>
          <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>To Date</label>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} style={{ padding: "9px 12px", borderRadius: 9, border: "1px solid #dde2ef", fontSize: 12.5 }} />
        </div>
        <div ref={stRef} style={{ position: "relative", minWidth: 220 }}>
          <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>State</label>
          <div onClick={() => setStOpen((v) => !v)} style={{ padding: "9px 12px", borderRadius: 9, border: "1px solid #dde2ef", fontSize: 12.5, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", background: "#fff" }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 180 }}>
              {stateSel.length === 0 ? "All States" : stateSel.join(", ")}
            </span>
            <span style={{ marginLeft: 8 }}>▾</span>
          </div>
          {stOpen && (
            <div style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, background: "#fff", borderRadius: 10, boxShadow: "0 12px 30px rgba(20,25,60,.25)", zIndex: 50, padding: 8, maxHeight: 280, overflowY: "auto" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
                <input type="checkbox" checked={stateSel.length === 0} onChange={() => setStateSel([])} /> All States
              </label>
              <div style={{ borderTop: "1px solid #eef1f8", margin: "4px 0" }} />
              {[...new Set((rows || []).map((r) => r.state).filter(Boolean))].sort().map((s) => (
                <label key={s} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", fontSize: 12.5, cursor: "pointer" }}>
                  <input type="checkbox" checked={stateSel.includes(s)}
                    onChange={(e) => setStateSel((f) => e.target.checked ? [...f, s] : f.filter((x) => x !== s))} /> {s}
                </label>
              ))}
            </div>
          )}
        </div>
        <div>
          <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>HOD</label>
          <select value={fHod} onChange={(e) => setFHod(e.target.value)} style={{ padding: "9px 12px", borderRadius: 9, border: "1px solid #dde2ef", fontSize: 12.5, background: "#fff" }}>
            <option value="">All HODs</option>
            {hodNamesOf(users).map((h) => <option key={h}>{h}</option>)}
          </select>
        </div>
        <div>
          <label style={{ fontSize: 11.5, fontWeight: 700, display: "block", marginBottom: 4 }}>User</label>
          <select value={fUser} onChange={(e) => setFUser(e.target.value)} style={{ padding: "9px 12px", borderRadius: 9, border: "1px solid #dde2ef", fontSize: 12.5, background: "#fff" }}>
            <option value="">All Users</option>
            {visibleUsers(users).map((u) => u.name).filter(Boolean).sort().map((n) => <option key={n}>{n}</option>)}
          </select>
        </div>
        <button className="btn" style={{ background: "#22a45d", color: "#fff", borderColor: "transparent" }} onClick={applyShow}>Show</button>
        <button className="btn btn-soft" onClick={exportCsv}>Export to Excel</button>
      </div>

      <div style={{ position: "relative", marginBottom: 12 }}>
        <Search size={15} style={{ position: "absolute", left: 12, top: 12, color: "#9aa2bd" }} />
        <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Enter text to search..." style={{ width: "100%", padding: "10px 12px 10px 34px", borderRadius: 10, border: "1px solid #dde2ef", fontSize: 13 }} />
      </div>

      <div style={{ background: "#fff", borderRadius: 14, overflow: "hidden", boxShadow: "var(--shadow-3d)" }}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 1400 }}>
            <thead>
              <tr style={{ background: "linear-gradient(135deg,#1f3a68,#2b6fb8)" }}>
                <th style={th}><input type="checkbox" checked={pageRows.length > 0 && selected.size === pageRows.length} onChange={toggleAll} /></th>
                <th style={th}>Action</th>
                {["Sl#", "Lead From", "Year", "Month", "Date", "Time", "Company Name", "Contact number", "Contact Person", "Email Id", "State", "Area", "Full Address", "Product Request", "Enquiry details", "HOD", "Passto", "Status", "Last Remark", "Next Call / Visit", "Assign Date", "Assign Time", "Assigned By"].map((h) => <th key={h} style={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows === null ? (
                applied.shown
                  ? <SkeletonRows cols={24} rows={8} />
                  : <tr><td colSpan={24} style={{ padding: 40, textAlign: "center", color: "var(--muted)" }}>Select date & Enquiry From, then click Show to load enquiries.</td></tr>
              ) : pageRows.length === 0 ? (
                <tr><td colSpan={24} style={{ padding: 40, textAlign: "center", color: "var(--muted)" }}>{applied.shown ? "No enquiries found for the selected date / filter." : "Select date & Enquiry From, then click Show to load enquiries."}</td></tr>
              ) : pageRows.map((r, i) => (
                <tr key={r._id} style={{
                  background: selected.has(r._id) ? "#eef5ff" : isDupRow(r) ? "#fdeeee" : "#fff",
                  /* the same number on more than one row — in red until the
                     extra ones are moved to Duplicate */
                  color: isDupRow(r) ? "#c0392b" : "inherit",
                  fontWeight: isDupRow(r) ? 700 : 400,
                }}>
                  <td style={td}><input type="checkbox" checked={selected.has(r._id)} onChange={() => toggle(r._id)} /></td>
                  <td style={td}>
                    <div style={{ display: "flex", alignItems: "center" }}>
                      {/* What this role may do, from Roles & Permission. Every
                          one of these showed for everyone, so a role with only
                          View ticked could still edit, reassign and delete. */}
                      {canModify("Enquiry") && <button title="Edit" style={iconBtn("#22a45d")} onClick={() => setEditRow(r)}><Edit3 size={14} /></button>}
                      {/* Assign is for a lead nobody is on yet. Once somebody
                          has it, the button beside this one is Re-Assign, and
                          two buttons for the same job only invited the wrong
                          one to be pressed. */}
                      {!(r.assignedTo || r.passto) && canModify("Enquiry") && <button title="Assign" style={iconBtn("#e8833a")} onClick={() => { setReassign(false); setAssignFor(r); }}><UserPlus size={14} /></button>}
                      <button title="Message" style={iconBtn("#0b6cb0")} onClick={() => setMsgFor(r)}><MessageSquare size={14} /></button>
                      {/* Tell the customer who will be calling them.

                          Only once the lead has actually been given to
                          somebody — there is nobody to introduce before that —
                          and only once, because the button goes as soon as it
                          has been used. Two people clicking twice used to mean
                          the customer got the same introduction four times. */}
                      {(r.assignedTo || r.passto) && !r.introSentAt && (
                        <button title="Send the customer their sales contact on WhatsApp"
                          style={iconBtn("#25d366")} disabled={introBusy === r._id} onClick={() => sendIntro(r)}>
                          {introBusy === r._id ? "…" : <Send size={14} />}
                        </button>
                      )}
                      {r.introSentAt && (
                        <span title={`Contact details sent ${r.introSentAt}`}
                          style={{ ...iconBtn("#8a8f9e"), cursor: "default", display: "inline-grid", placeItems: "center" }}>✓</span>
                      )}
                      {canDelete("Enquiry") && <button title="Delete" style={iconBtn("#e5484d")} onClick={() => del(r)}><Trash2 size={14} /></button>}
                      {(r.assignedTo || r.passto) && canModify("Enquiry") && <button title="Re-Assign" style={iconBtn("#6c5ce7")} onClick={() => { setReassign(true); setAssignFor(r); }}><RefreshCw size={14} /></button>}
                      {canModify("Enquiry") && <button title={r.isDuplicate ? "Move out of Duplicate" : "Move to Duplicate"}
                        style={iconBtn(r.isDuplicate ? "#8a8f9e" : "#b8860b")}
                        onClick={async () => {
                          const was = !!r.isDuplicate;
                          if (!window.confirm(was ? "Move this enquiry out of Duplicate?" : "Move this enquiry to Duplicate?")) return;
                          try {
                            await api.update("enquiry", r._id || r.id, { ...r, isDuplicate: !was });
                            load();
                          } catch (e) { alert(e.message); }
                        }}><Copy size={14} /></button>}
                      {canModify("Enquiry") && <button title={String(r.status).toLowerCase() === "spam" ? "Remove from Spam" : "Mark as Spam"}
                        style={iconBtn(String(r.status).toLowerCase() === "spam" ? "#8a8f9e" : "#c0392b")}
                        onClick={async () => {
                          const isSpam = String(r.status).toLowerCase() === "spam";
                          if (!window.confirm(isSpam ? "Remove this enquiry from Spam?" : "Mark this enquiry as Spam?")) return;
                          try {
                            await api.update("enquiry", r._id || r.id, { ...r, status: isSpam ? (r.assignedTo || r.passto ? "Assigned" : "Pending") : "Spam", spamBy: isSpam ? "" : (auth.user?.name || auth.user?.username || "Admin"), spamAt: isSpam ? "" : new Date().toLocaleString("en-IN") });
                            load();
                          } catch (e) { alert(e.message); }
                        }}><Ban size={14} /></button>}
                    </div>
                  </td>
                  <td style={td}>{(page - 1) * pageSize + i + 1}</td>
                  <td style={td}>
                    {r.leadFrom || r.leadSource || "—"}
                    {r.subFrom ? <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 700 }}>↳ {r.subFrom}</div> : null}
                  </td>
                  <td style={td}>{r.year || (r._created ? r._created.slice(0, 4) : "—")}</td>
                  <td style={td}>{monthLabel(r) || "—"}</td>
                  <td style={td}>{r.date || (r._created ? r._created.slice(8, 10) : "—")}</td>
                  <td style={td}>{enqTime(r) || "—"}</td>
                  <td style={td}><span onClick={() => setViewRow(r)} style={{ color: "var(--accent)", cursor: "pointer", fontWeight: 600 }}>{r.company || r.customer || "—"}</span></td>
                  <td style={td}>{r.contact || r.phone || "—"}</td>
                  <td style={td}>{r.contactPerson || "—"}</td>
                  <td style={{ ...td, maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis" }}>{r.email || "—"}</td>
                  <td style={td}>{r.state || "—"}</td>
                  <td style={td}>{r.area || r.city || "—"}</td>
                  {/* the address as the enquiry gave it, pincode and all —
                      the Area alone is not enough to find the place */}
                  <td style={{ ...td, maxWidth: 260, whiteSpace: "normal" }}>{r.address || r.fullAddress || "—"}</td>
                  <td style={td}>{r.product || "—"}</td>
                  <td style={{ ...td, maxWidth: 220, whiteSpace: "normal" }}><LongCell text={r.enquiryDetails} /></td>
                  <td style={td}>{r.hod || "—"}</td>
                  <td style={td}>{r.passto || r.assignedTo || "—"}</td>
                  <td style={td}><span style={{ fontSize: 11, fontWeight: 800, padding: "2px 9px", borderRadius: 8, background: statusBg(r.status), color: statusFg(r.status) }}>{r.status || "Pending"}</span>
                    {String(r.status).toLowerCase() === "spam" && r.spamBy ? <div style={{ fontSize: 10, color: "#c0392b", marginTop: 3, lineHeight: 1.3 }}>by {r.spamBy}<br />{r.spamAt}</div> : null}</td>
                  <td style={{ ...td, maxWidth: 220, whiteSpace: "normal" }}>
                    {r.lastRemark ? (
                      <>
                        <div style={{ fontSize: 12.5 }}><ClampText text={r.lastRemark} limit={90} /></div>
                        <div style={{ fontSize: 10.5, color: "var(--muted)" }}>{r.lastRemarkBy || ""}{r.lastRemarkAt ? " · " + r.lastRemarkAt : ""}</div>
                      </>
                    ) : "—"}
                  </td>
                  <td style={td}>{r.nextFollowDate ? `${r.nextFollowType || "Call"} · ${r.nextFollowDate}${r.nextFollowTime ? " " + r.nextFollowTime : ""}` : "—"}</td>
                  <td style={td}>{r.assignDate || "—"}</td>
                  <td style={td}>{r.assignTime || "—"}</td>
                  <td style={td}>{r.assignedBy || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* pagination */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", flexWrap: "wrap", gap: 10 }}>
          <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Page {page} of {pages} ({list.length} items)</span>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>‹ Prev</button>
            <button className="btn" disabled={page === pages} onClick={() => setPage((p) => p + 1)}>Next ›</button>
          </div>
        </div>
      </div>

      {(showAdd || editRow) && <EnquiryForm row={editRow} onClose={() => { setShowAdd(false); setEditRow(null); }} onSaved={() => { setShowAdd(false); setEditRow(null); load(); }} />}
      {viewRow && <AdminEnquiryView r={viewRow} onClose={() => setViewRow(null)} />}
      {msgFor && <EnquiryMessage r={msgFor} onClose={() => setMsgFor(null)} onDone={load} />}
      {/* the people this login may assign to — admin still sees everyone,
          a HOD sees their own team */}
      {assignFor && <AssignModal users={visibleUsers(users)} reassign={reassign} count={assignFor === "bulk" ? selected.size : 1} onClose={() => { setAssignFor(null); setReassign(false); }} onAssign={doAssign} />}
    </div>
  );
}

/* Add / Edit enquiry form */
function EnquiryForm({ row, onClose, onSaved }) {
  /* State + Area come from the Areas master so entries stay consistent */
  const [mStates, setMStates] = useState([]);
  const [mAreas, setMAreas] = useState([]);
  const [expRows, setExpRows] = useState([]);   // export-area master rows [{country, area}]
  const [f, setF] = useState(row || {
    date: new Date().toISOString().slice(0, 10), customer: "", contactPerson: "", phone: "", email: "",
    area: "", state: "", address: "", leadFrom: "IndiaMart", subFrom: "", product: "", quantity: "", uom: "Sq.Mtr", orderValue: "", enquiryDetails: "",
  });
  const [busy, setBusy] = useState(false);
  const inp = { width: "100%", marginBottom: 10, padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13 };
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => { api.areaStates().then((d) => setMStates(d.states || [])).catch(() => {}); }, []);
  /* export-area master: Country + State/Town/Area — loaded for Export enquiries */
  useEffect(() => { api.listAll("exportArea", false).then((d) => setExpRows((d.records || []).map((r) => ({ country: r.data?.country || "", area: r.data?.area || "" })))).catch(() => {}); }, []);
  useEffect(() => {
    if (f.leadFrom === EXPORT_SOURCE) return;   // export uses expRows, handled below
    if (!f.state) { setMAreas([]); return; }
    api.areasByState(f.state).then((d) => setMAreas(d.areas || [])).catch(() => setMAreas([]));
  }, [f.state, f.leadFrom]);

  const isExport = f.leadFrom === EXPORT_SOURCE;
  /* when Export, the State dropdown shows Countries and Area shows that country's towns */
  const expCountries = [...new Set(expRows.map((r) => r.country).filter(Boolean))].sort();
  const stateOpts = isExport ? expCountries : mStates;
  const areaOpts = isExport ? expRows.filter((r) => r.country === f.state).map((r) => r.area) : mAreas;

  const save = async () => {
    if (!f.customer) { alert("Customer Name required"); return; }
    if (!f.leadFrom) { alert("Lead From required"); return; }
    if (f.leadFrom === EXPORT_SOURCE && !f.subFrom) { alert("Sub From is required for an Export enquiry."); return; }
    setBusy(true);
    try {
      const now = new Date();
      const payload = {
        ...f, company: f.customer,
        year: f.year || String(now.getFullYear()), month: f.month || MONTH_NAMES[now.getMonth()],
        contact: f.phone, status: f.status || "Pending",
      };
      if (row?._id) await api.update("enquiry", row._id, payload);
      else await api.create("enquiry", payload);
      onSaved();
    } catch (e) { alert(e.message); setBusy(false); }
  };

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 540 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>{row ? "Edit Enquiry" : "Add New Enquiry"}</h3>
          <button className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose}><X size={16} /></button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Date *</label><input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} style={inp} /></div>
          <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Lead From *</label>
            <select value={f.leadFrom} onChange={(e) => {
              set("leadFrom", e.target.value);
              /* leaving Export clears the second answer, so an old one cannot
                 stay attached to a lead that is no longer an export */
              if (e.target.value !== EXPORT_SOURCE) set("subFrom", "");
            }} style={inp}>
              {LEAD_SOURCES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
        </div>
        {f.leadFrom === EXPORT_SOURCE && (
          <div style={{ marginBottom: 2 }}>
            <label style={{ fontSize: 11.5, fontWeight: 700 }}>Sub From *</label>
            <select value={f.subFrom || ""} onChange={(e) => set("subFrom", e.target.value)} style={inp}>
              <option value="">Where did this export lead come from?</option>
              {SUB_SOURCES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
        )}
        {/* #10 — Lead From = Exhibition aynapude Appointment Date + Time kanipistayi.
            ivi app Calendar lo appointment laaga kanipistayi (assign ayina sales person ki) */}
        {f.leadFrom === "Exhibition" && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Appointment Date</label><input type="date" value={f.appointmentDate || ""} onChange={(e) => set("appointmentDate", e.target.value)} style={inp} /></div>
            <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Appointment Time</label><input type="time" value={f.appointmentTime || ""} onChange={(e) => set("appointmentTime", e.target.value)} style={inp} /></div>
          </div>
        )}
        <label style={{ fontSize: 11.5, fontWeight: 700 }}>Customer Name *</label>
        <input value={f.customer} onChange={(e) => set("customer", e.target.value)} style={inp} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Contact Person</label><input value={f.contactPerson} onChange={(e) => set("contactPerson", e.target.value)} style={inp} /></div>
          <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Phone No</label><input value={f.phone} onChange={(e) => set("phone", e.target.value.replace(/[^\d+]/g, ""))} style={inp} /></div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Email</label><input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} style={inp} /></div>
          <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>{f.leadFrom === EXPORT_SOURCE ? "Country" : "State"}</label>
            <select value={f.state} onChange={(e) => { set("state", e.target.value); set("area", ""); }} style={inp}>
              <option value="">{f.leadFrom === EXPORT_SOURCE ? "Select Country…" : "Select State…"}</option>
              {stateOpts.map((st) => <option key={st}>{st}</option>)}
            </select>
          </div>
          <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>{f.leadFrom === EXPORT_SOURCE ? "State / Town / Area" : "Location / Area"}</label>
            <select value={f.area} onChange={(e) => set("area", e.target.value)} style={inp} disabled={!f.state}>
              <option value="">{f.state ? (f.leadFrom === EXPORT_SOURCE ? "Select State/Town/Area…" : "Select Area…") : (f.leadFrom === EXPORT_SOURCE ? "Select Country first" : "Select State first")}</option>
              {areaOpts.map((a) => <option key={a}>{a}</option>)}
            </select>
          </div>
        </div>
        <label style={{ fontSize: 11.5, fontWeight: 700 }}>Full Address (with pincode)</label>
        <textarea rows={2} value={f.address || ""} onChange={(e) => set("address", e.target.value)}
          placeholder="Street, locality, city, state — 400092"
          style={{ ...inp, resize: "vertical" }} />
        {f.leadFrom === EXPORT_SOURCE && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
            <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Panel Thickness</label><input value={f.panelThickness || ""} onChange={(e) => set("panelThickness", e.target.value)} placeholder="e.g. 4mm" style={inp} /></div>
            <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Coil Thickness</label><input value={f.coilThickness || ""} onChange={(e) => set("coilThickness", e.target.value)} placeholder="e.g. 0.30mm" style={inp} /></div>
            <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Grade</label><input value={f.grade || ""} onChange={(e) => set("grade", e.target.value)} placeholder="e.g. PVDF" style={inp} /></div>
          </div>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr", gap: 8 }}>
          <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Product Required</label><input value={f.product} onChange={(e) => set("product", e.target.value)} style={inp} /></div>
          <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>Quantity</label><input value={f.quantity} onChange={(e) => set("quantity", e.target.value)} style={inp} /></div>
          <div><label style={{ fontSize: 11.5, fontWeight: 700 }}>UOM</label><select value={f.uom} onChange={(e) => set("uom", e.target.value)} style={inp}>{UOMS.map((u) => <option key={u}>{u}</option>)}</select></div>
        </div>
        <label style={{ fontSize: 11.5, fontWeight: 700 }}>Order Value</label>
        <input value={f.orderValue} onChange={(e) => set("orderValue", e.target.value)} style={inp} />
        <label style={{ fontSize: 11.5, fontWeight: 700 }}>Enquiry Details</label>
        <textarea rows={3} value={f.enquiryDetails} onChange={(e) => set("enquiryDetails", e.target.value)} style={{ ...inp, resize: "vertical" }} />
        <button className="btn btn-primary" style={{ width: "100%", marginTop: 6 }} disabled={busy || !f.customer} onClick={save}>{busy ? "Saving…" : (row ? "Update Enquiry" : "Save Enquiry")}</button>
      </div>
    </div>
  );
}

/* Assign / Re-Assign modal — search sales person by name or id */
function AssignModal({ users, reassign, count, onClose, onAssign }) {
  const [q, setQ] = useState("");
  const ql = q.trim().toLowerCase();
  const list = ql ? users.filter((u) => {
    const name = (u.name || u.data?.name || "").toLowerCase();
    const code = (u.code || u.data?.code || u.empCode || u.data?.empCode || "").toString().toLowerCase();
    return name.includes(ql) || code.includes(ql);
  }) : users;

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>{reassign ? "Re-Assign" : "Assign"} {count > 1 ? `(${count} enquiries)` : ""}</h3>
          <button className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose}><X size={16} /></button>
        </div>
        <div style={{ position: "relative", marginBottom: 12 }}>
          <Search size={15} style={{ position: "absolute", left: 12, top: 11, color: "#9aa2bd" }} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or employee ID…" style={{ width: "100%", padding: "10px 12px 10px 34px", borderRadius: 10, border: "1px solid #dde2ef", fontSize: 13 }} />
        </div>
        <div style={{ maxHeight: 320, overflowY: "auto", display: "grid", gap: 6 }}>
          {list.length === 0 ? <div style={{ color: "var(--muted)", fontSize: 13, padding: 12, textAlign: "center" }}>No sales person found</div>
            : list.map((u) => {
              const name = u.name || u.data?.name || "User";
              const code = u.code || u.data?.code || u.empCode || u.data?.empCode || "";
              const uid = u.id || u.data?.id;
              return (
                <div key={uid} onClick={() => onAssign(uid, name, reassign)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 12px", borderRadius: 10, border: "1px solid #eef1f8", cursor: "pointer" }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "#f4f6fc")} onMouseLeave={(e) => (e.currentTarget.style.background = "#fff")}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{name}</div>
                    <div style={{ fontSize: 11.5, color: "var(--muted)" }}>{code ? "Emp Code: " + code : ""}</div>
                  </div>
                  <span style={{ fontSize: 12, color: "var(--accent)", fontWeight: 700 }}>{reassign ? "Re-Assign" : "Assign"} →</span>
                </div>
              );
            })}
        </div>
      </div>
    </div>
  );
}

/* long text that collapses with a "view more" toggle */
function ClampText({ text, limit = 150 }) {
  const [open, setOpen] = useState(false);
  const t = String(text || "");
  if (t.length <= limit) return <span style={{ whiteSpace: "pre-wrap" }}>{t}</span>;
  return (
    <span style={{ whiteSpace: "pre-wrap" }}>
      {open ? t : t.slice(0, limit) + "… "}
      <span onClick={() => setOpen(!open)} style={{ color: "var(--accent)", fontWeight: 700, cursor: "pointer", fontSize: 12 }}>{open ? "  view less" : "view more"}</span>
    </span>
  );
}

/* Admin enquiry detail view — shows all + Win Sq.Meter + attachment download */
function AdminEnquiryView({ r, onClose }) {
  const row = (label, val) => val ? <div style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "8px 0", borderBottom: "1px solid #f0f2f8", fontSize: 13 }}><span style={{ color: "var(--muted)" }}>{label}</span><span style={{ fontWeight: 600, textAlign: "right" }}>{val}</span></div> : null;
  const remarks = Array.isArray(r.remarks) ? r.remarks : [];
  const chat = Array.isArray(r.chat) ? r.chat : [];
  const timeline = [
    ...remarks.map((x) => ({ by: x.by, kind: "Remark", at: x.at, ts: x.ts || 0, text: (x.remark || "") + (x.nextDate ? `  →  next ${x.nextType || "call"} ${x.nextDate}${x.nextTime ? " " + x.nextTime : ""}` : "") })),
    ...chat.map((x) => ({ by: x.by, kind: x.admin ? "Admin" : "Message", at: x.at, ts: x.ts || 0, text: x.text || "" })),
  ].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  /* every invoice attached to this win, not just the first. A win can be
     billed against more than one invoice; they live in winInvoices, while the
     single winInvoice only ever held the first — so the rest never showed. */
  const winList = (Array.isArray(r.winInvoices) && r.winInvoices.length
    ? r.winInvoices.map((x) => (typeof x === "string" ? { url: x } : x))
    : (r.winInvoice ? [{ url: r.winInvoice, sqm: r.winSqm, amount: r.winAmount, at: r.winAt }] : []))
    .filter((x) => x && x.url)
    .filter((x, i, a) => a.findIndex((y) => y.url === x.url) === i);   // drop duplicates
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 500 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>{r.company || r.customer}</h3>
          <button className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose}><X size={16} /></button>
        </div>
        {row("Lead From", r.leadFrom || r.leadSource)}
        {r.subFrom ? row("Sub From", r.subFrom) : null}
        {row("Date", r.date)}
        {row("Contact Person", r.contactPerson)}
        {row("Contact Number", r.contact || r.phone)}
        {row("Email", r.email)}
        {row("State", r.state)}
        {row("Area", r.area || r.city)}
        {row("Full Address", r.address || r.fullAddress)}
        {row("Product Request", r.product)}
        {row("Quantity", r.quantity ? `${r.quantity} ${r.uom || ""}` : "")}
        {row("Order Value", r.orderValue)}
        {row("Enquiry Details", r.enquiryDetails)}
        {row("HOD", r.hod)}
        {row("Passto", r.passto || r.assignedTo)}
        {row("Status", r.status)}
        {row("Assign Date", r.assignDate)}
        {row("Assign Time", r.assignTime)}
        {row("Assigned By", r.assignedBy)}
        {(r.reassigned || r.reassignRemark || r.reassignedBy) && (
          <div style={{ marginTop: 12, background: "#f3efff", border: "1px solid #ddd3ff", borderRadius: 12, padding: 14 }}>
            <div style={{ fontWeight: 800, color: "#5b3fd6", marginBottom: 8 }}>🔄 Reassign Info</div>
            {row("Reassigned By", r.reassignedBy || "—")}
            {row("Reassigned At", r.reassignAt || "—")}
            {row("Remark", r.reassignRemark || "—")}
          </div>
        )}
        {r.status === "Win" && (
          <div style={{ marginTop: 14, background: "#e5f9f1", borderRadius: 12, padding: 14 }}>
            <div style={{ fontWeight: 800, color: "#0f7a44", marginBottom: 8 }}>🏆 Win Details</div>
            {row("Order (Sq. Meter)", r.winSqm)}
            {row("Amount", r.winAmount ? `₹${r.winAmount}` : "")}
            {row("Won At", r.winAt)}
            {winList.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>Invoice / PO Attachment{winList.length > 1 ? `s (${winList.length})` : ""}</div>
                {winList.map((inv, i) => {
                  const pdf = String(inv.url).match(/\.pdf$/i);
                  return (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "6px 0", borderTop: i ? "1px solid #cfe8d8" : "none" }}>
                      {winList.length > 1 && <span style={{ fontSize: 11.5, fontWeight: 800, color: "#0f7a44", minWidth: 18 }}>#{i + 1}</span>}
                      {pdf
                        ? <span onClick={() => window.dispatchEvent(new CustomEvent("crm-lightbox", { detail: inv.url }))} style={{ color: "var(--accent)", fontWeight: 700, cursor: "pointer" }}>📄 View PDF</span>
                        : <img src={inv.url} alt="invoice" onClick={() => window.dispatchEvent(new CustomEvent("crm-lightbox", { detail: inv.url }))} style={{ width: 90, borderRadius: 8, cursor: "pointer", border: "1px solid #cfe8d8" }} />}
                      {(inv.sqm || inv.amount) ? <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{inv.sqm ? `${inv.sqm} sqm` : ""}{inv.amount ? ` · ₹${inv.amount}` : ""}</span> : null}
                      <a href={inv.url} download style={{ marginLeft: "auto", color: "#0f7a44", fontWeight: 700, fontSize: 12.5 }}>⬇ Download</a>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {r.status === "Loss" && (
          <div style={{ marginTop: 14, background: "#fdecec", borderRadius: 12, padding: 14 }}>
            <div style={{ fontWeight: 800, color: "#c0392b", marginBottom: 8 }}>⚑ Lost</div>
            {row("Reason", r.lossRemark)}
            {r.lostBy ? row("Marked By", r.lostBy) : null}
            {r.lostAt ? row("Lost At", r.lostAt) : null}
          </div>
        )}
        {(timeline.length > 0 || r.lastRemark) && (
          <div style={{ marginTop: 16 }}>
            <div style={{ fontWeight: 800, color: "#1f3a68", marginBottom: 8 }}>📝 Follow-up & History {timeline.length ? `(${timeline.length})` : ""}</div>
            {timeline.length === 0 && r.lastRemark ? (
              <div style={{ background: "#f3fbf6", border: "1px solid #e1f0e8", borderRadius: 10, padding: "9px 11px" }}>
                <div style={{ fontSize: 11.5, fontWeight: 800, color: "#1f3a68" }}>{r.lastRemarkBy || "—"}{r.lastRemarkAt ? " · " + r.lastRemarkAt : ""}</div>
                <div style={{ fontSize: 13, margin: "3px 0" }}><ClampText text={r.lastRemark} /></div>
              </div>
            ) : timeline.map((m, i) => (
              <div key={i} style={{ background: m.kind === "Admin" ? "#eef4ff" : "#f3fbf6", border: "1px solid #e8edf6", borderRadius: 10, padding: "9px 11px", marginBottom: 8 }}>
                <div style={{ fontSize: 11.5, fontWeight: 800, color: "#1f3a68" }}>{m.by}{m.kind ? ` · ${m.kind}` : ""}</div>
                <div style={{ fontSize: 13, margin: "3px 0" }}><ClampText text={m.text} /></div>
                {m.at && <div style={{ fontSize: 10.5, color: "var(--muted)" }}>{m.at}</div>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}


/* Admin <-> sales person conversation on one enquiry. Messages and the app's
   remarks show in one thread, and the assigned person is notified. */
function EnquiryMessage({ r, onClose, onDone }) {
  const me = auth.user || {};
  const [msgs, setMsgs] = useState(Array.isArray(r.chat) ? r.chat : []);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const remarks = Array.isArray(r.remarks) ? r.remarks : [];

  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    const entry = { by: me.name || "Admin", text: text.trim(), at: new Date().toLocaleString("en-IN"), ts: Date.now(), admin: true };
    const next = [...msgs, entry];
    try {
      await api.update("enquiry", r._id || r.id, { ...r, chat: next });
      const to = r.assignedTo || r.passto;
      if (to) {
        try {
          await api.create("notification", {
            title: "Message on enquiry",
            message: `${r.company || r.customer || "Enquiry"}: ${entry.text}`,
            to, link: "/app/m/enquiry", at: new Date().toISOString(),
          });
        } catch {}
      }
      setMsgs(next); setText("");
      onDone && onDone();
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  const timeline = [
    ...remarks.map((x) => ({ by: x.by, kind: "Remark", at: x.at, ts: x.ts || 0,
      text: x.remark + (x.nextDate ? `  →  next ${x.nextType || "call"} ${x.nextDate}${x.nextTime ? " " + x.nextTime : ""}` : "") })),
    ...msgs,
  ].sort((a, b) => (a.ts || 0) - (b.ts || 0));

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.5)", zIndex: 9999, display: "grid", placeItems: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 480, padding: 20, maxHeight: "86vh", overflowY: "auto" }}>
        <h3 style={{ marginTop: 0, fontSize: 16 }}>💬 {r.company || r.customer || "Enquiry"}</h3>
        <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>Assigned to {r.assignedTo || r.passto || "—"}</div>
        <div style={{ maxHeight: 320, overflowY: "auto", marginBottom: 12 }}>
          {timeline.length === 0 ? <div style={{ color: "var(--muted)", fontSize: 13 }}>No remarks or messages yet.</div>
          : timeline.map((m, i) => (
            <div key={i} style={{ background: m.admin ? "#eef4ff" : "#f3fbf6", borderRadius: 10, padding: "9px 11px", marginBottom: 8 }}>
              <div style={{ fontSize: 11.5, fontWeight: 800, color: "#1f3a68" }}>{m.by}{m.kind ? ` · ${m.kind}` : ""}</div>
              <div style={{ fontSize: 13, margin: "3px 0" }}>{m.text}</div>
              <div style={{ fontSize: 10.5, color: "var(--muted)" }}>{m.at}</div>
            </div>
          ))}
        </div>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message to the sales person…"
          style={{ width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, marginBottom: 10 }} />
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn" style={{ flex: 1 }} onClick={onClose}>Close</button>
          <button className="btn btn-primary" style={{ flex: 1 }} disabled={busy} onClick={send}>{busy ? "Sending…" : "Send"}</button>
        </div>
      </div>
    </div>
  );
}
