import { useEffect, useMemo, useRef, useState } from "react";

import { MODULES } from "./moduleConfigs.jsx";
import { PageHead, Tabs, DataTable, ToolButtons, FormModal, StatCard } from "../components/ui.jsx";
import { api, auth } from "../lib/api.js";
import { scopeRows, visibleUsers, isPanelAdmin, taskMatchesPlace, hodNamesOf, recordMatchesPlace, recordPeople, isUnderHod } from "../lib/scope.js";
import { AdminSearchSelect } from "./QuotationAdmin.jsx";
import { canAdd, canDelete, canModify, canExport, canImport } from "../lib/perms.js";
import { SkeletonList } from "../components/Loaders.jsx";
import { useVisiblePoll } from "../lib/poll.js";
import { taskFlash } from "../lib/bgTask.js";

/* #7 — the data modules that carry people/place, so the Zone→State→HOD→User
   cascade belongs on them. Master lists (products, holidays, announcement,
   tickets, notification, resources, policies, …) are left out on purpose. */
const CASCADE_MODS = ["enquiry", "quotation", "projectProjection", "exportProjects", "salesToSpec", "specToSales", "task", "expense", "leave", "beatPlan", "target", "offDayWork"];

/* #13 — Project Projection bulk import/export. The contact categories are the
   same six every sheet uses; Specs sheets carry two extra columns up front. */
const PPJ_CONTACT_COLS = ["Architect", "Builder", "Fabricator", "Contractor", "Facade Consultant", "End User"];
/* Each party is now FIVE separate, easy-to-fill columns instead of one
   "Firm (person number)" cell packed into brackets, e.g. Architect |
   Architect Contact Person | Architect Designation | Architect Contact Number |
   Architect Email. The importer still understands the old bracket cell too. */
const PPJ_CONTACT_SUB = ["", " Contact Person", " Designation", " Contact Number", " Email"];
const ppjContactCols = () => PPJ_CONTACT_COLS.flatMap((c) => PPJ_CONTACT_SUB.map((s) => c + s));
/* #13 — Created By / Spec Person / Sales Person are entered as EMP CODE; on import
   each is resolved to the person's name. Sales sheet: Created By IS the sales
   person, so no separate "Sales Person" column; it carries a "Spec Person" code.
   Specs sheet: Created By IS the spec person, so no "Spec Person" column; it
   carries a "Sales Person" code. */
const PPJ_SALES_HEAD = ["Visit Date", "Created By (EMP Code)", "Project Name", "Type", "City", ...ppjContactCols(), "Products", "Approval", "Expected", "Spec Person (EMP Code)", "Help / Work", "Sq.Mtr", "Sales", "Remark", "Status"];
const PPJ_SPECS_HEAD = ["Visit Date", "Category", "Category Firm", "Created By (EMP Code)", "Project Name", "Type", "City", ...ppjContactCols(), "Products", "Approval", "Expected", "Sales Person (EMP Code)", "Help / Work", "Sq.Mtr", "Sales", "Remark", "Status"];

/* an EMP code (or a name already) -> the person's name */
function ppjName(val, users) {
  const t = String(val || "").trim();
  if (!t || t === "--" || t === "—") return "";
  const byCode = (users || []).find((u) => String(u.code || "").trim().toLowerCase() === t.toLowerCase());
  if (byCode) return byCode.name;
  return t;   // already a name
}

/* one "Firm (Person 98765...)" cell -> a contact record for that category */
function ppjParseContact(cell, category) {
  const t = String(cell || "").trim();
  if (!t || t === "--" || t === "—") return null;
  const m = t.match(/^(.*?)\s*\((.*)\)\s*$/);
  let firmName = t, blob = "";
  if (m) { firmName = m[1].trim(); blob = m[2].trim(); }
  const people = [];
  if (blob) {
    const nm = blob.match(/(\d[\d\s-]{7,})\s*$/);
    const number = nm ? nm[1].replace(/\D/g, "") : "";
    const person = nm ? blob.slice(0, nm.index).trim() : blob;
    people.push({ person, designation: "", number, email: "" });
  }
  return { category, firmName, people };
}

/* "3MM RUBY x350, 4MM PLATINIUM" -> item rows */
function ppjParseProducts(cell) {
  const t = String(cell || "").trim();
  if (!t || t === "--" || t === "—") return [];
  /* split on " + " / " / " / ";" / newline — and still on a comma for old data.
     The template now uses " + " so a Products cell carries no comma that a
     spreadsheet could break into two columns. */
  return t.split(/\s*[;,\n]\s*|\s+[+/]\s+/).map((p) => {
    const m = p.match(/^(.*?)\s*[x×]\s*(\d+)\s*$/i);
    return m ? { grade: m[1].trim(), colourCode: "", qty: m[2] } : { grade: p.trim(), colourCode: "", qty: "" };
  }).filter((x) => x.grade);
}

/* a parsed CSV row -> a project-projection record the app and panel both read.
   `users` turns the EMP codes into names. */
function ppjRowToRecord(obj, isSpec, users) {
  const g = (k) => String(obj[k] ?? "").trim();
  const contacts = [];
  for (const c of PPJ_CONTACT_COLS) {
    const firm = g(c);
    const person = g(c + " Contact Person");
    const designation = g(c + " Designation");
    const number = g(c + " Contact Number").replace(/[^\d+]/g, "");
    const email = g(c + " Email");
    if (person || designation || number || email) {
      /* new format — five separate columns */
      contacts.push({ category: c, firmName: firm, people: [{ person, designation, number, email }] });
    } else if (firm) {
      /* old format — one "Firm (person number)" bracket cell */
      const ct = ppjParseContact(firm, c);
      if (ct) contacts.push(ct);
    }
  }
  /* Created By is the sales person on a Sales sheet and the spec person on a
     Specs sheet; the other role comes from its own EMP-code column. */
  const createdBy = ppjName(g("Created By (EMP Code)") || g("Created By"), users);
  const specPerson = isSpec ? createdBy : ppjName(g("Spec Person (EMP Code)") || g("Spec Person"), users);
  const salesPerson = isSpec ? ppjName(g("Sales Person (EMP Code)") || g("Sales Person"), users) : createdBy;
  const rec = {
    visitDate: g("Visit Date"), createdBy, projectName: g("Project Name"),
    projectType: g("Type"), city: g("City"), approvalStatus: g("Approval"), expectedMonth: g("Expected"),
    specPerson, salesPerson, helpNeeded: g("Help / Work"),
    winSqm: g("Sq.Mtr"), winSales: g("Sales"), statusRemark: g("Remark"), status: g("Status") || "Running",
    contacts, items: ppjParseProducts(obj["Products"]), imported: true,
    createdAt: g("Visit Date") || new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
  };
  if (isSpec) { rec.isSpec = true; rec.category = g("Category"); rec.categoryFirm = g("Category Firm"); }
  return rec;
}

/* Which name to ask the permission grid about.

   The grid in Roles & Permission lists modules as "Leave" and "Expense", but
   these pages were asking about their own headings — "Leave List",
   "Expense List". A name the grid does not hold counts as unrestricted, so
   every tick the admin made on those rows was ignored and Delete stayed on
   screen for roles that were not meant to have it. Only six of the seventeen
   headings happened to match the grid, so this was quiet and widespread.
   The grid name is now stated per module, falling back to the breadcrumb,
   which is what the grid was written from. */
const permName = (cfg) => cfg.perm || cfg.crumb || cfg.title;

/* flatten arrays into readable text for admin table columns */
function projContactsText(contacts) {
  if (!contacts || !contacts.length) return "";
  return contacts.map((c) => {
    const ppl = (c.people || []).map((p) => [p.person, p.designation, p.number, p.email].filter(Boolean).join(" ")).filter(Boolean).join("; ");
    return `${c.category || ""}${c.firmName ? " - " + c.firmName : ""}${ppl ? " (" + ppl + ")" : ""}`;
  }).filter(Boolean).join(" | ");
}
/* Target rows: show Achievement % straight from target vs achieved */
/* one-line summary of a weekly beat plan, e.g. "Mon: Local · Tue: Out-station …" */
function beatSummary(d) {
  if (!d || !Array.isArray(d.days)) return "";
  return d.days.filter((x) => x.type && x.type !== "Off")
    .map((x) => `${String(x.day).slice(0, 3)}: ${x.type}${x.areas && x.areas.length ? " (" + x.areas.join(", ") + ")" : ""}`)
    .join(" · ");
}
/* one column per weekday: "Local — Tiruvuru" */
function beatDayCols(d) {
  const out = {};
  const names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const keys = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  names.forEach((n, i) => {
    const day = Array.isArray(d?.days) ? d.days.find((x) => x.day === n) : null;
    if (!day || !day.type || day.type === "Off") { out[keys[i]] = day ? "Off" : ""; return; }
    out[keys[i]] = day.areas && day.areas.length ? `${day.type} — ${day.areas.join(", ")}` : day.type;
  });
  return out;
}

/* day-wise remarks, e.g.  Wed (site closed) · Fri (customer busy) */
function beatRemarks(d) {
  if (!d || !Array.isArray(d.days)) return "";
  return d.days.filter((x) => x.remark && String(x.remark).trim())
    .map((x) => `${String(x.day).slice(0, 3)} (${String(x.remark).trim()})`)
    .join(" · ");
}
function targetPct(d) {
  const t = Number(d && d.target) || 0, a = Number(d && d.achieved) || 0;
  if (!t) return "";
  return Math.round((a / t) * 100) + "%";
}
/* Target status — meaningful, not the Sales/Specs tab: Met / Behind / Pending */
function targetStatus(d) {
  const t = Number(d && d.target) || 0, a = Number(d && d.achieved) || 0;
  if (!a) return "Pending";
  if (t && a >= t) return "Met";
  return "Behind";
}
function projProductsText(items) {
  if (!items || !items.length) return "";
  return items.filter((it) => it.grade).map((it) => `${it.grade}${it.colourCode ? " / " + it.colourCode : ""}${it.qty ? " x" + it.qty : ""}`).join(", ");
}
/* per-category contact text: {cat_Architect: "Firm (person number email)", ...} */
function projCategoryCols(contacts) {
  const out = {};
  (contacts || []).forEach((c) => {
    if (!c.category) return;
    const ppl = (c.people || []).map((p) => [p.person, p.designation, p.number, p.email].filter(Boolean).join(" ")).filter(Boolean).join("; ");
    const txt = `${c.firmName || ""}${ppl ? " (" + ppl + ")" : ""}`.trim();
    const key = "cat_" + c.category;
    out[key] = out[key] ? out[key] + " | " + txt : txt;
  });
  return out;
}


