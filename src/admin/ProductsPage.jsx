import { useEffect, useState } from "react";
import { Package, Upload, X, Trash2 } from "lucide-react";
import { PageHead, StatCard } from "../components/ui.jsx";
import { api } from "../lib/api.js";
import { useBulk, BulkHead, BulkCell, BulkBar } from "../components/Bulk.jsx";

/* Products master — four categories behind one page.

   ACP Products keeps its own dedicated server tables (products.php) exactly as
   before, so nothing about the live ACP data changes. The three new categories
   — Louvers, Fins and Shapes — each have different columns, so they are kept as
   ordinary records (records.php, one module key each) rather than forcing them
   into the ACP shape. The app reads each category from its own source. */

/* Split one CSV line into its fields.

   A regular expression over the whole line cannot do this: an empty field is
   two commas with nothing between them, and a pattern that asks for at least
   one character skips it, which silently moved every later value one column to
   the left. This walks the line instead, so an empty field stays an empty
   field, and a comma inside quotes ("0.50 AL, LDPE") stays part of its value. */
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
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      out.push(cur); cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/* The three records-backed categories and the columns each one carries.
   `k` is the stored field, `label` is its column/CSV heading, `select` makes a
   fixed dropdown, `num` keeps only digits. */
/* Each records-backed category mirrors the ACP layout: a `nameField` is the
   product/grade the user picks from a dropdown (like ACP's Grade Name), and
   `detail` are the columns shown for the rows under that product. Shapes keeps
   NO size in the master — the three fixed sizes are offered in the app's
   quotation dropdown instead. */
const CATS = {
  louvers: {
    key: "louvers", module: "louvers", label: "Louvers",
    nameField: { k: "productCode", label: "Product Code", ph: "e.g. LV-01" },
    detail: [
      { k: "colourCode", label: "Colour Code / Series Code", ph: "e.g. ER 501" },
      { k: "gradeCode", label: "Grade Code", ph: "e.g. 3BRB" },
      { k: "width", label: "Width", ph: "e.g. 100 mm" },
      { k: "price", label: "Price", num: true, ph: "e.g. 450" },
    ],
  },
  fins: {
    key: "fins", module: "fins", label: "Fins",
    nameField: { k: "productCode", label: "Product Code", ph: "e.g. FN-01" },
    detail: [
      { k: "colourCode", label: "Colour Code / Series Code", ph: "e.g. ER 501" },
      { k: "gradeCode", label: "Grade Code", ph: "e.g. 3BRB" },
      { k: "size", label: "Size", ph: "e.g. 50x100" },
      { k: "price", label: "Price", num: true, ph: "e.g. 400" },
    ],
  },
  shapes: {
    key: "shapes", module: "shapes", label: "Shapes",
    nameField: { k: "shapeCode", label: "Shape Code", ph: "e.g. SH-01" },
    detail: [
      { k: "colourCode", label: "Colour Code / Series Code", ph: "e.g. ER 501" },
      { k: "colour", label: "Colour", ph: "e.g. Brush Silver" },
      { k: "gradeCode", label: "Grade Code", ph: "e.g. 3BRB" },
      /* price depends on size, so size lives on the master row (one row per
         size, each with its own price) — the three fixed sizes */
      { k: "size", label: "Size", select: ["500 x 500", "1000 x 1000", "250 x 1000"] },
      { k: "price", label: "Price", num: true, ph: "e.g. 150" },
    ],
  },
};
/* every field of a category (name first), for the Add/Edit form and CSV */
const allFields = (c) => [c.nameField, ...c.detail];

const TABS = [
  { key: "acp", label: "ACP" },
  { key: "louvers", label: "Louvers" },
  { key: "fins", label: "Fins" },
  { key: "shapes", label: "Shapes" },
];

