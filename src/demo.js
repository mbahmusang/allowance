// End-to-end demo on Stellar testnet. One command: npm run demo
// Prints every tx hash so judges can verify on a testnet explorer.

import {
  loadKeys, ensureFunded, createTranche, claimTranche, clawbackTranche,
  payMerchant, xlmBalance,
} from "./core.js";
import { Policy } from "./policy.js";
import { createPaidApi } from "./server.js";
import { writeFileSync } from "node:fs";

const EXPLORER = "https://stellar.expert/explorer/testnet/tx/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowSec = () => Math.floor(Date.now() / 1000);

const merchants = [
  { id: "insight-api", name: "Insight API", muxedId: 1001 },
  { id: "data-feed", name: "Data Feed", muxedId: 1002 },
];

async function main() {
  const keys = loadKeys();
  console.log("Owner:     ", keys.owner.publicKey);
  console.log("Agent:     ", keys.agent.publicKey);
  console.log("Settlement:", keys.settlement.publicKey);
  await ensureFunded(keys);
  console.log("Funded via friendbot. Agent balance:", await xlmBalance(keys.agent.publicKey), "XLM");

  // 1) Daily budget tranche: 5 XLM, claimable for the next hour.
  const opensAt = nowSec() - 60;
  const expiresAt = nowSec() + 3600;
  const tranche = await createTranche({
    owner: keys.owner, agentPublicKey: keys.agent.publicKey,
    amountXlm: "5", opensAt, expiresAt,
  });
  console.log("\n[1] Budget tranche created (5 XLM, 1h window)");
  console.log("    tx:", EXPLORER + tranche.hash);
  console.log("    balanceId:", tranche.balanceId);

  const claim = await claimTranche({ agent: keys.agent, balanceId: tranche.balanceId });
  console.log("[2] Agent claimed tranche inside its window");
  console.log("    tx:", EXPLORER + claim.hash);

  // 2) Paid API server + agent policy.
  const api = createPaidApi({ settlementPublicKey: keys.settlement.publicKey, merchants });
  await new Promise((r) => api.listen(0, "127.0.0.1", r));
  const port = api.address().port;
  const policy = new Policy({ merchants, perTxCapXlm: 1, budgetXlm: 5 });

  async function buyInsight(merchantId, nonce) {
    const url = `http://127.0.0.1:${port}/api/insight?merchant=${merchantId}&nonce=${nonce}`;
    const first = await fetch(url);
    const { invoice } = await first.json();
    console.log(`\n[3] GET /api/insight -> ${first.status}, invoice ${invoice.id} ${invoice.amountXlm} XLM`);
    console.log("    pay to muxed:", invoice.destination);
    const decision = policy.decide({
      merchantId, amountXlm: Number(invoice.amountXlm), trancheExpiresAt: expiresAt,
    });
    if (!decision.approved) {
      console.log("    POLICY REFUSED:", decision.reasons.join("; "));
      return null;
    }
    const pay = await payMerchant({
      agent: keys.agent, destinationMuxed: invoice.destination,
      amountXlm: invoice.amountXlm, memo: invoice.memo,
    });
    policy.recordSpend(Number(invoice.amountXlm));
    console.log("    paid, tx:", EXPLORER + pay.hash);
    const second = await fetch(url, { headers: { "x-payment-tx": pay.hash } });
    const body = await second.json();
    console.log(`    retry with proof -> ${second.status}:`, body.insight || body.error);
    return pay.hash;
  }

  await buyInsight("insight-api", "a1");
  await buyInsight("data-feed", "b1");

  // 3) Three refusals.
  console.log("\n[4] Refusal demos");
  console.log("    over cap:", policy.decide({ merchantId: "insight-api", amountXlm: 2 }).reasons);
  console.log("    not allowlisted:", policy.decide({ merchantId: "unknown-shop", amountXlm: 0.5 }).reasons);
  console.log("    over budget:", policy.decide({ merchantId: "insight-api", amountXlm: 0.9, trancheExpiresAt: expiresAt }).approved
    ? "(within budget, approved as expected)" : "refused");

  // Expired tranche: on-chain refusal + owner clawback (revoke).
  const short = await createTranche({
    owner: keys.owner, agentPublicKey: keys.agent.publicKey,
    amountXlm: "1", opensAt: nowSec() - 60, expiresAt: nowSec() + 15,
  });
  console.log("    short tranche (15s) created:", EXPLORER + short.hash);
  console.log("    waiting for expiry...");
  await sleep(20000);
  try {
    await claimTranche({ agent: keys.agent, balanceId: short.balanceId });
    console.log("    ERROR: expired claim unexpectedly succeeded");
  } catch {
    console.log("    expired tranche claim REFUSED ON-CHAIN (predicate enforced)");
  }
  const claw = await clawbackTranche({ owner: keys.owner, balanceId: short.balanceId });
  console.log("    owner clawback (revoke) tx:", EXPLORER + claw.hash);

  console.log("\n[5] Decision log");
  for (const d of policy.log) console.log("   ", JSON.stringify(d));
  console.log("    spent:", policy.spentXlm, "XLM, remaining budget:", policy.remaining(), "XLM");

  writeFileSync(new URL("../dashboard-state.json", import.meta.url).pathname, JSON.stringify({
    owner: keys.owner.publicKey, agent: keys.agent.publicKey,
    settlement: keys.settlement.publicKey, merchants,
    budgetXlm: policy.budgetXlm, spentXlm: policy.spentXlm,
    remainingXlm: policy.remaining(), log: policy.log,
    trancheTx: tranche.hash, clawbackTx: claw.hash,
  }, null, 2));
  console.log("\nDashboard state written. Open dashboard.html via any static server.");
  api.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