export default function ModulePage({ cfgKey }) {
  const cfg = MODULES[cfgKey];
  const [tab, setTab] = useState(cfg.tabs?.[0]?.key);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [userNames, setUserNames] = useState([]);
  const [allUsers, setAllUsers] = useState([]);
  const [imp, setImp] = useState(null);   // import progress overlay {done,total,saved}

  useEffect(() => {
    api.listUsers().then((d) => {
      const us = (d.users || []).filter((u) => u.status == 1);
      /* The whole list stays, because working out who reports to whom needs it.
         The names offered in the filters come from the trimmed list: the rows
         were already limited to this person's team, but the Person dropdown
         listed the entire company, so a sales person could pick colleagues they
         are not meant to see and a HOD saw every name in the business. */
      setAllUsers(us);
      setUserNames(visibleUsers(us).map((u) => u.name));
    }).catch(() => {});
  }, [cfgKey]);

  /* HOD-only names (role/designation contains "hod") for HOD dropdowns */
  const hodNames = useMemo(
    () => visibleUsers(allUsers).filter((u) => `${u.role || ""} ${u.designation || ""}`.toLowerCase().includes("hod")).map((u) => u.name),
    [allUsers]
  );

  const formFields = useMemo(
    () => (cfg.form || []).map((f) => {
      if (f.optionsSource === "users") return { ...f, options: userNames };
      if (f.optionsSource === "hods") return { ...f, options: hodNames };
      return f;
    }),
    [cfg, userNames, hodNames]
  );

  const [shown, setShown] = useState(false);   // show data only after "Show" is clicked
  /* modules that wait for Show before fetching anything into view.

     Declared here, above the read that uses it: a value read during render has
     to exist by then, and leaving it further down the file is what made other
     screens fail to open at all. */
  const gated = ["projectProjection", "exportProjects", "salesToSpec", "specToSales", "target", "leave", "expense", "beatPlan", "task", "euvaLog", "resources", "aiTraining", "offDayWork"].includes(cfgKey);

  useEffect(() => { setTab(cfg.tabs?.[0]?.key); setShown(false); }, [cfgKey]);

  /* On a Show-gated module nothing is fetched until Show is pressed.

     The whole page used to wait on this read: the filters appeared only once
     the rows had arrived, so there was nothing to set while the slowest
     modules were still loading, and the fetch happened whether or not anyone
     wanted the rows. Now the filters are there at once and the read follows
     the button. */
  /* The first page arrives on its own, and the rest follows behind it.

     Every row was read in one request before anything could be drawn, so a
     module with hundreds of heavy records left the screen on "Loading…" for
     however long the whole table took — and Project Projection, the heaviest,
     was the worst of them. The first short page is asked for by itself, which
     comes back quickly and fills the table; the remaining pages are then read
     one after another and added as they arrive.

     The rows are still all held in the end, because the tabs, the totals and
     the filters count across the whole module and would otherwise report on
     whatever happened to have loaded. What changes is that there is something
     to read within a second instead of after a minute, and the line under the
     table says plainly that more is still coming. */
  const FIRST_PAGE = 25;
  /* heavy modules (photos inside each row) stream in smaller pages so no single
     request runs long enough to time out */
  const NEXT_PAGE = ["projectProjection", "salesToSpec", "specToSales"].includes(cfgKey) ? 100 : 200;
  const [loadingMore, setLoadingMore] = useState(0);   // rows loaded so far, 0 = not streaming
  useEffect(() => {
    if (gated && !shown) { setRows([]); setLoading(false); setErr(""); setLoadingMore(0); return; }
    let alive = true;
    setLoading(true); setErr(""); setLoadingMore(0);
    const shape = (d) => (d.records || []).map((r) => ({ _id: r.id, ...r.data, entriesCount: r.data.followupsCount ?? (r.data.followups || []).length, productsText: r.data.productsText ?? projProductsText(r.data.items), ...(r.data.catCols || projCategoryCols(r.data.contacts)), achievementPct: targetPct(r.data), planSummary: beatSummary(r.data), planRemarks: beatRemarks(r.data), ...beatDayCols(r.data), ...(cfgKey === "target" ? { status: targetStatus(r.data) } : {}) }));
    (async () => {
      try {
        const first = await api.list(cfgKey, false, { slim: true, limit: FIRST_PAGE, offset: 0 });
        if (!alive) return;
        const got = shape(first);
        setRows(got);
        setLoading(false);
        const total = Number(first.total || got.length);
        if (!first.hasMore || got.length >= total) { setLoadingMore(0); return; }
        setLoadingMore(got.length);
        let offset = got.length;
        /* a hard stop, so a miscounted total can never spin for ever */
        for (let round = 0; round < 60; round++) {
          if (!alive) return;
          const more = await api.list(cfgKey, false, { slim: true, limit: NEXT_PAGE, offset });
          if (!alive) return;
          const part = shape(more);
          if (!part.length) break;
          offset += part.length;
          setRows((prev) => prev.concat(part));
          setLoadingMore(offset);
          if (!more.hasMore) break;
        }
        if (alive) setLoadingMore(0);
      } catch (e) {
        if (alive) { setErr(e.message); setLoading(false); setLoadingMore(0); }
      }
    })();
    return () => { alive = false; };
  }, [cfgKey, gated, shown]);

  const [fUser, setFUser] = useState("");
  const [fHod, setFHod] = useState("");
  const [fCity, setFCity] = useState("");
  const [fZone, setFZone] = useState("");
  const [fLead, setFLead] = useState("");
  const [fAssign, setFAssign] = useState("");
  const [fFrom, setFFrom] = useState("");
  /* app lo updates admin lo auto ga reflect avvadaniki — 60s refresh, but only
     while this tab is the one in front. A panel left open in a background tab
     was re-reading every module every minute for nothing. */
  const mountedAt = useRef(Date.now());
  useVisiblePoll(() => {
    /* leave the opening load alone: the progressive loader is still filling the
       table in the first seconds, and a poll on top of it is what made the data
       appear and vanish. Nothing until a minute in, and silently after that. */
    if (Date.now() - mountedAt.current < 60000) return;
    if (loading || loadingMore) return;
    if (gated && !shown) return;
    try { reload(true); } catch {}
  }, 60000);
  const [fTo, setFTo] = useState("");
  const [fSpec, setFSpec] = useState("");
  const [fSales, setFSales] = useState("");
  const [fStatus, setFStatus] = useState("");
  const [projSide, setProjSide] = useState("Sales");   // projectProjection: Sales vs Specs view
  const [fStateM, setFStateM] = useState("");
  /* Task list only: a task carries names, not places, so these look the
     assignees up — zone, state (incl. extra states) and the HOD above them */
  const [tZone, setTZone] = useState("");
  const [tState, setTState] = useState("");
  const [tHod, setTHod] = useState("");
  const [tUser, setTUser] = useState("");   // #7 — the User step of the cascade
  /* task only: the User step is split in two, because one person is both the
     sender of some tasks and the receiver of others, and a single "All Users"
     filter mixed the two. Sent = createdBy, Received = assignee. */
  const [tSentBy, setTSentBy] = useState("");
  const [tRecvBy, setTRecvBy] = useState("");

  const knownTabs = (cfg.tabs || []).map((t) => t.key);
  const firstTab = cfg.tabs?.[0]?.key;

  /* A list row carries a marker where a photo was, so the full record is
     fetched when one is actually opened. */
  const openFull = async (r, set) => {
    set(r);
    if (!r || !r._id || !JSON.stringify(r).includes("__heavy__")) return;
    try {
      const d = await api.get(cfgKey, r._id);
      if (d && d.record) set({ _id: d.record.id, ...d.record.data, _by: d.record.created_by_name, _at: d.record.created_at });
    } catch {}
  };

  /* Everything this login is allowed to see, worked out once.

     The rows on screen were put through this, but the filter dropdowns were
     built from the raw fetch — so the table showed one person's expenses while
     the State list offered every state in the country, and Created By offered
     every name in the company. A filter should only ever offer what is actually
     in front of you, so both now come from the same set. */
  const visibleRows = useMemo(() => {
    let base = rows || [];
    /* The notification module holds every message in the system, including the
       ones sent to field staff. The panel lists only what was sent to the
       backend team or created from here. */
    if (cfgKey === "notification") {
      const me = (auth.user || {}).name;
      base = base.filter((n) => n.to === "ADMIN" || /admin/i.test(String(n.forRole || "")) || n.createdBy === me || n._by === me);
    }
    /* Sales-to-Spec and Spec-to-Sales involve two people (sender + receiver), so
       scope on ANY person named on the row — otherwise the receiving side's HOD
       and team saw nothing (the row's creator is on the other team). */
    const crossTeam = cfgKey === "salesToSpec" || cfgKey === "specToSales";
    return scopeRows(base, allUsers, undefined, { anyPeople: crossTeam });
  }, [rows, allUsers, cfgKey]);

  const filteredNoTab = useMemo(() => {
    let list = visibleRows;
    if (fUser) list = list.filter((r) => (r.createdBy || "") === fUser);
    if (fHod) list = list.filter((r) => (r.hod || "") === fHod);
    if (fSpec) list = list.filter((r) => (r.specPerson || "") === fSpec);
    if (fSales) list = list.filter((r) => (r.salesPerson || "") === fSales);
    if (fStatus) list = list.filter((r) => (r.status || "") === fStatus);
    if (fStateM) list = list.filter((r) => (r.state || "") === fStateM);
    if (cfg.softDelete) list = list.filter((r) => !r.adminHidden);
    if (cfgKey === "projectProjection") {
      /* The Sales/Specs toggle normally splits the list. But when you are
         filtering by a specific person (Created By / User / Spec / Sales), show
         that person's projects from BOTH sides — otherwise a Sales project by
         someone looks "missing" while you happen to be on the Specs side. */
      const personFilter = fUser || tUser || fSpec || fSales;
      if (!personFilter) list = list.filter((r) => projSide === "Specs" ? r.isSpec : !r.isSpec);
      /* hide blank junk rows (no project name) — these came from half-filled or
         auto-create flows and only clutter the list; a real project always has a
         name, so nothing useful is hidden. */
      list = list.filter((r) => String(r.projectName || r.name || "").trim());
    }
    /* date range (From/To)

       new Date() was handed the string as it stood, and most rows carry a
       created stamp written the Indian way — "12/10/2026, 3:00:32 pm", the
       twelfth of October. new Date() reads a slashed date month first, so it
       took that as the tenth of December: day and month were quietly swapped
       on every row. Asking for the twelfth of October then matched nothing,
       which is why the From/To boxes looked as though they did nothing at all.
       The three shapes actually stored are read here by hand.

       Which field is the row's date is a property of the module. A leave is
       filtered by the day it is for, not the moment it was typed in, so the
       config names the field and the created stamp is only the fallback. */
    const parseD = (r) => {
      const raw = String((cfg.dateKey && r[cfg.dateKey]) || r.date || r.createdAt || "").trim();
      if (!raw) return null;
      /* 2026-10-12, with or without a time after it */
      let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
      /* 12/10/2026 or 12-10-2026 — day first, the way the app writes them */
      m = raw.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})/);
      if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
      const d = new Date(raw);
      return isNaN(d) ? null : d;
    };
    /* the picker gives "2026-10-12"; read as local midnight so a row dated that
       day is inside the range rather than a few hours before it */
    const pickD = (v) => { const m = String(v).match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(v); };
    if (fFrom) { const a = pickD(fFrom); list = list.filter((r) => { const d = parseD(r); return d && d >= a; }); }
    if (fTo) { const b = pickD(fTo); b.setHours(23, 59, 59, 999); list = list.filter((r) => { const d = parseD(r); return d && d <= b; }); }
    if (fCity) list = list.filter((r) => (r.city || "") === fCity);
    if (fZone) list = list.filter((r) => (r.zone || "") === fZone);
    if (fLead) list = list.filter((r) => (r.leadSource || "") === fLead);
    if (fAssign) list = list.filter((r) => (r.assignedTo || "") === fAssign || (r.specPerson || "") === fAssign || (r.salesPerson || "") === fAssign);
    /* #7 — the common Zone→State→HOD→User cascade, shown only on the data
       modules where place/people make sense (CASCADE_MODS), not on master
       lists. Task carries names, so it keeps its own matcher; the rest match
       on whoever the record is tied to (recordMatchesPlace). */
    if (CASCADE_MODS.includes(cfgKey)) {
      if (tZone || tState || tHod) {
        const placeMatch = cfgKey === "task" ? taskMatchesPlace : recordMatchesPlace;
        list = list.filter((r) => placeMatch(r, allUsers, { zone: tZone, state: tState, hod: tHod }));
      }
      /* task splits the User step into Sent (createdBy) and Received (assignee);
         every other module keeps the single combined User filter */
      if (cfgKey === "task") {
        if (tSentBy) list = list.filter((r) => String(r.createdBy || "").trim().toLowerCase() === tSentBy.toLowerCase());
        if (tRecvBy) {
          const want = tRecvBy.toLowerCase();
          list = list.filter((r) => {
            const names = Array.isArray(r.assigneeList) && r.assigneeList.length ? r.assigneeList : String(r.assignee || r.assignedTo || "").split(",");
            return names.map((x) => String(x).trim().toLowerCase()).includes(want);
          });
        }
      } else if (tUser) {
        list = list.filter((r) => recordPeople(r).map((x) => x.toLowerCase()).includes(tUser.toLowerCase()));
      }
    }
    return list;
  }, [visibleRows, cfg, fUser, fHod, fSpec, fSales, fStatus, fStateM, projSide, fCity, fZone, fLead, fAssign, fFrom, fTo, cfgKey, tZone, tState, tHod, tUser, tSentBy, tRecvBy, allUsers]);

  /* the rows the tab is then chosen from — the totals count these, so filtering
     to twenty rows no longer still reads the full table */
  const statBase = filteredNoTab;
  /* nothing is counted on a Show-gated module until Show has been pressed, so
     the boxes read zero while the filters are still being set */
  const statShown = gated && !shown ? [] : statBase;

  const visible = useMemo(() => {
    const list = filteredNoTab;
    if (!cfg.tabField || cfg.noTabFilter) return list;
    if ((cfg.tabs || []).find((t) => t.key === tab)?.all) return list;   // "All" tab shows everything
    return list.filter((r) => {
      const st = String(r[cfg.tabField] ?? "");
      if (st === tab) return true;
      // records with unknown/old status appear under the first tab
      return tab === firstTab && !knownTabs.includes(st);
    });
  }, [filteredNoTab, tab, cfg, firstTab, knownTabs]);


  /* What a filter should offer: whatever the rows in front of you contain.

     Before Show there are no rows yet, and an empty dropdown cannot be set —
     which defeats the point of choosing filters first. So until the rows
     arrive, the people-based filters are answered from the staff list and the
     status one from the module's own tabs. Once the rows are in, they narrow
     to what is actually there. */
  const distinct = (key) => {
    let src = visibleRows;
    if (cfgKey === "projectProjection") src = src.filter((r) => projSide === "Specs" ? r.isSpec : !r.isSpec);
    const found = [...new Set(src.map((r) => r[key]).filter(Boolean))].sort();
    if (found.length || !(gated && !shown)) return found;
    if (["createdBy", "specPerson", "salesPerson", "assignedTo"].includes(key)) return userNames;
    if (key === "hod") return hodNames;
    if (key === "state") return [...new Set(visibleUsers(allUsers).map((u) => u.state).filter(Boolean))].sort();
    if (key === "status") return (cfg.tabs || []).filter((t) => !t.all).map((t) => t.key);
    return found;
  };
  const hasCol = (key) => cfg.columns.some((c) => c.key === key);

  const [refreshing, setRefreshing] = useState(false);
  const [rejectFor, setRejectFor] = useState(null);
  const [rejectRemark, setRejectRemark] = useState("");
  const [rejectDoc, setRejectDoc] = useState("");
  const [chatRow, setChatRow] = useState(null);
  const [projView, setProjView] = useState(null);
  const [fwdRow, setFwdRow] = useState(null);
  const [hiddenCols, setHiddenCols] = useState([]);
  const [showColCfg, setShowColCfg] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  const reloadBusy = useRef(false);
  const reload = (silent = false) => {
    /* never two at once — the 60s poll and a click used to race, each
       replacing the table with its own result, which is the flicker */
    if (reloadBusy.current) return;
    reloadBusy.current = true;
    if (!silent) { setRefreshing(true); setErr(""); }
    const mapRow = (r) => ({ _id: r.id, ...r.data, entriesCount: r.data.followupsCount ?? (r.data.followups || []).length, productsText: r.data.productsText ?? projProductsText(r.data.items), ...(r.data.catCols || projCategoryCols(r.data.contacts)), achievementPct: targetPct(r.data), planSummary: beatSummary(r.data), planRemarks: beatRemarks(r.data), ...beatDayCols(r.data), ...(cfgKey === "target" ? { status: targetStatus(r.data) } : {}) });
    /* Project Projection / Sales↔Spec rows carry photos inside them, so a single
       1000-row pull can exceed the request timeout. Pull them in small pages and
       stitch together, then set the table once (no flicker). */
    const heavy = ["projectProjection", "salesToSpec", "specToSales"].includes(cfgKey);
    const PAGE = heavy ? 100 : 1000;
    (async () => {
      try {
        let acc = [], offset = 0;
        for (let round = 0; round < 200; round++) {
          const d = await api.list(cfgKey, false, { slim: true, limit: PAGE, offset });
          const part = (d.records || []).map(mapRow);
          acc = acc.concat(part);
          offset += part.length;
          if (!part.length || !d.hasMore) break;
        }
        setRows(acc);
      } catch (e) { if (!silent) setErr(e.message); }
      finally { reloadBusy.current = false; if (!silent) setRefreshing(false); }
    })();
  };

  const shownColumns = useMemo(() => {
    let cols = cfg.columns.filter((c) => !hiddenCols.includes(c.key));
    /* project projection: category columns only in Specs view */
    if (cfgKey === "projectProjection" && projSide === "Sales") cols = cols.filter((c) => c.key !== "category" && c.key !== "categoryFirm" && c.key !== "salesPerson");
    /* on a Sales sheet the Created By IS the sales person, on a Specs sheet the Created By IS the spec person — so the matching column just repeats it; hide the duplicate */
    if (cfgKey === "projectProjection" && projSide === "Specs") cols = cols.filter((c) => c.key !== "specPerson");
    return cols;
  }, [cfg, hiddenCols, cfgKey, projSide]);

  const viewReport = () => {
    const w = window.open("", "_blank");
    const th = shownColumns.map((c) => `<th style="border:1px solid #ccc;padding:6px;background:#f0f2fa">${c.label}</th>`).join("");
    const trs = visible.map((r) => "<tr>" + shownColumns.map((c) => `<td style="border:1px solid #ccc;padding:6px">${r[c.key] ?? ""}</td>`).join("") + "</tr>").join("");
    w.document.write(`<html><head><title>${cfg.title} Report</title></head><body style="font-family:Arial"><h2>${cfg.title}</h2><p>${visible.length} records · ${new Date().toLocaleDateString("en-IN")}</p><table style="border-collapse:collapse;width:100%">${th ? "<tr>" + th + "</tr>" : ""}${trs}</table><script>window.print()</script></body></html>`);
    w.document.close();
  };

  const exportCsv = () => {
    const cols = cfg.columns.map((c) => c.key);
    const head = cfg.columns.map((c) => `"${c.label}"`).join(",");
    const lines = visible.map((r) => cols.map((k) => `"${String(r[k] ?? "").replace(/"/g, '""')}"`).join(","));
    const csv = [head, ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${cfgKey}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  /* download a CSV template with the module's column headers (like Holidays) */
  const downloadFormat = () => {
    const q = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
    const dl = (name, rows) => {
      const csv = rows.map((r) => r.map(q).join(",")).join("\n") + "\n";
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = name; a.click();
    };
    /* #13 — Project Projection gets TWO templates, Sales and Specs, each with a
       sample row showing the contact-cell and product formats. */
    if (cfgKey === "projectProjection") {
      /* Created By / Spec Person / Sales Person are EMP codes — the importer turns
         them into names, so a typo in a name can never land the row on the wrong person. */
      /* one sample value per header name — emitted in each sheet's header order,
         so the separate contact columns line up automatically. */
      const S = {
        "Visit Date": "2026-11-04", "Created By (EMP Code)": "EMP001", "Project Name": "Sample Commercial Tower",
        "Type": "Commercial", "City": "MG Road, Bengaluru 560001",
        "Architect": "ABC Architects", "Architect Contact Person": "Mr Rao", "Architect Designation": "Principal Architect", "Architect Contact Number": "9876543210", "Architect Email": "rao@abcarch.com",
        "Fabricator": "XYZ Fabrication", "Fabricator Contact Person": "Mr Shaikh", "Fabricator Contact Number": "9811122233",
        "Products": "3MM RUBY x350 + 4MM PLATINIUM", "Approval": "Approved", "Expected": "Dec-26",
        "Spec Person (EMP Code)": "EMP045", "Sales Person (EMP Code)": "EMP045", "Help / Work": "Running",
        "Sq.Mtr": "350", "Sales": "500000", "Remark": "Follow up next week", "Status": "Running",
        "Category": "Architect", "Category Firm": "ABC Architects",
      };
      const sampleFor = (head) => head.map((h) => S[h] ?? "");
      dl("project-projection-SALES-format.csv", [PPJ_SALES_HEAD, sampleFor(PPJ_SALES_HEAD)]);
      setTimeout(() => dl("project-projection-SPECS-format.csv", [PPJ_SPECS_HEAD, sampleFor(PPJ_SPECS_HEAD)]), 400);
      return;
    }
    /* Targets — two templates (Sales & Specs). Name + HOD resolve from Emp Code on import. */
    if (cfgKey === "target") {
      const HEAD = ["Employee Code", "Target Type", "Month", "Target", "Achieved"];
      dl("targets-SALES-format.csv", [HEAD, ["EMP001", "Sales", "Aug 2026", "500000", "0"]]);
      setTimeout(() => dl("targets-SPECS-format.csv", [HEAD, ["EMP001", "Specs", "Aug 2026", "350", "0"]]), 400);
      return;
    }
    /* every field on the Add form (required ones marked), plus one sample row
       so the person knows exactly what to type in each column */
    const fields = (cfg.form || []).filter((f) => f && (f.label || f.name));
    const heads = fields.length
      ? fields.map((f) => (f.label || f.name) + (f.required ? " *" : ""))
      : (cfg.columns || []).map((c) => c.label);
    const sample = fields.length
      ? fields.map((f) => {
          if (Array.isArray(f.options) && f.options.length) return String(f.options[0]);
          if (f.type === "date") return new Date().toISOString().slice(0, 10);
          if (f.type === "number") return "0";
          return "Sample " + String(f.label || f.name);
        })
      : heads.map(() => "");
    const csv = [heads, sample].map((r) => r.map(q).join(",")).join("\n") + "\n";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `${cfgKey}-format.csv`; a.click();
  };

  const importCsv = () => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = ".csv,.xlsx,.xls";
    inp.onchange = async () => {
      const file = inp.files[0]; if (!file) return;
      /* Accept Excel (.xlsx/.xls) as well as CSV — people fill the template in
         Excel and save it back as .xlsx, which used to upload as binary garbage so
         every row failed with "Created By (EMP Code) is blank". We convert the
         first sheet to CSV text and feed it through the same parser. */
      let text;
      const nm = String(file.name || "").toLowerCase();
      if (nm.endsWith(".xlsx") || nm.endsWith(".xls")) {
        const XLSX = await import("xlsx");
        const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
        const ws = wb.Sheets[wb.SheetNames[0]];
        text = XLSX.utils.sheet_to_csv(ws);
      } else {
        text = await file.text();
      }
      const [headLine, ...dataLines] = text.split(/\r?\n/).filter(Boolean);
      /* proper CSV field parser — handles quoted commas AND consecutive empty
         cells (",,,"). The old regex collapsed runs of empty cells, which
         silently shifted every later column one place to the left (that is why a
         row with blank Contractor/Facade/End User/Spec Person landed "Running" in
         the wrong column and failed to import). */
      const cut = (line) => {
        const out = []; let cur = "", inQ = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (inQ) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch; }
          else { if (ch === '"') inQ = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch; }
        }
        out.push(cur);
        return out.map((c) => c.trim());
      };
      const labels = cut(headLine).map((h) => h.replace(/\s*\*$/, "").trim());
      let ok = 0;
      /* #13 — Project Projection: Sales or Specs sheet (Specs has a "Category"
         column). Contacts and products are parsed into the record's arrays. */
      if (cfgKey === "projectProjection") {
        const isSpec = labels.includes("Category") && labels.includes("Category Firm");
        const codeOf = (c) => String(c || "").trim().toLowerCase();
        const userByCode = (code) => (allUsers || []).find((u) => codeOf(u.code) === codeOf(code));
        const num = (x) => String(x ?? "").replace(/[^\d.-]/g, "");
        const errors = [];   // rows that fail validation (with the reason)
        const good = [];
        /* validate EVERY row first — nothing bad gets written, and whatever
           fails comes back to the user as a file with the reason. */
        dataLines.forEach((line, i) => {
          const cells = cut(line);
          const obj = {}; labels.forEach((lab, j) => { obj[lab] = cells[j]; });
          const anyVal = Object.values(obj).some((v) => String(v || "").trim());
          if (!anyVal) return;   // completely empty line — ignore silently
          const reasons = [];
          const name = String(obj["Project Name"] || "").trim();
          if (!name) reasons.push("Project Name is blank");
          const cb = String(obj["Created By (EMP Code)"] || obj["Created By"] || "").trim();
          if (!cb) reasons.push("Created By (EMP Code) is blank");
          else if (!userByCode(cb)) reasons.push(`Created By code "${cb}" is not an app user`);
          const specCode = String(obj["Spec Person (EMP Code)"] || "").trim();
          const salesCode = String(obj["Sales Person (EMP Code)"] || "").trim();
          if (specCode && !userByCode(specCode)) reasons.push(`Spec Person code "${specCode}" is not an app user`);
          if (salesCode && !userByCode(salesCode)) reasons.push(`Sales Person code "${salesCode}" is not an app user`);
          const sqm = String(obj["Sq.Mtr"] || "").trim();
          if (sqm && isNaN(Number(num(sqm)))) reasons.push("Sq.Mtr is not a number");
          const sls = String(obj["Sales"] || "").trim();
          if (sls && isNaN(Number(num(sls)))) reasons.push("Sales is not a number");
          if (reasons.length) errors.push({ obj, reason: reasons.join("; ") });
          else good.push(obj);
        });
        /* write the good rows, moving the progress bar as it goes */
        let saved = 0;
        setImp({ done: 0, total: good.length, saved: 0 });
        for (let i = 0; i < good.length; i++) {
          const rec = ppjRowToRecord(good[i], isSpec, allUsers);
          /* own the row by the Created By person (their emp code) so it shows up
             in THAT person's app, not the admin's — same as the customers import. */
          const ownerCode = String(good[i]["Created By (EMP Code)"] || good[i]["Created By"] || "").trim();
          if (ownerCode) rec._ownerCode = ownerCode;
          try { await api.create("projectProjection", rec); saved++; }
          catch (e) { errors.push({ obj: good[i], reason: "Server rejected: " + (e.message || "error") }); }
          setImp({ done: i + 1, total: good.length, saved });
        }
        setImp(null);
        /* hand back the rows that did NOT go in, with the reason, as a CSV */
        if (errors.length) {
          const qq = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
          const head = [...labels, "Why not imported"].map(qq).join(",");
          const body = errors.map((e) => [...labels.map((l) => e.obj[l] ?? ""), e.reason].map(qq).join(","));
          const csv = [head, ...body].join("\n") + "\n";
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
          a.download = "project-projection-NOT-imported.csv"; a.click();
        }
        alert(`Imported ${saved} ${isSpec ? "Specs" : "Sales"} project(s).` +
          (errors.length ? `\n\n${errors.length} row(s) could NOT be imported — a file "project-projection-NOT-imported.csv" with those rows and the reason has been downloaded. Fix them and import that file again.` : ""));
        reload();
        return;
      }
      /* Targets import — Emp Code resolves Team Member name + HOD (manager), like Project Projection */
      if (cfgKey === "target") {
        const stamp = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
        const L = labels.map((l) => l.toLowerCase());
        const iCode = L.findIndex((l) => l.includes("code"));
        const iType = L.findIndex((l) => l.includes("type"));
        const iMonth = L.findIndex((l) => l.includes("month") || l.includes("period"));
        const iTarget = L.findIndex((l) => l.startsWith("target") && !l.includes("type"));
        const iAch = L.findIndex((l) => l.includes("achiev"));
        const num = (x) => Number(String(x ?? "").replace(/[^\d.-]/g, "")) || 0;
        setImp({ done: 0, total: dataLines.length, saved: 0 });
        for (let li = 0; li < dataLines.length; li++) {
          const line = dataLines[li];
          setImp({ done: li + 1, total: dataLines.length, saved: ok });
          const cells = cut(line);
          const code = (iCode >= 0 ? cells[iCode] : "").trim();
          if (!code) continue;
          const u = (allUsers || []).find((x) => String(x.code || "").trim().toLowerCase() === code.toLowerCase());
          const tt = iType >= 0 ? String(cells[iType] || "") : "";
          const targetType = /spec/i.test(tt) ? "Specs" : "Sales";
          const data = {
            code, user: u ? u.name : "", hod: u ? (u.manager || "") : "",
            targetType, status: targetType,
            period: iMonth >= 0 ? (cells[iMonth] || "").trim() : "",
            target: iTarget >= 0 ? num(cells[iTarget]) : 0,
            achieved: iAch >= 0 ? num(cells[iAch]) : 0,
            createdAt: stamp, createdBy: (auth.user && auth.user.name) || "",
          };
          try { await api.create("target", data); ok++; } catch {}
        }
        setImp(null);
        alert(`Imported ${ok} target(s)` + (ok ? "" : " — check the Employee Code column"));
        reload();
        return;
      }
      const keyByLabel = {}; cfg.columns.forEach((c) => { keyByLabel[c.label] = c.key; });
      setImp({ done: 0, total: dataLines.length, saved: 0 });
      for (let li = 0; li < dataLines.length; li++) {
        const cells = cut(dataLines[li]);
        const data = {};
        labels.forEach((lab, i) => { if (keyByLabel[lab]) data[keyByLabel[lab]] = cells[i]; });
        if (Object.keys(data).length) { try { await api.create(cfgKey, data); ok++; } catch {} }
        setImp({ done: li + 1, total: dataLines.length, saved: ok });
      }
      setImp(null);
      alert(`Imported ${ok} records`);
      reload();
    };
    inp.click();
  };

  const handleSave = async (values) => {
    const stamp = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    try {
      if (editing) {
        const data = { ...editing, ...values };
        delete data._id;
        await api.update(cfgKey, editing._id, data);
        setRows(rows.map((r) => (r._id === editing._id ? { _id: editing._id, ...data } : r)));
      } else {
        /* Reference numbers. Counting the rows on screen gave the same number
           twice once anything had been deleted, and gave nothing at all to a
           row created anywhere else — a ticket raised from the phone arrived
           blank. Modules marked serverId get their number from the server,
           which hands out the next unused one; the rest keep counting here. */
        const seq = String(rows.length + 1).padStart(4, "0");
        const autoId = cfg.idPrefix && !cfg.serverId ? `${cfg.idPrefix}-${seq}` : undefined;
        const data = {
          ...(autoId ? { id: autoId } : {}),
          createdAt: stamp,
          createdBy: (auth.user && auth.user.name) || "",
          ...(cfg.tabField && !cfg.noTabFilter ? { [cfg.tabField]: tab } : {}),
          status: tab,
          ...values,
        };
        const res = await api.create(cfgKey, data);
        setRows([{ _id: res.id, ...data, ...(res.ref ? { id: res.ref } : {}), ...(cfgKey === "target" ? { achievementPct: targetPct(data), status: targetStatus(data) } : {}) }, ...rows]);
        /* Holidays/Announcements: select chesina audience ki matrame notification */
        if (cfg.notifyOnCreate) {
          try {
            const n = cfg.notifyOnCreate(data);
            /* "State" is new, and the phones already in people's hands only
               know All, Zone, City and Users. So a state is turned into the
               people who are in it before the notice goes out — the record
               still says "Maharashtra", which is what anyone reading the list
               wants to see, while what travels is a list of names every
               version of the app understands. A person's extra states count
               as theirs, the same as everywhere else. */
            let aType = data.audienceType || "All";
            let aValue = data.audienceValue || "";
            if (aType === "State") {
              const want = aValue.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
              const names = (allUsers || [])
                .filter((u) => (u.status == null || u.status == 1)
                  && [u.state, ...String(u.states || "").split(",")]
                      .some((v) => want.includes(String(v || "").trim().toLowerCase())))
                .map((u) => u.name).filter(Boolean);
              aType = "Users";
              aValue = [...new Set(names)].join(", ");
              if (!aValue) { alert("Nobody is in that state, so no one was notified. The record was still saved."); }
            }
            if (aValue || aType === "All") {
              await api.notify({
                ...n,
                audienceType: aType,
                audienceValue: aValue,
                createdAt: new Date().toLocaleString("en-IN"),
              });
            }
          } catch {}
        }
        /* GK - Developer Support ticket → email whoever looks after the CRM */
        if (cfgKey === "tickets") {
          try {
            await api.sendMail({
              to: "technology@eurobondacp.com",
              html: true,
              subject: `New GK - Developer Support Ticket ${data.id || ""} — ${data.subject || ""}`,
              body: `<h3>New GK - Developer Support Ticket</h3>
                <p><b>Ticket Id:</b> ${data.id || "-"}</p>
                <p><b>Raised By:</b> ${data.createdBy || "-"}</p>
                <p><b>Subject:</b> ${data.subject || "-"}</p>
                <p><b>Priority:</b> ${data.priority || "-"}</p>
                <p><b>Description:</b><br>${(data.desc || "-").replace(/\n/g, "<br>")}</p>
                <p><b>Created At:</b> ${data.createdAt || "-"}</p>
                <hr><p>Eurobond CRM — GK - Developer Support</p>`,
            });
          } catch {}
        }
      }
      setShowForm(false); setEditing(null);
      /* say so plainly — the form closing is not proof that the row was added */
      taskFlash(editing ? `${cfg.crumb || cfg.title} updated` : `${cfg.crumb || cfg.title} added`);
    } catch (e) {
      alert("Could not save: " + e.message);
    }
  };

  const setStatus = async (r, status) => {
    if (status === "Reject" || status === "Rejected") {
      setRejectFor({ r, status }); setRejectRemark(""); setRejectDoc("");
      return;
    }
    await applyStatus(r, status, "", "");
  };

  const applyStatus = async (r, status, remark, doc) => {
    try {
      const thread = [...(r.thread || [])];
      if (remark || doc) thread.push({ by: (auth.user && auth.user.name) || "Admin", text: remark, doc, at: new Date().toLocaleString("en-IN") });
      const data = { ...r, status, ...(remark ? { rejectRemark: remark } : {}), thread };
      delete data._id;
      await api.update(cfgKey, r._id, data);
      setRows(rows.map((x) => (x._id === r._id ? { ...x, status, rejectRemark: remark || x.rejectRemark, thread } : x)));
      if (r.createdBy && (cfgKey === "leave" || cfgKey === "specApproval" || cfgKey === "expense" || cfgKey === "outstation")) {
        try {
          const paidMsg = status === "Paid" ? " Amount will be credited to your account soon." : "";
          await api.notify({ to: r.createdBy, title: `${cfg.title} ${status}`, message: `Your ${cfg.crumb.toLowerCase()} ${r.id || ""} was ${status.toLowerCase()}.${remark ? " Reason: " + remark : ""}${paidMsg}`, link: "/app/m/" + cfgKey, createdAt: new Date().toLocaleString("en-IN") });
        } catch {}
      }
    } catch (e) { alert("Could not update: " + e.message); }
  };

  const handleDelete = async (r) => {
    /* soft delete: notifications are the SAME records the user sees in the app,
       so removing them here would delete the user's copy too. Hide instead. */
    if (cfg.softDelete) {
      if (!confirm("Remove this from the admin list? (the user's copy stays)")) return;
      try {
        await api.update(cfgKey, r._id, { ...r, adminHidden: true });
        setRows(rows.filter((x) => x._id !== r._id));
      } catch (e) { alert("Could not remove: " + e.message); }
      return;
    }
    if (!confirm("Delete this record?")) return;
    try {
      await api.remove(cfgKey, r._id);
      /* a project mentioned across sales and specification exists as two records;
         remove the linked copy as well, otherwise it looks like the row came back */
      if (cfgKey === "projectProjection") {
        const linked = rows.filter((x) => x._id !== r._id && (
          String(x.parentProjectId || "") === String(r._id) ||
          String(r.parentProjectId || "") === String(x._id) ||
          (x.projectName && r.projectName && x.projectName === r.projectName &&
            (x.createdBy === r.createdBy || x.salesPerson === r.salesPerson || x.specPerson === r.specPerson) &&
            (x.createdAt || "") === (r.createdAt || ""))
        ));
        for (const l of linked) { try { await api.remove(cfgKey, l._id); } catch {} }
      }
      /* confirm with the server rather than trusting the screen */
      const after = await api.list(cfgKey, false, { slim: true, limit: 1000 }).catch(() => null);
      if (after) {
        const still = (after.records || []).some((x) => String(x.id) === String(r._id));
        if (still) { alert("The server still has this record — please tell Karthik the id: " + r._id); }
        setRows((after.records || []).map((x) => ({ _id: x.id, ...x.data, _by: x.created_by_name, _at: x.created_at })));
      } else {
        setRows(rows.filter((x) => x._id !== r._id));
      }
    } catch (e) {
      alert("Could not delete: " + e.message);
    }
  };

  const handleBulkDelete = async (ids) => {
    if (!confirm(`Delete ${ids.length} selected records?`)) return;
    const failed = [];
    for (const id of ids) {
      try { await api.remove(cfgKey, id); }
      catch { failed.push(id); }
    }
    setRows(rows.filter((x) => !ids.includes(x._id) || failed.includes(x._id)));
    if (failed.length) alert(`${ids.length - failed.length} deleted. ${failed.length} could not be deleted — please try again.`);
  };

  return (
    <>
      {imp && (
        <div style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(10,20,40,.45)", display: "grid", placeItems: "center" }}>
          <div style={{ background: "#fff", borderRadius: 14, padding: 24, width: 330, maxWidth: "90vw", boxShadow: "0 20px 60px rgba(0,0,0,.3)" }}>
            <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 12 }}>Importing & checking rows…</div>
            <div style={{ fontSize: 13, color: "#555", marginBottom: 6 }}>
              {imp.done} / {imp.total}
              <b style={{ marginLeft: 8, color: "#1b3a8f" }}>{Math.round((imp.done / Math.max(1, imp.total)) * 100)}%</b>
            </div>
            <div style={{ height: 10, background: "#eef1f8", borderRadius: 99, overflow: "hidden" }}>
              <div style={{ height: "100%", width: Math.round((imp.done / Math.max(1, imp.total)) * 100) + "%", background: "#2b6fb8", transition: "width .2s" }} />
            </div>
            <div style={{ fontSize: 12, color: "#777", marginTop: 8 }}>{imp.saved} saved</div>
          </div>
        </div>
      )}
      <PageHead
        crumb={cfg.crumb}
        title={cfg.title}
        note={cfg.note}
        actions={
          <ToolButtons
            /* Add is both the grid's Add tick AND being the office team: a
               field manager reads these lists in the panel and adds from the
               phone, so an Add form here only invites a row nobody expects. */
            onAdd={cfg.form && cfg.addLabel && isPanelAdmin() && canAdd(permName(cfg))
              ? () => { setEditing(null); setShowForm(true); } : null}
            addLabel={cfg.addLabel || "Add"}
            onRefresh={reload}
            refreshing={refreshing}
            onExport={exportCsv}
            onImport={cfg.importable ? importCsv : null}
            onDownloadFormat={cfg.importable ? downloadFormat : null}
            onHeaderConfig={() => setShowColCfg(true)}
            onLogs={() => setShowLogs(true)}
            onReport={viewReport}
            module={permName(cfg)}
          />
        }
      />
      {/* On the modules that wait for Show, the page is laid out straight away
          with the totals reading zero, so the filters are there to use the
          moment it opens. Nothing is counted until Show is pressed. */}
      {cfg.tabs && cfg.tabField && !cfg.noTabFilter && (gated || !loading) && (
        <div className="stat-row">
          {/* counted from what the filters actually leave, not the whole table —
              filtering to twenty rows used to still read the full total */}
          <StatCard label="Total" value={statShown.length} sub="Matching records" color="#4a7bff" />
          {/* skip the "All" tab here — the Total card already is the all-count;
              counting status === "All" gave a wrong little number */}
          {cfg.tabs.filter((t) => !t.all).slice(0, 4).map((t, i) => (
            <StatCard key={t.key} label={t.label} value={statShown.filter((r) => String(r[cfg.tabField]) === t.key).length} sub={t.label + " records"} color={["#8b5cf6", "#10b981", "#f59e0b", "#ec4899"][i % 4]} />
          ))}
        </div>
      )}
      {/* The filter bar used to wait for the rows, so on the modules that are
          meant to be filtered first there was nothing on screen to filter
          with. It is drawn straight away there. */}
      {(gated || rows.length > 0) && (
        <div style={{ display: "flex", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
          <input type="date" value={fFrom} onChange={(e) => setFFrom(e.target.value)} title="From date" style={{ padding: "8px 12px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: "#fff" }} />
          <input type="date" value={fTo} onChange={(e) => setFTo(e.target.value)} title="To date" style={{ padding: "8px 12px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: "#fff" }} />
          {/* #7 — Zone → State → HOD → User cascade. Only on the data modules
              where place/people apply (CASCADE_MODS); master lists don't show it.
              Each step narrows the next: a Zone shows only its states, then its
              HODs, then its users. */}
          {CASCADE_MODS.includes(cfgKey) && (() => {
            const low = (x) => String(x || "").trim().toLowerCase();
            const vu = visibleUsers(allUsers || []);
            const uniq = (a) => [...new Set(a.map((x) => String(x || "").trim()).filter(Boolean))].sort();
            const inZone = tZone ? vu.filter((u) => low(u.zone) === low(tZone)) : vu;
            const inState = tState ? inZone.filter((u) => [u.state, ...String(u.states || "").split(",")].map(low).includes(low(tState))) : inZone;
            const inHod = tHod ? inState.filter((u) => isUnderHod(allUsers, u.name, tHod)) : inState;
            const zones = uniq(vu.map((u) => u.zone));
            const states = uniq(inZone.flatMap((u) => [u.state, ...String(u.states || "").split(",")]));
            const hods = hodNamesOf(inState.length ? inState : vu);
            /* on Project Projection the Sales/Specs toggle also narrows the User
               list to that side — a Sales project is a sales person's, a Specs
               project a spec person's, so the two should never be mixed here */
            let inHodSide = inHod;
            if (cfgKey === "projectProjection") {
              const wantSpec = projSide === "Specs";
              const picked = inHod.filter((u) => wantSpec ? /spec/i.test(`${u.role || ""} ${u.designation || ""}`) : /sales/i.test(`${u.role || ""} ${u.designation || ""}`));
              if (picked.length) inHodSide = picked;
            }
            const users = uniq(inHodSide.map((u) => u.name));
            const sel = { padding: "8px 12px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: "#fff" };
            return (
              <>
                {zones.length > 0 && <select value={tZone} onChange={(e) => { setTZone(e.target.value); setTState(""); setTHod(""); setTUser(""); }} style={sel} title="Zone"><option value="">All Zones</option>{zones.map((z) => <option key={z}>{z}</option>)}</select>}
                {states.length > 0 && <select value={tState} onChange={(e) => { setTState(e.target.value); setTHod(""); setTUser(""); }} style={sel} title="State"><option value="">All States</option>{states.map((z) => <option key={z}>{z}</option>)}</select>}
                {hods.length > 0 && <select value={tHod} onChange={(e) => { setTHod(e.target.value); setTUser(""); }} style={sel} title="HOD"><option value="">All HODs</option>{hods.map((z) => <option key={z}>{z}</option>)}</select>}
                {/* task: two user filters — Sent by / Received by — so a name
                    never mixes a person's sent and received tasks */}
                {cfgKey === "task"
                  ? (users.length > 0 && <>
                      <select value={tSentBy} onChange={(e) => setTSentBy(e.target.value)} style={sel} title="Sent by"><option value="">All Users (Sent)</option>{users.map((z) => <option key={z}>{z}</option>)}</select>
                      <select value={tRecvBy} onChange={(e) => setTRecvBy(e.target.value)} style={sel} title="Received by"><option value="">All Users (Received)</option>{users.map((z) => <option key={z}>{z}</option>)}</select>
                    </>)
                  : (users.length > 0 && <select value={tUser} onChange={(e) => setTUser(e.target.value)} style={sel} title="User"><option value="">All Users</option>{users.map((z) => <option key={z}>{z}</option>)}</select>)}
              </>
            );
          })()}
          {/* #7 — old standalone "All Users" (createdBy) and "All HOD" dropdowns
              removed; the Zone→State→HOD→User cascade above now covers both. */}
          {/* #7 — "All Spec Persons" / "All Sales Persons" dropdowns removed;
              the Zone→State→HOD→User cascade's User step covers them now. */}
          {["projectProjection", "salesToSpec", "specToSales", "target"].includes(cfgKey) && distinct("status").length > 0 && (
            <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} style={{ padding: "8px 12px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: "#fff" }}>
              <option value="">All Status</option>
              {distinct("status").map((s) => <option key={s}>{s}</option>)}
            </select>
          )}
          {(cfgKey === "enquiry" || cfgKey === "customers") && distinct("state").length > 0 && (
            <select value={fStateM} onChange={(e) => setFStateM(e.target.value)} style={{ padding: "8px 12px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: "#fff" }}>
              <option value="">All States</option>
              {distinct("state").map((s) => <option key={s}>{s}</option>)}
            </select>
          )}
          {hasCol("city") && cfgKey !== "projectProjection" && distinct("city").length > 0 && (
            <select value={fCity} onChange={(e) => setFCity(e.target.value)} style={{ padding: "8px 12px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: "#fff" }}>
              <option value="">All Cities</option>
              {distinct("city").map((c) => <option key={c}>{c}</option>)}
            </select>
          )}
          {hasCol("zone") && distinct("zone").length > 0 && (
            <select value={fZone} onChange={(e) => setFZone(e.target.value)} style={{ padding: "8px 12px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: "#fff" }}>
              <option value="">All Zones</option>
              {distinct("zone").map((z) => <option key={z}>{z}</option>)}
            </select>
          )}
          {hasCol("leadSource") && distinct("leadSource").length > 0 && (
            <select value={fLead} onChange={(e) => setFLead(e.target.value)} style={{ padding: "8px 12px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: "#fff" }}>
              <option value="">All Lead Sources</option>
              {distinct("leadSource").map((l) => <option key={l}>{l}</option>)}
            </select>
          )}
          {hasCol("assignedTo") && distinct("assignedTo").length > 0 && (
            <select value={fAssign} onChange={(e) => setFAssign(e.target.value)} style={{ padding: "8px 12px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: "#fff" }}>
              <option value="">All Assignees</option>
              {distinct("assignedTo").map((a) => <option key={a}>{a}</option>)}
            </select>
          )}
          {cfgKey === "projectProjection" && (
            <div style={{ display: "inline-flex", background: "#eef1ff", borderRadius: 9, padding: 3 }}>
              {["Sales", "Specs"].map((s) => (
                <button key={s} onClick={() => setProjSide(s)} style={{ padding: "6px 16px", borderRadius: 7, border: "none", fontWeight: 700, fontSize: 13, cursor: "pointer", background: projSide === s ? "var(--navy)" : "transparent", color: projSide === s ? "#fff" : "var(--navy)" }}>{s}</button>
              ))}
            </div>
          )}
          {["projectProjection", "exportProjects", "salesToSpec", "specToSales", "target", "leave", "expense", "beatPlan", "task", "euvaLog", "resources", "aiTraining", "offDayWork"].includes(cfgKey) && (
            <button className="btn btn-primary" style={{ padding: "8px 20px", fontWeight: 700 }} onClick={() => setShown(true)}>Show</button>
          )}
        </div>
      )}

      {cfg.tabs && (
        <Tabs
          tabs={cfg.tabs.map((t) => ({
            ...t,
            label: (cfgKey === "projectProjection" && projSide === "Specs" && t.key === "Win") ? "Approved" : t.label,
            /* counted from the rows this login may actually see, and after the
               filters, so the number on a tab matches the rows behind it.
               Counting the raw fetch meant a manager whose team had no tasks
               still read "Pending 13" over an empty table — the whole
               company's tasks, which they are not allowed to open. */
            count: (cfg.tabField && !cfg.noTabFilter && !["projectProjection", "salesToSpec", "specToSales", "target"].includes(cfgKey))
              ? (t.all ? statShown.length : statShown.filter((r) => String(r[cfg.tabField]) === t.key).length)
              : null,
          }))}
          active={tab}
          onChange={setTab}
        />
      )}

      {/* the invitation to press Show comes first: on these modules nobody is
          waiting for the table yet, so "Loading…" only got in the way */}
      {gated && !shown ? (
        <div style={{ padding: 40, textAlign: "center", color: "var(--muted)", fontWeight: 600 }}>Set filters and click <b>Show</b> to view.</div>
      ) : loading ? (
        <div style={{ padding: 16 }}><SkeletonList rows={12} fill /></div>
      ) : err ? (
        <div style={{ padding: 24, background: "#fdecec", color: "#c03636", borderRadius: 12, fontWeight: 600 }}>{err}</div>
      ) : (
        <DataTable
          extraActions={cfgKey === "projectProjection" ? (r) => (
            <span style={{ display: "inline-flex", gap: 4, marginRight: 6 }}>
              <button className="btn" style={{ padding: "3px 8px", fontSize: 11, background: "#e4e8ff", color: "#3949ab" }} onClick={(e) => { e.stopPropagation(); openFull(r, setProjView); }}>View</button>
              <button className="btn" style={{ padding: "3px 8px", fontSize: 11, background: "#efe7fb", color: "#8854d0" }} onClick={(e) => { e.stopPropagation(); setFwdRow(r); }}>Forward</button>
            </span>
          ) : cfg.approveFlow ? (r) => (
            <span style={{ display: "inline-flex", gap: 4, marginRight: 6 }}>
              {(cfg.approveFlow || []).filter((st) => st !== r.status).map((st) => (
                <button key={st} className="btn"
                  style={{ padding: "3px 8px", fontSize: 11, background: st.startsWith("Rej") || st === "Reject" ? "#fdecea" : st === "Paid" ? "#e4e8ff" : "#d7f5ea", color: st.startsWith("Rej") || st === "Reject" ? "#c03636" : st === "Paid" ? "#3949ab" : "#00885f" }}
                  onClick={(e) => { e.stopPropagation(); setStatus(r, st); }}>
                  {st}
                </button>
              ))}
            </span>
          ) : undefined}
          columns={shownColumns}
          rows={visible}
          pageSize={25}
          resetKey={String(tab || "")}
          actions={cfg.actions !== false}
          selectable
          onBulkDelete={canDelete(permName(cfg)) ? handleBulkDelete : null}
          onBulkForward={cfgKey === "projectProjection" ? (ids) => setFwdRow({ bulk: ids.map((id) => rows.find((r) => r._id === id)).filter(Boolean) }) : null}
          /* Opening a row. Project-shaped modules show the full record; the rest
              open the conversation, which is how a task assigned from here gets
              talked about — the admin assigns it, the person replies on their
              phone, and both see the one thread. */
          /* the chat modal fetches the full record itself, so it is handed the
             row as it stands and nothing races it */
          onRowClick={["projectProjection", "salesToSpec", "specToSales"].includes(cfgKey) ? (r) => openFull(r, setProjView) : (cfg.approveFlow || cfg.isSpecThread || cfg.chat) ? (r) => setChatRow(r) : null}
          onChat={(cfg.approveFlow || cfg.isSpecThread || cfg.chat) ? (r) => setChatRow(r) : null}
          onDelete={canDelete(permName(cfg)) ? handleDelete : null}
          onEdit={(cfg.form && cfgKey !== "projectProjection" && canModify(permName(cfg))) ? (r) => { setEditing(r); setShowForm(true); } : null}
        />
      )}
      {/* the page numbers belong with the rows, so they wait for Show as well */}
      {/* the rest of the module is still arriving — said plainly, because the
          totals and the tab counts are not final until it has */}
      {loadingMore > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "10px 2px 0", fontSize: 12.5, fontWeight: 700, color: "var(--muted)" }}>
          <span style={{ width: 12, height: 12, borderRadius: "50%", border: "2px solid #c7d2e8", borderTopColor: "#2b6fb8", display: "inline-block", animation: "ebspin .8s linear infinite" }} />
          Loaded {loadingMore} so far — still loading the rest…
        </div>
      )}
      {/* pagination now lives inside DataTable, over the full filtered+sorted set */}

      {chatRow && <AdminChatModal row={chatRow} cfgKey={cfgKey} onClose={() => setChatRow(null)} onSent={(updated) => { setRows(rows.map((x) => (x._id === updated._id ? updated : x))); setChatRow(updated); }} />}
      {projView && <AdminProjectView rec={projView} onClose={() => setProjView(null)} />}
      {fwdRow && <AdminProjectForward rec={fwdRow} onClose={() => setFwdRow(null)} onSent={() => setFwdRow(null)} />}

      {rejectFor && (
        <div className="modal-mask" onClick={() => setRejectFor(null)}>
          <div className="modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <h3>Reject — reason</h3>
            <p style={{ fontSize: 12.5, color: "var(--muted)", margin: "6px 0 12px" }}>This reason will be sent to {rejectFor.r.createdBy}.</p>
            <textarea rows={3} value={rejectRemark} onChange={(e) => setRejectRemark(e.target.value)} placeholder="Why is this rejected?" style={{ width: "100%", border: "1px solid var(--line)", borderRadius: 9, padding: 10, fontSize: 13, marginBottom: 10 }} />
            <label style={{ fontSize: 12.5, fontWeight: 700 }}>Attachment (optional)</label>
            <input type="file" onChange={async (e) => { const f = e.target.files[0]; if (f) { try { const u = await api.uploadPhoto(f, cfgKey); setRejectDoc(u.url); } catch (er) { alert(er.message); } } }} style={{ margin: "6px 0 12px" }} />
            {rejectDoc && <div style={{ fontSize: 12, color: "#1f9d55", marginBottom: 10 }}>✓ Attached</div>}
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={() => setRejectFor(null)}>Cancel</button>
              <button className="btn btn-danger" onClick={() => { applyStatus(rejectFor.r, rejectFor.status, rejectRemark, rejectDoc); setRejectFor(null); }}>Reject & Send</button>
            </div>
          </div>
        </div>
      )}

      {showColCfg && (
        <div className="modal-mask" onClick={() => setShowColCfg(false)}>
          <div className="modal" style={{ maxWidth: 380 }} onClick={(e) => e.stopPropagation()}>
            <h3>Header Config — show/hide columns</h3>
            <div style={{ maxHeight: 340, overflowY: "auto", margin: "10px 0" }}>
              {cfg.columns.map((c) => (
                <label key={c.key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 4px", fontSize: 13.5, fontWeight: 600 }}>
                  <input type="checkbox" checked={!hiddenCols.includes(c.key)}
                    onChange={() => setHiddenCols((h) => h.includes(c.key) ? h.filter((k) => k !== c.key) : [...h, c.key])} />
                  {c.label}
                </label>
              ))}
            </div>
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={() => setHiddenCols([])}>Show All</button>
              <button className="btn btn-primary" onClick={() => setShowColCfg(false)}>Done</button>
            </div>
          </div>
        </div>
      )}

      {showLogs && (
        <div className="modal-mask" onClick={() => setShowLogs(false)}>
          <div className="modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <h3>Activity Log — {cfg.title}</h3>
            <div style={{ maxHeight: 360, overflowY: "auto", margin: "10px 0" }}>
              {rows.length === 0 ? <p style={{ color: "var(--muted)", fontSize: 13 }}>No records yet.</p> :
                rows.slice(0, 50).map((r, i) => (
                  <div key={i} style={{ borderBottom: "1px solid var(--line)", padding: "8px 0", fontSize: 12.5 }}>
                    <b>{r.id || "#" + r._id}</b> · {r.createdBy || "—"} · {r.createdAt || "—"}
                    {r.status ? <span style={{ float: "right", color: "var(--accent)", fontWeight: 700 }}>{r.status}</span> : null}
                  </div>
                ))}
            </div>
            <div className="modal-foot">
              <button className="btn btn-primary" onClick={() => setShowLogs(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {showForm && cfg.form && (
        <FormModal
          title={editing ? `Edit ${cfg.title}` : (cfg.addLabel || `Add ${cfg.title}`)}
          fields={formFields}
          initial={editing || {}}
          onClose={() => { setShowForm(false); setEditing(null); }}
          onSave={handleSave}
        />
      )}
    </>
  );
}

/* The statuses a record can be moved between from the panel.

   On the phone a task opens with a status dropdown, so the person doing the
   work can move it along; in the panel the same status was printed as plain
   text with no way to change it. These are the same words the phone offers,
   taken from each module's own tabs so the two can never drift apart. */
const STATUS_PICK = {
  task: ["Pending", "In Progress", "Completed", "Close", "Rejected"],
  tickets: ["Pending", "Assigned", "Complete", "Close"],
  enquiry: ["Review Pending", "Inprocess", "Completed", "Win", "Close"],
  projectProjection: ["Running", "Hold", "Win", "Loss"],
  salesToSpec: ["Pending", "Process", "Work Done", "Approved", "Rejected"],
  specToSales: ["Pending", "Process", "Work Done", "Approved", "Rejected"],
};

function AdminChatModal({ row, cfgKey, onClose, onSent }) {
  const [rec, setRec] = useState(row);
  /* Fetch the real record when this opens.

     The list is loaded "slim": the thread, the attachments and the other long
     arrays are left out of it, because sending them for every row made the
     table crawl. The row handed to this modal is therefore a record with an
     empty thread — and since useState only ever reads its argument once, the
     full record fetched a moment later never reached the screen. So the
     messages people had sent from the phone were there on the server, there on
     the phone, and blank here. It is fetched once per record, on open. */
  const rowId = row && row._id;
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    if (!rowId) return;
    api.get(cfgKey, rowId)
      .then((d) => { if (alive.current && d && d.record) setRec({ _id: d.record.id, ...d.record.data, _by: d.record.created_by_name, _at: d.record.created_at }); })
      .catch(() => {});
    /* keyed on the id alone. Keyed on the row object it re-ran whenever the
       parent handed down a new one, and its cleanup then cancelled the fetch
       that was about to deliver the messages — which is why they appeared one
       time and not the next. */
  }, [rowId, cfgKey]);
  const [text, setText] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [stBusy, setStBusy] = useState(false);
  /* Attachments are not shown until asked for.

     A record's photos are stored inside it as base64, so opening one that
     carries five of them meant the browser drawing several megabytes of image
     the moment the window appeared — the modal hung before anything could be
     read. They sit behind a View button now: the window opens at once, and the
     photos load only when they are actually wanted. */
  const [showAtt, setShowAtt] = useState(false);
  const thread = rec.thread || [];
  const statusOpts = STATUS_PICK[cfgKey] || [];

  /* Changing the status here does exactly what the phone does: it saves the
     record, which is what makes the server stamp a task as finished and work
     out whether it was on time. The people on the record are then told. */
  const changeStatus = async (next) => {
    if (!next || next === rec.status || stBusy) return;
    setStBusy(true);
    try {
      const me = (auth.user && auth.user.name) || "Admin";
      const newThread = [...thread, { by: me, text: `Status changed to ${next}`, doc: "", at: new Date().toLocaleString("en-IN") }];
      const data = { ...rec, status: next, thread: newThread };
      delete data._id;
      await api.update(cfgKey, rec._id, data);
      /* read it back so the server's own stamps — finished at, time taken,
         on time or not — are on screen straight away */
      let fresh = { ...rec, status: next, thread: newThread };
      try {
        const d = await api.get(cfgKey, rec._id);
        if (d && d.record) fresh = { _id: d.record.id, ...d.record.data };
      } catch {}
      setRec(fresh); onSent(fresh);
      const assignees = Array.isArray(rec.assigneeList) && rec.assigneeList.length
        ? rec.assigneeList
        : String(rec.assignee || "").split(",").map((x) => x.trim()).filter(Boolean);
      const seen = new Set();
      for (const who of [...assignees, rec.specPerson, rec.salesPerson, rec.createdBy]) {
        const name = String(who || "").trim();
        if (!name || name === me || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        try {
          await api.notify({
            to: name, title: `${rec.id || cfgKey} — ${next}`,
            message: `${me} changed the status to ${next}.`,
            link: `/app/thread/${cfgKey}/${rec._id}`,
            createdAt: new Date().toLocaleString("en-IN"),
          });
        } catch {}
      }
    } catch (e) { alert("Could not change the status: " + e.message); }
    setStBusy(false);
  };

  const send = async () => {
    if (!text.trim() && !file) return;
    setBusy(true);
    try {
      let doc = "";
      if (file) { const u = await api.uploadPhoto(file, cfgKey); doc = u.url; }
      const newThread = [...thread, { by: (auth.user && auth.user.name) || "Admin", text: text.trim(), doc, at: new Date().toLocaleString("en-IN") }];
      const data = { ...rec, thread: newThread }; delete data._id;
      await api.update(cfgKey, rec._id, data);
      /* Who should hear about this.

         It went to whoever created the row, which is right when the person on
         the phone raised it. For a task the admin assigns, the admin IS the
         creator, so the message was addressed back to the sender and the person
         who had to do the task was never told. The people on this record are
         tried in turn, and whoever sent this message is skipped. The link makes
         the notification open the conversation on the phone rather than
         dropping the person somewhere they have to find it again. */
      const me = (auth.user && auth.user.name) || "Admin";
      /* a task can name several people, so the list is used where there is one
         and the single name only as a fallback */
      const assignees = Array.isArray(rec.assigneeList) && rec.assigneeList.length
        ? rec.assigneeList
        : String(rec.assignee || "").split(",").map((x) => x.trim()).filter(Boolean);
      const candidates = [...assignees, rec.specPerson, rec.salesPerson, rec.createdBy];
      const seen = new Set();
      for (const who of candidates) {
        const name = String(who || "").trim();
        if (!name || name === me || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        try {
          await api.notify({
            to: name,
            title: "Message on " + (rec.id || cfgKey),
            message: `${me}: ${text.trim() || "sent a document"}`,
            link: `/app/thread/${cfgKey}/${rec._id}`,
            createdAt: new Date().toLocaleString("en-IN"),
          });
        } catch {}
      }
      const updated = { ...rec, thread: newThread };
      setRec(updated); onSent(updated); setText(""); setFile(null);
    } catch (e) { alert(e.message); }
    setBusy(false);
  };

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 480, display: "flex", flexDirection: "column", maxHeight: "80vh" }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginBottom: 4 }}>{rec.id} · {rec.project || rec.name || rec.category || rec.type || ""}</h3>
        {(() => {
          /* Show "creator ↔ the OTHER party". Spec-to-Sales rows are created by the
             spec person and also carry that same spec person in specPerson, so
             picking specPerson first printed "Tanisha ↔ Tanisha". Pick whichever of
             spec/sales person is NOT the creator (that's the counterparty). */
          const other = [rec.specPerson, rec.salesPerson].find((p) => p && p !== rec.createdBy) || rec.specPerson || rec.salesPerson;
          return <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 8 }}>{rec.createdBy} {other ? "↔ " + other : ""} {rec.help ? "· " + rec.help : ""}</div>;
        })()}
        {(() => {
          /* every attachment on this record, however it was stored, with
             duplicates removed. A placeholder (a stripped base64 the list sent)
             is never offered — only the real thing, which the full record that
             the modal fetched carries. */
          const atts = [rec.photo, rec.doc, ...(Array.isArray(rec.photos) ? rec.photos : []), ...(Array.isArray(rec.attachments) ? rec.attachments : [])]
            .filter(Boolean).filter((u) => String(u) !== "__heavy__")
            .filter((u, i, a) => a.indexOf(u) === i);
          if (!atts.length) return null;
          /* admin attachments are stored inline as base64 data: URLs; Chrome
             refuses to open a data: URL inside an iframe (shows about:blank), so
             a data: URL is turned into a Blob URL and opened directly. A normal
             http(s) URL (the phone's uploaded files) keeps the iframe view. */
          const open = (u) => {
            try {
              const s = String(u);
              if (/^data:/i.test(s)) {
                const comma = s.indexOf(",");
                const mime = (s.slice(5, comma).split(";")[0]) || "application/octet-stream";
                const bin = atob(s.slice(comma + 1));
                const arr = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
                const blobUrl = URL.createObjectURL(new Blob([arr], { type: mime }));
                window.open(blobUrl, "_blank");
                return;
              }
              const w = window.open();
              if (w) w.document.write(`<iframe src="${s}" style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe>`);
            } catch { /* popup blocked */ }
          };
          return (
            <div style={{ marginBottom: 10 }}>
              {!showAtt ? (
                <button className="btn btn-soft" style={{ padding: "7px 14px", fontSize: 12.5, fontWeight: 700 }} onClick={() => setShowAtt(true)}>
                  📎 View Attachment{atts.length > 1 ? `s (${atts.length})` : ""}
                </button>
              ) : (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {atts.map((u, i) => (
                    /^data:application\/pdf/i.test(String(u)) || /\.pdf($|\?)/i.test(String(u))
                      ? <button key={i} className="btn btn-soft" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => open(u)}>📄 PDF {i + 1}</button>
                      : <img key={i} src={u} alt={`Attachment ${i + 1}`} loading="lazy" onClick={() => open(u)}
                          style={{ width: 54, height: 54, objectFit: "cover", borderRadius: 7, border: "1px solid #dfe4f0", cursor: "pointer" }} />
                  ))}
                </div>
              )}
            </div>
          );
        })()}
        <div style={{ background: "#f6f8fd", borderRadius: 10, padding: "9px 11px", fontSize: 12, display: "grid", gap: 4, marginBottom: 10 }}>
          {rec.category && <div><b>Category:</b> {rec.category}</div>}
          {rec.type && <div><b>Type:</b> {rec.type}</div>}
          {(rec.amount != null && rec.amount !== "") && <div><b>Amount:</b> ₹{Number(rec.amount).toLocaleString("en-IN")}</div>}
          {(rec.value) && <div><b>Value:</b> ₹{Number(rec.value).toLocaleString("en-IN")}</div>}
          {rec.date && <div><b>Date:</b> {rec.date}</div>}
          {rec.from && <div><b>From:</b> {rec.from}</div>}
          {rec.to && <div><b>To:</b> {rec.to}</div>}
          {rec.mode && <div><b>Mode:</b> {rec.mode}</div>}
          {rec.firm && <div><b>Firm:</b> {rec.firm}</div>}
          {rec.city && <div><b>City:</b> {rec.city}</div>}
          {rec.approvedBy && <div><b>Approved By:</b> {rec.approvedBy}</div>}
          {rec.status && !statusOpts.length && <div><b>Status:</b> {rec.status}</div>}
        </div>
        {statusOpts.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 10, flexWrap: "wrap" }}>
            <b style={{ fontSize: 12, color: "#64748b" }}>Status</b>
            <select value={rec.status || statusOpts[0]} disabled={stBusy}
              onChange={(e) => changeStatus(e.target.value)}
              style={{ padding: "8px 12px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13, background: "#fff", fontWeight: 700, minWidth: 150 }}>
              {[...new Set([...(rec.status ? [rec.status] : []), ...statusOpts])].map((o) => <option key={o}>{o}</option>)}
            </select>
            {stBusy && <span style={{ fontSize: 12, color: "var(--muted)" }}>Saving…</span>}
            {rec.completedAt && <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
              Finished {new Date(rec.completedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" })}
              {rec.onTime === true ? " · on time" : rec.onTime === false ? " · late" : ""}
            </span>}
          </div>
        )}
        {/* The description, and a leave's reason, in a block of their own.

            They used to sit on one line inside the small grey panel above,
            squeezed in beside their bold label at twelve pixels with the rest
            of the fields — so anything longer than a sentence was crushed into
            a corner of a box built for one-word values, and the colours came
            from whatever the panel happened to be using rather than being set
            here. They are the part of a task somebody actually opens it to
            read, so they get the full width, wrap properly, keep the line
            breaks that were typed, and are given their own colours so nothing
            can make the text dark on dark. Something enormous scrolls inside
            its own box rather than pushing the modal off the screen. */}
        {[["Description", rec.desc], ["Reason", rec.reason]]
          .filter(([, v]) => v && String(v).trim() && String(v).trim() !== "--")
          .map(([label, v]) => (
            <div key={label} style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11.5, fontWeight: 800, color: "#64748b", marginBottom: 5, letterSpacing: ".02em", textTransform: "uppercase" }}>{label}</div>
              <div style={{
                background: "#ffffff", color: "#1f2937",
                border: "1px solid #e3e8f5", borderLeft: "3px solid #2b6fb8",
                borderRadius: 10, padding: "11px 13px",
                fontSize: 13.5, lineHeight: 1.65,
                whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "break-word",
                maxHeight: 320, overflowY: "auto",
              }}>{String(v)}</div>
            </div>
          ))}
        <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8, padding: "6px 0", minHeight: 160 }}>
          {thread.length === 0 && <div style={{ textAlign: "center", color: "var(--muted)", fontSize: 13, padding: 16 }}>No messages yet.</div>}
          {thread.map((m, i) => {
            const mine = m.by === ((auth.user && auth.user.name) || "Admin");
            return (
              <div key={i} style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "75%" }}>
                <div style={{ background: mine ? "var(--navy)" : "#f0f2fa", color: mine ? "#fff" : "var(--ink)", borderRadius: 12, padding: "8px 12px", fontSize: 13 }}>
                  {m.text}
                  {m.doc && (String(m.doc).match(/\.pdf$/i)
                    ? <a href={m.doc} target="_blank" rel="noreferrer" style={{ display: "block", marginTop: 4, color: mine ? "#cfe0ff" : "var(--accent)", fontSize: 12, fontWeight: 700 }}>📄 View PDF</a>
                    : <a href={m.doc} target="_blank" rel="noreferrer" style={{ display: "block", marginTop: 4 }}><img src={m.doc} alt="" style={{ maxWidth: 150, borderRadius: 8 }} /></a>)}
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 2, textAlign: mine ? "right" : "left" }}>{m.by} · {m.at}</div>
              </div>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", borderTop: "1px solid var(--line)", paddingTop: 10, marginTop: 8 }}>
          <label style={{ cursor: "pointer", color: "var(--muted)" }}>📎<input type="file" style={{ display: "none" }} onChange={(e) => setFile(e.target.files[0])} /></label>
          <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} placeholder={file ? file.name : "Type a reply…"} style={{ flex: 1, border: "1px solid var(--line)", borderRadius: 20, padding: "9px 14px", fontSize: 13, outline: "none" }} />
          <button className="btn btn-primary" disabled={busy} onClick={send} style={{ borderRadius: 20 }}>Send</button>
        </div>
      </div>
    </div>
  );
}

/* Full Project Projection detail (admin) — shows everything the app captured */
function AdminProjectView({ rec, onClose }) {
  const d = rec || {};
  const Row = ({ l, v }) => v ? <div style={{ marginBottom: 4 }}><b style={{ color: "#64708a" }}>{l}:</b> {v}</div> : null;
  /* photos load on a View click, not the moment the window opens — see the
     note in the chat modal; a real photo only, never a stripped placeholder */
  const [showPics, setShowPics] = useState(false);
  const real = (u) => u && String(u) !== "__heavy__";
  /* every attachment on the project itself — the single `photo`, the `doc`, and
     the full `photos` array the app now sends when several are attached. Only
     the first used to show; the rest were dropped. Duplicates removed. */
  const atts = [d.photo, d.doc, ...(Array.isArray(d.photos) ? d.photos : []), ...(Array.isArray(d.attachments) ? d.attachments : [])]
    .filter(real).filter((u, i, a) => a.indexOf(u) === i);
  /* a data: URL won't open inside an iframe in Chrome, so turn it into a Blob
     URL; a normal http(s) URL keeps the iframe view */
  const openAtt = (u) => {
    try {
      const s = String(u);
      if (/^data:/i.test(s)) {
        const comma = s.indexOf(",");
        const mime = (s.slice(5, comma).split(";")[0]) || "application/octet-stream";
        const bin = atob(s.slice(comma + 1));
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        window.open(URL.createObjectURL(new Blob([arr], { type: mime })), "_blank");
        return;
      }
      /* open the file's URL directly in a new tab. It used to be wrapped in an
         iframe on an about:blank tab, but the file lives on the API host
         (salesforce.eurobond.co.in) while the panel is on crm.eurobond.co.in,
         and that host blocks cross-origin framing — so the frame showed
         "refused to connect". A top-level open is not framed, so it loads. */
      window.open(s, "_blank", "noopener");
    } catch { /* popup blocked */ }
  };
  const picCount = atts.length + (d.followups || []).filter((f) => real(f.photo)).length;
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.5)", zIndex: 9999, display: "grid", placeItems: "center", padding: 18 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 14, maxWidth: 560, width: "100%", maxHeight: "90vh", overflowY: "auto", padding: 22 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h2 style={{ margin: 0, fontSize: 19 }}>{d.projectName || d.name || "Project"}</h2>
          <button className="btn" onClick={onClose}>✕ Close</button>
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.6 }}>
          <Row l="Project Id" v={d.id} />
          <Row l="Created By" v={d.createdBy} />
          <Row l="Created At" v={d.createdAt} />
          <Row l="Status" v={d.status || "Open"} />
          <Row l="Visit Date" v={d.visitDate} />
          <Row l="Project Type" v={d.projectType} />
          <Row l="City" v={d.city} />
          <Row l="Expected Month" v={d.expectedMonth} />
          <Row l="Approval Status" v={d.approvalStatus} />
          <Row l="Category (Specs)" v={d.category} />
          <Row l="Category Firm" v={d.categoryFirm} />
          <Row l="Spec Person" v={d.specPerson} />
          <Row l="Sales Person" v={d.salesPerson} />
          <Row l="Help / Work" v={d.helpNeeded} />
          <Row l="Sq.Mtr (Win)" v={d.winSqm} />
          <Row l="Sales Done (Win)" v={d.winSales ? "₹" + Number(d.winSales).toLocaleString("en-IN") : ""} />
          <Row l="Status Remark" v={d.statusRemark} />
        </div>

        {picCount > 0 && !showPics && (
          <button className="btn btn-soft" style={{ padding: "7px 14px", fontSize: 12.5, fontWeight: 700, marginTop: 10 }} onClick={() => setShowPics(true)}>
            📎 View Photo{picCount > 1 ? `s (${picCount})` : ""}
          </button>
        )}

        {(d.contacts || []).length > 0 && <h4 style={{ margin: "14px 0 6px" }}>Contacts</h4>}
        {(d.contacts || []).map((c, i) => (
          <div key={i} style={{ background: "#f4f6fc", borderRadius: 8, padding: 10, marginBottom: 6, fontSize: 12.5 }}>
            <div style={{ fontWeight: 700 }}>{c.category} · {c.firmName}</div>
            {(c.people || []).map((p, j) => <div key={j} style={{ color: "#64708a" }}>{p.person} {p.number ? "· " + p.number : ""} {p.email ? "· " + p.email : ""}</div>)}
          </div>
        ))}

        {(d.items || []).filter((it) => it.grade).length > 0 && <h4 style={{ margin: "14px 0 6px" }}>Products</h4>}
        {(d.items || []).map((it, i) => it.grade && <div key={i} style={{ fontSize: 12.5, color: "#64708a", marginBottom: 3 }}>{it.grade} · {it.colourCode} · Qty {it.qty}</div>)}

        {/* Reply / Remarks History — the same thread the app shows, so admin
            sees every reply the mentioned sales/spec person sent back */}
        {(d.replies || []).length > 0 && <h4 style={{ margin: "14px 0 6px" }}>Reply / Remarks History ({d.replies.length})</h4>}
        {(d.replies || []).slice().reverse().map((rp, i) => (
          <div key={i} style={{ borderLeft: "3px solid #1f9d55", background: "#f7fdf9", borderRadius: 7, padding: "7px 10px", marginBottom: 5 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700 }}>{rp.by}{rp.status ? " · " + rp.status : ""}</div>
            {rp.remark && <div style={{ fontSize: 12.5 }}>{rp.remark}</div>}
            {rp.at && <div style={{ fontSize: 10.5, color: "#8a93a8" }}>{rp.at}</div>}
            {showPics && real(rp.attachment) && <img src={rp.attachment} alt="" loading="lazy" style={{ width: 80, height: 80, objectFit: "cover", borderRadius: 7, marginTop: 4 }} />}
          </div>
        ))}

        {(d.followups || []).length > 0 && <h4 style={{ margin: "14px 0 6px" }}>Followup History ({d.followups.length})</h4>}
        {(d.followups || []).slice().reverse().map((fu, i) => (
          <div key={i} style={{ borderLeft: "3px solid #3949ab", background: "#f7f9ff", borderRadius: 7, padding: "7px 10px", marginBottom: 5 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700 }}>{fu.date}</div>
            <div style={{ fontSize: 12.5 }}>{fu.remark}</div>
            {showPics && real(fu.photo) && <img src={fu.photo} alt="" loading="lazy" style={{ width: 80, height: 80, objectFit: "cover", borderRadius: 7, marginTop: 4 }} />}
          </div>
        ))}

        {/* Spec↔Sales keep their follow-up as a message thread rather than
            replies/followups, so show that here too (with the reject remark) */}
        {d.rejectRemark && (
          <div style={{ marginTop: 8, borderLeft: "3px solid #c03636", background: "#fff5f5", borderRadius: 7, padding: "7px 10px" }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "#c03636" }}>Rejection Remark</div>
            <div style={{ fontSize: 12.5 }}>{d.rejectRemark}</div>
          </div>
        )}
        {(d.thread || []).length > 0 && <h4 style={{ margin: "14px 0 6px" }}>Followup / Remarks ({d.thread.length})</h4>}
        {(d.thread || []).slice().reverse().map((m, i) => (
          <div key={i} style={{ borderLeft: "3px solid #1f9d55", background: "#f7fdf9", borderRadius: 7, padding: "7px 10px", marginBottom: 5 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700 }}>{m.by || "—"}</div>
            {m.text && <div style={{ fontSize: 12.5 }}>{m.text}</div>}
            {m.at && <div style={{ fontSize: 10.5, color: "#8a93a8" }}>{m.at}</div>}
            {showPics && real(m.doc) && (/\.pdf($|\?)/i.test(String(m.doc))
              ? <button className="btn btn-soft" style={{ padding: "3px 9px", fontSize: 11, marginTop: 4 }} onClick={() => openAtt(m.doc)}>📄 PDF</button>
              : <img src={m.doc} alt="" loading="lazy" onClick={() => openAtt(m.doc)} style={{ width: 80, height: 80, objectFit: "cover", borderRadius: 7, marginTop: 4, cursor: "pointer" }} />)}
          </div>
        ))}

        {showPics && atts.length > 0 && (
          <>
            <h4 style={{ margin: "14px 0 6px" }}>Photo{atts.length > 1 ? `s (${atts.length})` : ""}</h4>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {atts.map((u, i) => (
                /^data:application\/pdf/i.test(String(u)) || /\.pdf($|\?)/i.test(String(u))
                  ? <button key={i} className="btn btn-soft" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => openAtt(u)}>📄 PDF {i + 1}</button>
                  : <img key={i} src={u} alt={`Attachment ${i + 1}`} loading="lazy" onClick={() => openAtt(u)}
                      style={{ width: 150, maxWidth: "100%", borderRadius: 10, cursor: "pointer" }} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* Admin forward project to a user */
/* Admin -> message the people on a project row. The message lands as a
   notification; tapping it opens the full text in a popup. */
function AdminProjectMessage({ rec, onClose }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const people = [...new Set([rec.createdBy, rec.salesPerson, rec.specPerson, rec.name]
    .filter(Boolean).join(",").split(",").map((x) => x.trim()).filter(Boolean))];

  const send = async () => {
    if (!msg.trim()) { alert("Type a message"); return; }
    if (!people.length) { alert("No one is linked to this record"); return; }
    setBusy(true);
    try {
      for (const to of people) {
        await api.create("notification", {
          title: "Message from Admin",
          message: `${rec.projectName || rec.name || "Project"}: ${msg.trim()}`,
          to, link: "/app/notifications", at: new Date().toISOString(),
        });
      }
      alert(`Message sent to ${people.length} person(s).`);
      onClose();
    } catch (e) { alert(e.message); setBusy(false); }
  };

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.5)", zIndex: 9999, display: "grid", placeItems: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, maxWidth: 420, width: "100%", padding: 20 }}>
        <h3 style={{ marginTop: 0, fontSize: 16 }}>💬 Message about {rec.projectName || rec.name || "this project"}</h3>
        <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 10 }}>
          To: {people.length ? people.join(", ") : "—"}
        </div>
        <textarea rows={5} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Write your message…"
          style={{ width: "100%", padding: "10px 12px", borderRadius: 10, border: "1px solid var(--line)", fontSize: 13.5, marginBottom: 12 }} />
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn" style={{ flex: 1 }} onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" style={{ flex: 1 }} disabled={busy} onClick={send}>{busy ? "Sending…" : "Send"}</button>
        </div>
      </div>
    </div>
  );
}

function AdminProjectForward({ rec, onClose, onSent }) {
  const projects = rec.bulk ? rec.bulk : [rec];
  /* which side these projects are on — a Specs project is handed only to a
     Specs person, a Sales project only to a Sales person */
  const sideSpec = !!projects[0]?.isSpec;
  const [users, setUsers] = useState([]);       // full objects, to read role/designation
  const [uq, setUq] = useState("");
  const [sel, setSel] = useState([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.listUsers().then((d) => setUsers((d.users || []).filter((u) => u.status == 1))).catch(() => {}); }, []);
  /* classify a person by their role/designation text, the same cue the app uses */
  const isSpecP = (u) => /spec/i.test(`${u.role || ""} ${u.designation || ""}`);
  const isSalesP = (u) => /sales/i.test(`${u.role || ""} ${u.designation || ""}`);
  /* only this side's people; if nobody is classified (no role data) fall back to
     everyone so forwarding is never blocked */
  const sideNames = (() => {
    const picked = users.filter((u) => sideSpec ? isSpecP(u) : isSalesP(u)).map((u) => u.name);
    return picked.length ? picked : users.map((u) => u.name);
  })();
  const send = async () => {
    if (!sel.length) { alert("Select a person"); return; }
    setBusy(true);
    try {
      /* the new holder (handover is to one owner; if several picked, the first
         becomes owner and the rest are on the forwards trail) */
      const owner = sel[0];
      for (const pr of projects) {
        /* re-fetch the FULL record — an admin list row can have heavy content
           trimmed, so forwarding from it would wipe photos/contacts/items. */
        let base = pr;
        try { const d = await api.get("projectProjection", pr._id); base = { _id: d.record.id, ...d.record.data }; } catch {}
        const fwd = [...(base.forwards || []), ...sel.map((to) => ({ to, note, by: "Admin", at: new Date().toLocaleString("en-IN") }))];
        /* handover: it moves to the new owner — Created By becomes them, and the
           side's person field (specPerson / salesPerson) follows, so admin and
           the app both read the new owner. `forwardedTo` carries everyone it was
           sent to; the full remarks & history travel with the record. */
        const sideField = base.isSpec ? { specPerson: owner } : { salesPerson: owner };
        await api.update("projectProjection", base._id, { ...base, ...sideField, createdBy: owner, forwards: fwd, forwardedTo: sel, forwardedBy: "Admin", forwardedAt: new Date().toISOString() });
        /* if this project was mentioned across to the other desk, move the same
           side's person on those linked Sales⇄Spec records too */
        try {
          for (const mod of ["salesToSpec", "specToSales"]) {
            const md = await api.list(mod, false).catch(() => ({ records: [] }));
            const linked = (md.records || []).map((r) => ({ _id: r.id, ...r.data })).filter((r) => r.projId === base._id);
            for (const lk of linked) {
              await api.update(mod, lk._id, { ...lk, ...(base.isSpec ? { specPerson: owner } : { salesPerson: owner }) });
            }
          }
        } catch {}
        for (const to of sel) { try { await api.create("notification", { title: "Project Forwarded", message: `Admin forwarded "${pr.projectName}"${note ? ": " + note : ""}`, to, link: "/app/m/projectProjection", at: new Date().toISOString() }); } catch {} }
      }
      onSent();
    } catch (e) { alert(e.message); setBusy(false); }
  };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(10,16,40,.5)", zIndex: 9999, display: "grid", placeItems: "center", padding: 18 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 14, maxWidth: 440, width: "100%", maxHeight: "88vh", overflowY: "auto", padding: 20 }}>
        <h3 style={{ marginTop: 0 }}>Forward {projects.length > 1 ? projects.length + " Projects" : "Project"}</h3>
        <label style={{ fontWeight: 700, fontSize: 13, display: "block", marginBottom: 6 }}>
          Forward to (one person) · <span style={{ color: sideSpec ? "#7b1fa2" : "#2f4ad0" }}>{sideSpec ? "Specs persons only" : "Sales persons only"}</span>
        </label>
        <input value={uq} onChange={(e) => setUq(e.target.value)} placeholder="Search a person…" style={{ width: "100%", padding: "8px 11px", borderRadius: 9, border: "1.5px solid #d7dcef", fontSize: 13, marginBottom: 6 }} />
        {uq.trim() && (
          <div style={{ maxHeight: 180, overflowY: "auto", border: "1px solid #e3e8f5", borderRadius: 9, marginBottom: 8 }}>
            {sideNames.filter((u) => u.toLowerCase().includes(uq.toLowerCase()) && !sel.includes(u)).map((u) => (
              <div key={u} onClick={() => { setSel([u]); setUq(""); }} style={{ padding: "9px 12px", fontSize: 13, cursor: "pointer", borderBottom: "1px solid #f4f6fc" }}>{u}</div>
            ))}
          </div>
        )}
        {sel.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
            {sel.map((u) => (
              <span key={u} style={{ background: "#eef1ff", color: "var(--navy)", borderRadius: 16, padding: "5px 10px", fontSize: 12.5, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 6 }}>
                {u} <span onClick={() => setSel([])} style={{ cursor: "pointer", color: "#c03636" }}>✕</span>
              </span>
            ))}
          </div>
        )}
        <label style={{ fontWeight: 700, fontSize: 13 }}>Note (optional)</label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} style={{ width: "100%", padding: 10, borderRadius: 9, border: "1.5px solid #d7dcef", marginBottom: 12 }} />
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn" onClick={onClose} style={{ flex: 1 }}>Cancel</button>
          <button className="btn btn-primary" onClick={send} disabled={busy || !sel.length} style={{ flex: 1 }}>{busy ? "Sending…" : "Forward"}</button>
        </div>
      </div>
    </div>
  );
}