export default function ProductsPage() {
  const [tab, setTab] = useState("acp");
  return (
    <div>
      <PageHead crumb="Master" title="Products Master" />
      {/* the action buttons sit at the very top (rendered inside each tab),
          and the category switcher is the box just below them */}
      {tab === "acp" ? <AcpProductsTab tab={tab} setTab={setTab} /> : <RecordMasterTab cat={CATS[tab]} key={tab} tab={tab} setTab={setTab} />}
    </div>
  );
}

/* category switcher, styled as one rounded box */
function CategoryTabs({ tab, setTab }) {
  return (
    <div style={{ display: "inline-flex", gap: 4, background: "#eef1ff", padding: 5, borderRadius: 12, marginBottom: 16, boxShadow: "var(--shadow-3d, 0 4px 14px rgba(20,25,60,.12))", flexWrap: "wrap" }}>
      {TABS.map((t) => {
        const on = tab === t.key;
        return (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{
              padding: "8px 20px", borderRadius: 9, border: "none", cursor: "pointer", fontWeight: 800, fontSize: 13,
              background: on ? "var(--navy, #1c2340)" : "transparent",
              color: on ? "#fff" : "var(--navy, #1c2340)",
            }}>{t.label}</button>
        );
      })}
    </div>
  );
}

/* ---------------- ACP Products (unchanged server data) ---------------- */
function AcpProductsTab({ tab, setTab }) {
  const [names, setNames] = useState([]);
  const [sel, setSel] = useState("");
  const [rows, setRows] = useState([]);
  const [count, setCount] = useState({ rows: 0, products: 0 });
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [editRow, setEditRow] = useState(null);

  const loadNames = () => {
    api.productNames().then((d) => setNames(d.names || [])).catch(() => {});
    api.productsCount().then((d) => setCount(d)).catch(() => {});
  };
  useEffect(loadNames, []);
  useEffect(() => {
    if (!sel) { setRows([]); return; }
    api.productsByName(sel).then((d) => setRows(d.rows || [])).catch(() => setRows([]));
  }, [sel]);

  const filteredNames = q ? names.filter((n) => n.toLowerCase().includes(q.toLowerCase())) : names;

  const delProduct = async () => {
    if (!sel) return;
    if (!confirm(`Delete ALL colour codes of "${sel}"? This cannot be undone.`)) return;
    try { await api.productDelete(sel); setRows([]); setSel(""); loadNames(); }
    catch (e) { alert(e.message); }
  };
  const rowKey = (r) => `${r.code || ""}|${r.colour || ""}`;
  const bulk = useBulk(rows, rowKey);
  const delManyRows = async (keys) => {
    const picked = rows.filter((r) => keys.includes(rowKey(r)));
    for (const r of picked) { try { await api.productRowDelete(sel, r.code, r.colour); } catch {} }
    setRows((rs) => rs.filter((x) => !keys.includes(rowKey(x))));
    api.productsCount().then(setCount).catch(() => {});
  };

  const delRow = async (r) => {
    if (!confirm(`Delete colour code ${r.code} (${r.colour}) from ${sel}?`)) return;
    try { await api.productRowDelete(sel, r.code, r.colour); setRows((rs) => rs.filter((x) => !(x.code === r.code && x.colour === r.colour))); api.productsCount().then(setCount); }
    catch (e) { alert(e.message); }
  };

  const importCsv = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      const header = csvFields(lines[0]).map((h) => h.toLowerCase());
      const exact = (...names) => header.findIndex((h) => names.includes(h));
      const pick = (full, loose, not = []) => {
        const e = exact(...full);
        if (e >= 0) return e;
        return header.findIndex((h) => loose.some((k) => h.includes(k)) && !not.some((n) => h.includes(n)));
      };
      const pIdx   = pick(["product name (grade name)", "product name", "product"], ["product"]);
      const tIdx   = pick(["thickness"], ["thickness"]);
      const cIdx   = pick(["colour code", "color code", "code"], ["code"], ["grade"]);
      const colIdx = pick(["colour", "color"], ["colour", "color"], ["code"]);
      const gIdx   = pick(["grade code", "grade"], ["grade"], ["product", "name"]);
      const prIdx  = pick(["standard price (per sq.ft)", "standard price", "price"], ["price", "rate"]);
      if (pIdx < 0) { alert("CSV needs at least a 'Product Name' column."); setBusy(false); return; }
      const parsed = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = csvFields(lines[i]);
        const clean = (n) => (n >= 0 ? (cols[n] || "") : "");
        const pn = clean(pIdx);
        if (!pn) continue;
        parsed.push({ productName: pn, thickness: clean(tIdx), code: clean(cIdx), colour: clean(colIdx),
                      grade: clean(gIdx), price: clean(prIdx).replace(/[^\d.]/g, "") });
      }
      if (parsed.length === 0) { alert("No valid rows found."); setBusy(false); return; }
      const r = await api.productsImport(parsed);
      alert(`Imported ${r.saved} product rows.`);
      loadNames();
      if (sel) api.productsByName(sel).then((d) => setRows(d.rows || []));
    } catch (e) { alert("Import failed: " + e.message); }
    setBusy(false);
  };

  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end", marginBottom: 14 }}>
        <button className="btn btn-primary" onClick={() => setAddOpen(true)}><Package size={14} /> Add Product</button>
        <button className="btn btn-ghost" onClick={() => {
          const csv = [
            ["Product Name (Grade Name)", "Colour Code", "Colour", "Grade Code", "Thickness", "Standard Price (per Sq.Ft)"],
            ["4MM PLATINIUM", "ER 501", "Brush Silver", "3BRB", "0.50 AL + 3.00 LDPE CORE + 0.50 AL", "150"],
            ["4MM ECONOMY", "ER 107", "Red", "2RED", "0.30 AL + 3.00 LDPE CORE + 0.30 AL", "120"],
          ].map((r) => r.map((x) => `"${x}"`).join(",")).join("\n");
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
          a.download = "acp-products-format.csv"; a.click();
        }}><Upload size={14} /> Download Format</button>
        <label className="btn btn-soft" style={{ cursor: "pointer" }}>
          <Upload size={14} /> {busy ? "Importing…" : "Import CSV"}
          <input type="file" accept=".csv" hidden onChange={(e) => importCsv(e.target.files[0])} />
        </label>
      </div>

      <CategoryTabs tab={tab} setTab={setTab} />

      <div className="stat-row">
        <StatCard label="Total Rows" value={count.rows} sub="Colour codes" color="#4a7bff" />
        <StatCard label="Products" value={count.products} sub="Grade names" color="#8b5cf6" />
        <StatCard label="Selected" value={sel ? rows.length : "—"} sub={sel || "Pick a product"} color="#10b981" />
      </div>

      <div style={{ background: "#fff", borderRadius: 16, padding: 18, boxShadow: "var(--shadow-3d)" }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 14, flexWrap: "wrap" }}>
          <span style={{ fontWeight: 700, fontSize: 13 }}>Product (Grade Name):</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search product…" style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid var(--line)", fontSize: 13, minWidth: 180 }} />
          <select value={sel} onChange={(e) => setSel(e.target.value)} style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid var(--line)", fontSize: 13, minWidth: 240 }}>
            <option value="">— Select a product —</option>
            {filteredNames.map((s) => <option key={s}>{s}</option>)}
          </select>
          {sel && <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{rows.length} colour codes</span>}
          {sel && <button className="btn btn-danger" style={{ marginLeft: "auto", padding: "7px 12px", fontSize: 12 }} onClick={delProduct}><Trash2 size={13} /> Delete Product</button>}
        </div>

        {!sel ? (
          <div style={{ padding: 40, textAlign: "center", color: "var(--muted)" }}>
            {count.rows === 0
              ? "No products yet. Import a CSV with Product Name, Thickness, Code, Colour, Grade columns."
              : "Select a product to view its colour codes."}
          </div>
        ) : (
          <div>
            <BulkBar bulk={bulk} noun="colour code" onDelete={delManyRows} />
            <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead><tr style={{ background: "#f4f6fc", textAlign: "left" }}><BulkHead bulk={bulk} />
                {["Colour Code", "Colour", "Grade", "Thickness", "Standard Price", ""].map((h) => <th key={h} style={{ padding: "10px 12px", fontWeight: 800, fontSize: 12, color: "#4a5578" }}>{h}</th>)}
              </tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} style={{ borderTop: "1px solid #eef1f8" }}>
                    <BulkCell bulk={bulk} k={rowKey(r)} />
                    <td style={{ padding: "9px 12px", fontWeight: 700 }}>{r.code || "—"}</td>
                    <td style={{ padding: "9px 12px" }}>{r.colour || "—"}</td>
                    <td style={{ padding: "9px 12px" }}>{r.grade || "—"}</td>
                    <td style={{ padding: "9px 12px", fontSize: 11.5, color: "var(--muted)" }}>{r.thickness || "—"}</td>
                    <td style={{ padding: "9px 12px", fontWeight: 700 }}>{r.price ? `₹ ${Number(r.price).toLocaleString("en-IN")}` : "—"}</td>
                    <td style={{ padding: "9px 12px" }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <button onClick={() => setEditRow({ ...r, productName: sel })} title="Edit"
                          style={{ background: "none", border: "none", cursor: "pointer", color: "#2f6fed", fontWeight: 700, fontSize: 12 }}>Edit</button>
                        <button onClick={() => delRow(r)} title="Delete" style={{ background: "none", border: "none", cursor: "pointer", color: "#ef4444" }}><Trash2 size={14} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}
      </div>

      {(addOpen || editRow) && (
        <AddProductModal
          onClose={() => { setAddOpen(false); setEditRow(null); }}
          onSaved={() => { setAddOpen(false); setEditRow(null); loadNames(); if (sel) api.productsByName(sel).then((d) => setRows(d.rows || [])); }}
          defaultName={sel} existingNames={names} editing={editRow} />
      )}
    </div>
  );
}

