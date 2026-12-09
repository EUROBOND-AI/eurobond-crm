/* Price List — a read-only lookup over the Products Master. Pick a category,
   then a product and colour (and size for Shapes), and the price set in admin
   shows here. Only the price is surfaced; nothing is editable. */
import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api.js";
import ScreenHead from "../components/ScreenHead.jsx";

const CATS = ["Louvers", "Fins", "Shapes", "ACP"];
const MODULE = { Louvers: "louvers", Fins: "fins", Shapes: "shapes" };
const NAMEFIELD = { Louvers: "productCode", Fins: "productCode", Shapes: "shapeCode" };
const MEASURE = { Louvers: "width", Fins: "size", Shapes: "size" };
const MEASURE_LABEL = { Louvers: "Louvers Width", Fins: "Fins Size", Shapes: "Shapes Size" };

export default function PriceList() {
  const [cat, setCat] = useState("Louvers");
  const [grade, setGrade] = useState("");
  const [colour, setColour] = useState("");   // colourCode
  const [measure, setMeasure] = useState("");

  const [acpNames, setAcpNames] = useState([]);
  const [acpRows, setAcpRows] = useState([]);          // colour rows for selected ACP product
  const [recData, setRecData] = useState({});           // category -> { names, rows }

  /* ACP products come from the dedicated endpoints; the other three are records */
  useEffect(() => { api.productNames().then((d) => setAcpNames(d.names || [])).catch(() => {}); }, []);
  useEffect(() => {
    if (cat !== "ACP" || !grade) { setAcpRows([]); return; }
    api.productsByName(grade).then((d) => setAcpRows(d.rows || [])).catch(() => setAcpRows([]));
  }, [cat, grade]);
  useEffect(() => {
    const mod = MODULE[cat]; if (!mod || recData[cat]) return;
    api.listAll(mod).then((d) => setRecData((m) => ({ ...m, [cat]: (d.records || []).map((r) => r.data || {}) }))).catch(() => {});
  }, [cat, recData]);

  const reset = () => { setGrade(""); setColour(""); setMeasure(""); };

  const names = useMemo(() => {
    if (cat === "ACP") return acpNames;
    const nf = NAMEFIELD[cat];
    return [...new Set((recData[cat] || []).map((x) => x[nf]).filter(Boolean))].sort();
  }, [cat, acpNames, recData]);

  /* rows for the selected product */
  const prodRows = useMemo(() => {
    if (cat === "ACP") return acpRows;
    const nf = NAMEFIELD[cat];
    return (recData[cat] || []).filter((x) => x[nf] === grade);
  }, [cat, acpRows, recData, grade]);

  const colours = useMemo(() => [...new Set(prodRows.map((r) => r.colourCode || r.code).filter(Boolean))], [prodRows]);
  const measures = useMemo(() => {
    if (cat === "ACP") return [];
    const mf = MEASURE[cat];
    return [...new Set(prodRows.filter((r) => !colour || (r.colourCode || r.code) === colour).map((r) => r[mf]).filter(Boolean))];
  }, [cat, prodRows, colour]);

  /* the matching row's price */
  const match = useMemo(() => {
    let rs = prodRows;
    if (colour) rs = rs.filter((r) => (r.colourCode || r.code) === colour);
    if (cat !== "ACP" && measure) rs = rs.filter((r) => r[MEASURE[cat]] === measure);
    return rs[0] || null;
  }, [prodRows, colour, measure, cat]);

  const price = match ? (match.price || match.standardPrice || match.rate) : "";
  const isFins = cat === "Fins";

  const sel = { width: "100%", marginBottom: 12, padding: "11px 12px", borderRadius: 10, border: "1px solid #d7dcef", fontSize: 14, background: "#fff" };

  return (
    <div className="f-screen">
      <ScreenHead title="Price List" />
      <div style={{ padding: 14 }}>
        <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
          {CATS.map((c) => {
            const on = cat === c;
            return (
              <button key={c} onClick={() => { setCat(c); reset(); }}
                style={{ flex: "1 1 0", minWidth: 72, padding: "9px 6px", borderRadius: 10, border: "none", fontWeight: 800, fontSize: 12.5,
                  background: on ? "var(--navy)" : "#eef1ff", color: on ? "#fff" : "var(--navy)" }}>{c}</button>
            );
          })}
        </div>

        <label style={{ fontSize: 12.5, fontWeight: 700 }}>{cat === "ACP" ? "Grade (Product)" : cat === "Shapes" ? "Shape Code" : "Product Code"}</label>
        <select value={grade} onChange={(e) => { setGrade(e.target.value); setColour(""); setMeasure(""); }} style={sel}>
          <option value="">— Select —</option>
          {names.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>

        {grade && (
          <>
            <label style={{ fontSize: 12.5, fontWeight: 700 }}>Colour Code{cat !== "ACP" ? " / Series name" : ""}</label>
            <select value={colour} onChange={(e) => { setColour(e.target.value); setMeasure(""); }} style={sel}>
              <option value="">— Select —</option>
              {colours.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </>
        )}

        {grade && cat !== "ACP" && measures.length > 0 && (
          <>
            <label style={{ fontSize: 12.5, fontWeight: 700 }}>{MEASURE_LABEL[cat]}</label>
            <select value={measure} onChange={(e) => setMeasure(e.target.value)} style={sel}>
              <option value="">— Select —</option>
              {measures.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </>
        )}

        {match && price ? (
          <div style={{ marginTop: 10, background: "linear-gradient(135deg,#0a3685,#2f7ce2)", color: "#fff", borderRadius: 16, padding: 20, textAlign: "center" }}>
            <div style={{ fontSize: 12.5, opacity: 0.85, marginBottom: 4 }}>{grade}{colour ? ` · ${colour}` : ""}{measure ? ` · ${measure}` : ""}</div>
            <div style={{ fontSize: 30, fontWeight: 900 }}>₹ {Number(price).toLocaleString("en-IN")}</div>
            <div style={{ fontSize: 11.5, opacity: 0.85, marginTop: 2 }}>{isFins ? "per Running Feet" : "per Sq.Ft"}</div>
          </div>
        ) : grade ? (
          <div style={{ marginTop: 10, color: "var(--muted)", fontSize: 13, textAlign: "center", padding: 16 }}>Select the options above to see the price.</div>
        ) : null}
      </div>
    </div>
  );
}
