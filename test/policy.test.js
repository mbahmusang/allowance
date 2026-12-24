import { test } from "node:test";
import assert from "node:assert/strict";
import { Policy } from "../src/policy.js";
import { merchantAddress } from "../src/core.js";

const merchants = [{ id: "insight-api", muxedId: 1001 }, { id: "data-feed", muxedId: 1002 }];
const make = () => new Policy({ merchants, perTxCapXlm: 1, budgetXlm: 5 });

test("approves allowlisted merchant within cap and budget", () => {
  assert.equal(make().decide({ merchantId: "insight-api", amountXlm: 0.5 }).approved, true);
});
test("refuses merchant not on allowlist", () => {
  const d = make().decide({ merchantId: "unknown-shop", amountXlm: 0.5 });
  assert.equal(d.approved, false);
  assert.match(d.reasons.join(), /allowlist/);
});
test("refuses amount over per-transaction cap", () => {
  assert.equal(make().decide({ merchantId: "insight-api", amountXlm: 2 }).approved, false);
});
test("refuses spend beyond remaining budget", () => {
  const p = make(); p.recordSpend(4.8);
  assert.equal(p.decide({ merchantId: "insight-api", amountXlm: 0.5 }).approved, false);
  assert.equal(p.remaining(), 0.2);
});
test("refuses after tranche expiry", () => {
  const d = make().decide({ merchantId: "insight-api", amountXlm: 0.5, now: 2000_000, trancheExpiresAt: 1000 });
  assert.equal(d.approved, false);
  assert.match(d.reasons.join(), /expired/);
});
test("refuses non-positive amount", () => {
  assert.equal(make().decide({ merchantId: "insight-api", amountXlm: 0 }).approved, false);
});
test("decision log records approvals and refusals", () => {
  const p = make();
  p.decide({ merchantId: "insight-api", amountXlm: 0.5 });
  p.decide({ merchantId: "nope", amountXlm: 0.5 });
  assert.equal(p.log.length, 2);
  assert.equal(p.log[1].approved, false);
});
test("muxed merchant addresses are distinct M addresses", () => {
  const settle = "GBEGQUTMGP3CIJALJSMWS256FB4VLC64MLIKCXQURQVJPC2LDYOAM4FK";
  const a = merchantAddress(settle, 1001);
  const b = merchantAddress(settle, 1002);
  assert.ok(a.startsWith("M") && b.startsWith("M") && a !== b);
});