function AddProductModal({ onClose, onSaved, defaultName, existingNames = [], editing = null }) {
  const [f, setF] = useState(editing
    ? { productName: editing.productName || defaultName || "", thickness: editing.thickness || "", code: editing.code || "", colour: editing.colour || "", grade: editing.grade || "", price: editing.price || "" }
    : { productName: defaultName || "", thickness: "", code: "", colour: "", grade: "" });
  const [busy, setBusy] = useState(false);
  const inp = { width: "100%", marginBottom: 10, padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13 };
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(15,20,45,.55)", zIndex: 200, display: "grid", placeItems: "center", padding: 18 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 440, padding: 22 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>{editing ? "Edit Product" : "Add Product"}</h3>
          <button className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose}><X size={16} /></button>
        </div>
        <label style={{ fontSize: 12, fontWeight: 700 }}>Product Name (Grade Name) *</label>
        <input list="existing-products" value={f.productName} onChange={(e) => set("productName", e.target.value)} placeholder="Select existing or type new" style={inp} />
        <datalist id="existing-products">
          {existingNames.map((n) => <option key={n} value={n} />)}
        </datalist>
        <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: -6, marginBottom: 10 }}>Select an existing product from the dropdown, or type a new product name</div>
        <label style={{ fontSize: 12, fontWeight: 700 }}>Colour Code</label>
        <input value={f.code} onChange={(e) => set("code", e.target.value)} placeholder="e.g. ER 501" style={inp} />
        <label style={{ fontSize: 12, fontWeight: 700 }}>Colour</label>
        <input value={f.colour} onChange={(e) => set("colour", e.target.value)} placeholder="e.g. Brush Silver" style={inp} />
        <label style={{ fontSize: 12, fontWeight: 700 }}>Grade Code</label>
        <input value={f.grade} onChange={(e) => set("grade", e.target.value)} placeholder="e.g. 3BRB" style={inp} />
        <label style={{ fontSize: 12, fontWeight: 700 }}>Thickness</label>
        <input value={f.thickness} onChange={(e) => set("thickness", e.target.value)} placeholder="e.g. 0.50 AL + 3.00 LDPE CORE + 0.50 AL" style={inp} />
        <label style={{ fontSize: 12, fontWeight: 700 }}>Standard Price (₹ per Sq.Ft)</label>
        <input value={f.price || ""} inputMode="decimal"
          onChange={(e) => set("price", e.target.value.replace(/[^\d.]/g, ""))}
          placeholder="e.g. 150" style={inp} />
        <button className="btn btn-primary" style={{ width: "100%", marginTop: 6 }} disabled={busy || !f.productName} onClick={async () => {
          setBusy(true);
          try {
            await api.productAdd(f);
            if (editing && (editing.code !== f.code || editing.colour !== f.colour)) {
              try { await api.productRowDelete(editing.productName || f.productName, editing.code, editing.colour); } catch {}
            }
            onSaved();
          } catch (e) { alert(e.message); setBusy(false); }
        }}>{busy ? "Saving…" : (editing ? "Save Changes" : "Save Product")}</button>
      </div>
    </div>
  );
}

