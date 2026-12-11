/**
 * Single source of truth for Procurement documents (PR, RFQ, Abstract, PO, IAR).
 * Ensures Database View, Edit Form, and Document Preview render identical data.
 */
export function normalizeProcurementDoc(raw = {}) {
  const items = Array.isArray(raw.items) ? raw.items : [];

  return {
    id: raw.id ?? "",
    docType: raw.docType ?? "PO",
    poNumber: raw.poNumber ?? raw.documentNo ?? "",
    date: raw.date ?? "",
    supplier: raw.supplier ?? raw.dealer ?? "",
    address: raw.address ?? "",
    tin: raw.tin ?? "",
    modeOfProcurement: raw.modeOfProcurement ?? "",
    placeOfDelivery: raw.placeOfDelivery ?? "",
    dateOfDelivery: raw.dateOfDelivery ?? "",
    deliveryTerm: raw.deliveryTerm ?? "",
    paymentTerm: raw.paymentTerm ?? "",
    title: raw.title ?? "",
    items: items.map((item, idx) => {
      const quantity = Number(item.quantity ?? item.qty ?? 0);
      const unitCost = Number(item.unitCost ?? item.estimatedUnitCost ?? 0);
      const rawAmount = Number(item.amount ?? item.estimatedAmount ?? 0);

      return {
        lineNo: item.lineNo ?? idx + 1,
        unit: item.unit ?? "",
        particulars: item.particulars ?? item.description ?? "",
        quantity,
        unitCost,
        amount: rawAmount || quantity * unitCost,
      };
    }),
    signatories: {
      chairperson: raw.signatories?.chairperson ?? "HON. RANCE EMIL D. ACHACOSO",
      bacChairman: raw.signatories?.bacChairman ?? "HON. MARY JULLIAN DEL PUERTO",
      appropriationsOfficer: raw.signatories?.appropriationsOfficer ?? "ABIJAH MIGUEL C. PACANA",
      conforme: raw.signatories?.conforme ?? "",
      ...raw.signatories,
    },
  };
}
