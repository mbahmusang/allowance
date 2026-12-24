// Paid API server, x402 style: unpaid request gets 402 + invoice,
// paid request carries the payment tx hash and is verified on Horizon.

import { createServer } from "node:http";
import { horizonGet, merchantAddress } from "./core.js";

export function createPaidApi({ settlementPublicKey, merchants, priceXlm = "0.5" }) {
  const merchantById = new Map(merchants.map((m) => [m.id, m]));
  const paidInvoices = new Set();

  return createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const send = (code, body) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname !== "/api/insight") return send(404, { error: "not found" });

    const merchantId = url.searchParams.get("merchant");
    const merchant = merchantById.get(merchantId);
    if (!merchant) return send(400, { error: "unknown merchant" });

    const invoiceId = `inv-${merchantId}-${url.searchParams.get("nonce") || "1"}`;
    const destination = merchantAddress(settlementPublicKey, merchant.muxedId);
    const proof = req.headers["x-payment-tx"];

    if (!proof) {
      return send(402, {
        error: "payment required",
        invoice: { id: invoiceId, amountXlm: priceXlm, destination, memo: invoiceId },
      });
    }
    if (paidInvoices.has(invoiceId)) return send(409, { error: "invoice already redeemed" });

    try {
      const tx = await horizonGet(`/transactions/${proof}`);
      const ops = await horizonGet(`/transactions/${proof}/operations`);
      const payment = ops._embedded.records.find(
        (op) =>
          op.type === "payment" &&
          op.to_muxed === destination &&
          Number(op.amount) >= Number(priceXlm)
      );
      if (!tx.successful || !payment || tx.memo !== invoiceId)
        return send(402, { error: "payment proof does not match invoice" });
      paidInvoices.add(invoiceId);
      return send(200, {
        insight: `Paid insight for ${merchant.name}: budget tranches beat blank checks.`,
        paidWith: proof,
      });
    } catch {
      return send(402, { error: "payment proof not found on Horizon" });
    }
  });
}
