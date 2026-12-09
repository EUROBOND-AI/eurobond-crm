/* Price List — a read-only lookup over the Products Master. Pick a category,
   then step through its fields (Louvers/Fins: Code -> Brand -> Series Name ->
   Colour Code -> Base Grade; Shapes also Shape Size), and the price set in admin
   shows here. Only the price is surfaced; nothing is editable. ACP is not shown
   here. */
import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api.js";
import ScreenHead from "../components/ScreenHead.jsx";
import { PRODUCT_CATS, catCascade } from "../lib/productCats.js";

const CATS = [
  { key: "louvers", label: "Louvers" },
  { key: "fins", label: "Fins" },
  { key: "shapes", label: "Shapes" },
];

export default function PriceList() {
  const [catKey, setCatKey] = useState("louvers");
  const [picks, setPicks] = useState({});                 // field key -> value
  const [recData, setRecData] = useState({});             // catKey -> rows[]

  const cfg = PRODUCT_CATS[catKey];
  const cascade = catCascade(cfg);

  useEffect(() => {
    if (recData[catKey]) return;
    api.listAll(cfg.module).then((d) => setRecData((m) => ({ ...m, [catKey]: (d.records || []).map((r) => r.data || {}) }))).catch(() => {});
  }, [catKey, recData, cfg.module]);

  const rows = recData[catKey] || [];

  /* options for one field, narrowed by the picks before it */
  const optionsFor = (fieldKey) => {
    const idx = cascade.findIndex((f) => f.k === fieldKey);
    const before = cascade.slice(0, idx);
    const matched = rows.filter((r) => before.every((pf) => !picks[pf.k] || String(r[pf.k] ?? "") === String(picks[pf.k])));
    return [...new Set(matched.map((r) => r[fieldKey]).filter((v) => v !== undefined && v !== null && String(v) !== ""))];
  };

  /* the single row matching every pick — its price is the answer */
  const match = useMemo(() => rows.find((r) => cascade.every((pf) => String(r[pf.k] ?? "") === String(picks[pf.k] ?? ""))) || null, [rows, cascade, picks]);
  const price = match ? (match.price ?? match.standardPrice ?? match.rate) : "";
  const isFins = catKey === "fins";

  const setField = (fieldKey, v) => {
    setPicks((p) => {
      const np = { ...p, [fieldKey]: v };
      const idx = cascade.findIndex((f) => f.k === fieldKey);
      cascade.slice(idx + 1).forEach((lf) => delete np[lf.k]);   // clear later picks
      return np;
    });
  };

  const sel = { width: "100%", marginBottom: 12, padding: "11px 12px", borderRadius: 10, border: "1px solid #d7dcef", fontSize: 14, background: "#fff" };

  return (
    <div className="f-screen">
      <ScreenHead title="Price List" />
      <div style={{ padding: 14 }}>
        <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
          {CATS.map((c) => {
            const on = catKey === c.key;
            return (
              <button key={c.key} onClick={() => { setCatKey(c.key); setPicks({}); }}
                style={{ flex: "1 1 0", minWidth: 80, padding: "9px 6px", borderRadius: 10, border: "none", fontWeight: 800, fontSize: 12.5,
                  background: on ? "var(--navy)" : "#eef1ff", color: on ? "#fff" : "var(--navy)" }}>{c.label}</button>
            );
          })}
        </div>

        {/* step through every field in order; each enables the next. A field
            with nothing to pick is skipped (e.g. Colour Code exists only for the
            Euramax series), so the next field opens straight away. */}
        {(() => {
          let prevSatisfied = true;
          return cascade.map((field, fi) => {
            const opts = optionsFor(field.k);
            const show = prevSatisfied && opts.length > 0;
            const satisfied = !!picks[field.k] || opts.length === 0;
            const node = show ? (
              <div key={field.k}>
                <label style={{ fontSize: 12.5, fontWeight: 700 }}>{field.label}</label>
                <select value={picks[field.k] || ""} onChange={(e) => setField(field.k, e.target.value)} style={sel}>
                  <option value="">— Select —</option>
                  {opts.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
            ) : null;
            prevSatisfied = prevSatisfied && satisfied;
            return node;
          });
        })()}

        {match && price !== "" && price != null ? (
          <div style={{ marginTop: 10, background: "linear-gradient(135deg,#0a3685,#2f7ce2)", color: "#fff", borderRadius: 16, padding: 20, textAlign: "center" }}>
            <div style={{ fontSize: 12.5, opacity: 0.85, marginBottom: 4 }}>{cascade.map((f) => picks[f.k]).filter(Boolean).join(" · ")}</div>
            <div style={{ fontSize: 30, fontWeight: 900 }}>₹ {Number(price).toLocaleString("en-IN")}</div>
            <div style={{ fontSize: 11.5, opacity: 0.85, marginTop: 2 }}>{isFins ? "per Running Feet" : "per Sq.Ft"}</div>
          </div>
        ) : (
          <div style={{ marginTop: 10, color: "var(--muted)", fontSize: 13, textAlign: "center", padding: 16 }}>Select the options above to see the price.</div>
        )}
      </div>
    </div>
  );
}
