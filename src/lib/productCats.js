/* Shared product-master shape for the three records-backed categories
   (Louvers, Fins, Shapes). One definition, used by the admin master page, the
   app quotation cascade, the app Price List and the quotation PDF, so the
   columns stay in step everywhere.

   Each field: `k` the stored key, `label` the column/CSV heading, `select` a
   fixed dropdown list, `num` keeps digits only. The order is the order the
   quotation asks for them, one after another:
     Louvers / Fins : Code -> Brand -> Series Name -> Colour Code -> Base Grade
     Shapes         : Shape Code -> Shape Size -> Brand -> Series Name ->
                      Colour Code -> Base Grade
   and the matched row's Price is the rate. */

const common = [
  { k: "brand", label: "Brand", ph: "e.g. Eurobond" },
  { k: "seriesName", label: "Series Name", ph: "e.g. Metallic" },
  { k: "colourCode", label: "Colour Code", ph: "e.g. ER 501" },
  { k: "baseGrade", label: "Base Grade", ph: "e.g. 3BRB" },
  { k: "price", label: "Price", num: true, ph: "e.g. 450" },
];

export const PRODUCT_CATS = {
  louvers: {
    key: "louvers", module: "louvers", label: "Louvers",
    nameField: { k: "louversCode", label: "Louvers Code", ph: "e.g. LV-01" },
    detail: common,
  },
  fins: {
    key: "fins", module: "fins", label: "Fins",
    nameField: { k: "finsCode", label: "Fins Code", ph: "e.g. FN-01" },
    detail: common,
  },
  shapes: {
    key: "shapes", module: "shapes", label: "Shapes",
    nameField: { k: "shapeCode", label: "Shape Code", ph: "e.g. SH-01" },
    detail: [
      { k: "shapeSize", label: "Shape Size", select: ["500 x 500", "1000 x 1000", "250 x 1000"] },
      ...common,
    ],
  },
};

/* every field of a category, name first (Add/Edit form, CSV, admin table) */
export const catFields = (c) => [c.nameField, ...c.detail];

/* the fields the quotation / price list step through, in order — everything
   except Price (which is the answer, not a pick) */
export const catCascade = (c) => catFields(c).filter((f) => f.k !== "price");

/* the category label shown on a quotation line and in the PDF box */
export const CAT_LABEL = { louvers: "Louvers", fins: "Fins", shapes: "Shapes", acp: "ACP" };