/* ---------------- Louvers / Fins / Shapes (records-backed) ---------------- */
function RecordMasterTab({ cat, tab, setTab }) {
  const [all, setAll] = useState(null);       // all records [{_id, ...data}]
  const [sel, setSel] = useState("");          // selected product/shape code
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(null);      // row being edited, or null
  const [addOpen, setAddOpen] = useState(false);

  const nf = cat.nameField.k;                  // the product/grade field
  const cols = cat.detail;                     // columns shown under a product
  const load = () => {
    setAll(null);
    api.listAll(cat.module).then((d) => setAll((d.records || []).map((r) => ({ _id: r.id, ...r.data }))))
      .catch(() => setAll([]));
  };
  useEffect(load, [cat.module]);

  const names = [...new Set((all || []).map((r) => r[nf]).filter(Boolean))].sort();
  const filteredNames = q ? names.filter((n) => n.toLowerCase().includes(q.toLowerCase())) : names;
  const rows = sel ? (all || []).filter((r) => r[nf] === sel) : [];

  const rowKey = (r) => r._id;
  const bulk = useBulk(rows, rowKey);
  const removeLocal = (ids) => setAll((rs) => (rs || []).filter((x) => !ids.includes(x._id)));
  const delMany = async (keys) => {
    for (const k of keys) { try { await api.remove(cat.module, k); } catch {} }
    removeLocal(keys);
  };
  const delRow = async (r) => {
    if (!confirm(`Delete this ${cat.label} row? This cannot be undone.`)) return;
    try { await api.remove(cat.module, r._id); removeLocal([r._id]); }
    catch (e) { alert(e.message); }
  };
  const delProduct = async () => {
    if (!sel) return;
    if (!confirm(`Delete ALL rows of "${sel}"? This cannot be undone.`)) return;
    const ids = rows.map((r) => r._id);
    for (const id of ids) { try { await api.remove(cat.module, id); } catch {} }
    removeLocal(ids); setSel("");
  };

  const downloadFormat = () => {
    const ff = allFields(cat);
    const sample = ff.map((c) => (c.select ? c.select[0] : (c.k === "price" ? "150" : "")));
    const csv = [ff.map((c) => c.label), sample].map((r) => r.map((x) => `"${x}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `${cat.key}-format.csv`; a.click();
  };

  const importCsv = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      const header = csvFields(lines[0]).map((h) => h.toLowerCase());
      /* match each field's column by its label, then by its stored key */
      const idxOf = (c) => {
        let i = header.indexOf(c.label.toLowerCase());
        if (i >= 0) return i;
        i = header.indexOf(c.k.toLowerCase());
        if (i >= 0) return i;
        return header.findIndex((h) => h.includes(c.k.toLowerCase()));
      };
      const ff = allFields(cat);
      const map = ff.map(idxOf);
      let saved = 0;
      for (let i = 1; i < lines.length; i++) {
        const vals = csvFields(lines[i]);
        const data = {};
        let any = false;
        ff.forEach((c, j) => {
          let v = map[j] >= 0 ? (vals[map[j]] || "") : "";
          if (c.num) v = v.replace(/[^\d.]/g, "");
          if (v) any = true;
          data[c.k] = v;
        });
        if (!data[nf]) continue;      // a row with no product code is skipped
        void any;
        try { await api.create(cat.module, data); saved++; } catch {}
      }
      alert(`Imported ${saved} ${cat.label} rows.`);
      load();
    } catch (e) { alert("Import failed: " + e.message); }
    setBusy(false);
  };

  const nameLabel = cat.nameField.label;       // e.g. "Product Code" / "Shape Code"
  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end", marginBottom: 14 }}>
        <button className="btn btn-primary" onClick={() => setAddOpen(true)}><Package size={14} /> Add {cat.label.replace(/s$/, "")}</button>
        <button className="btn btn-ghost" onClick={downloadFormat}><Upload size={14} /> Download Format</button>
        <label className="btn btn-soft" style={{ cursor: "pointer" }}>
          <Upload size={14} /> {busy ? "Importing…" : "Import CSV"}
          <input type="file" accept=".csv" hidden onChange={(e) => importCsv(e.target.files[0])} />
        </label>
      </div>

      <CategoryTabs tab={tab} setTab={setTab} />

      <div className="stat-row">
        <StatCard label="Total Rows" value={all ? all.length : "…"} sub="Colour codes" color="#4a7bff" />
        <StatCard label={nameLabel + "s"} value={all ? names.length : "…"} sub={cat.label} color="#8b5cf6" />
        <StatCard label="Selected" value={sel ? rows.length : "—"} sub={sel || `Pick a ${nameLabel.toLowerCase()}`} color="#10b981" />
      </div>

      <div style={{ background: "#fff", borderRadius: 16, padding: 18, boxShadow: "var(--shadow-3d)" }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 14, flexWrap: "wrap" }}>
          <span style={{ fontWeight: 700, fontSize: 13 }}>{nameLabel}:</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${nameLabel.toLowerCase()}…`} style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid var(--line)", fontSize: 13, minWidth: 180 }} />
          <select value={sel} onChange={(e) => setSel(e.target.value)} style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid var(--line)", fontSize: 13, minWidth: 240 }}>
            <option value="">— Select a {nameLabel.toLowerCase()} —</option>
            {filteredNames.map((s) => <option key={s}>{s}</option>)}
          </select>
          {sel && <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{rows.length} rows</span>}
          {sel && <button className="btn btn-danger" style={{ marginLeft: "auto", padding: "7px 12px", fontSize: 12 }} onClick={delProduct}><Trash2 size={13} /> Delete {nameLabel}</button>}
        </div>

        {all === null ? (
          <div style={{ padding: 40, textAlign: "center", color: "var(--muted)" }}>Loading…</div>
        ) : !sel ? (
          <div style={{ padding: 40, textAlign: "center", color: "var(--muted)" }}>
            {names.length === 0
              ? `No ${cat.label} yet. Add one or import a CSV (${allFields(cat).map((c) => c.label).join(", ")}).`
              : `Select a ${nameLabel.toLowerCase()} to view its rows.`}
          </div>
        ) : (
          <div>
            <BulkBar bulk={bulk} noun="row" onDelete={delMany} />
            <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead><tr style={{ background: "#f4f6fc", textAlign: "left" }}><BulkHead bulk={bulk} />
                {cols.map((c) => <th key={c.k} style={{ padding: "10px 12px", fontWeight: 800, fontSize: 12, color: "#4a5578" }}>{c.label}</th>)}
                <th style={{ padding: "10px 12px" }}></th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r._id} style={{ borderTop: "1px solid #eef1f8" }}>
                    <BulkCell bulk={bulk} k={rowKey(r)} />
                    {cols.map((c, j) => (
                      <td key={c.k} style={{ padding: "9px 12px", fontWeight: j === 0 ? 700 : 400 }}>
                        {c.num ? (r[c.k] ? `₹ ${Number(r[c.k]).toLocaleString("en-IN")}` : "—") : (r[c.k] || "—")}
                      </td>
                    ))}
                    <td style={{ padding: "9px 12px" }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <button onClick={() => setEdit(r)} title="Edit" style={{ background: "none", border: "none", cursor: "pointer", color: "#2f6fed", fontWeight: 700, fontSize: 12 }}>Edit</button>
                        <button onClick={() => delRow(r)} title="Delete" style={{ background: "none", border: "none", cursor: "pointer", color: "#ef4444" }}><Trash2 size={14} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}
      </div>

      {(addOpen || edit) && (
        <RecordMasterModal cat={cat} editing={edit} defaultName={sel} existingNames={names}
          onClose={() => { setAddOpen(false); setEdit(null); }}
          onSaved={(saved) => {
            setAddOpen(false); setEdit(null);
            if (saved?._id) setAll((rs) => { const ex = (rs || []).some((x) => x._id === saved._id); return ex ? rs.map((x) => (x._id === saved._id ? saved : x)) : [...(rs || []), saved]; });
            else load();
            if (saved && saved[nf]) setSel(saved[nf]);
          }} />
      )}
    </div>
  );
}

function RecordMasterModal({ cat, editing, defaultName, existingNames = [], onClose, onSaved }) {
  const fields = allFields(cat);
  const first = cat.nameField;                 // the product/shape code
  const blank = Object.fromEntries(fields.map((c) => [c.k, ""]));
  const [f, setF] = useState(editing ? { ...blank, ...editing } : { ...blank, [first.k]: defaultName || "" });
  const [busy, setBusy] = useState(false);
  const inp = { width: "100%", marginBottom: 10, padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", fontSize: 13 };
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const dlId = `names-${cat.key}`;
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(15,20,45,.55)", zIndex: 200, display: "grid", placeItems: "center", padding: 18 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 440, padding: 22, maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>{editing ? "Edit" : "Add"} {cat.label.replace(/s$/, "")}</h3>
          <button className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose}><X size={16} /></button>
        </div>
        {fields.map((c) => (
          <div key={c.k}>
            <label style={{ fontSize: 12, fontWeight: 700 }}>{c.label}{c === first ? " *" : ""}</label>
            {c.select ? (
              <select value={f[c.k] || ""} onChange={(e) => set(c.k, e.target.value)} style={inp}>
                <option value="">— Select —</option>
                {c.select.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input value={f[c.k] || ""} inputMode={c.num ? "decimal" : undefined}
                list={c === first ? dlId : undefined}
                onChange={(e) => set(c.k, c.num ? e.target.value.replace(/[^\d.]/g, "") : e.target.value)}
                placeholder={c.ph || ""} style={inp} />
            )}
            {c === first && <datalist id={dlId}>{existingNames.map((n) => <option key={n} value={n} />)}</datalist>}
          </div>
        ))}
        <button className="btn btn-primary" style={{ width: "100%", marginTop: 6 }} disabled={busy || !f[first.k]} onClick={async () => {
          setBusy(true);
          try {
            if (editing && editing._id) { await api.update(cat.module, editing._id, f); onSaved({ _id: editing._id, ...f }); }
            else { const r = await api.create(cat.module, f); onSaved(r?.id ? { _id: r.id, ...f } : null); }
          } catch (e) { alert(e.message); setBusy(false); }
        }}>{busy ? "Saving…" : (editing ? "Save Changes" : `Save ${cat.label.replace(/s$/, "")}`)}</button>
      </div>
    </div>
  );
}
