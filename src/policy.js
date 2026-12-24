// Agent spending policy: the soft boundary, checked before any payment.
// The hard boundary (tranche amount + time window + clawback) is on-chain.

export class Policy {
  constructor({ merchants, perTxCapXlm, budgetXlm }) {
    this.merchants = new Map(merchants.map((m) => [m.id, m]));
    this.perTxCapXlm = perTxCapXlm;
    this.budgetXlm = budgetXlm;
    this.spentXlm = 0;
    this.log = [];
  }

  remaining() {
    return Math.round((this.budgetXlm - this.spentXlm) * 1e7) / 1e7;
  }

  /** Decide whether the agent may pay. Pure function of state + invoice. */
  decide({ merchantId, amountXlm, now = Date.now(), trancheExpiresAt = null }) {
    const reasons = [];
    if (!this.merchants.has(merchantId)) reasons.push("merchant not on allowlist");
    if (!(amountXlm > 0)) reasons.push("amount must be positive");
    if (amountXlm > this.perTxCapXlm) reasons.push("amount exceeds per-transaction cap");
    if (amountXlm > this.remaining()) reasons.push("amount exceeds remaining budget");
    if (trancheExpiresAt !== null && now >= trancheExpiresAt * 1000)
      reasons.push("tranche expired");
    const decision = {
      at: new Date(now).toISOString(),
      merchantId,
      amountXlm,
      approved: reasons.length === 0,
      reasons,
    };
    this.log.push(decision);
    return decision;
  }

  recordSpend(amountXlm) {
    this.spentXlm = Math.round((this.spentXlm + amountXlm) * 1e7) / 1e7;
  }
}
