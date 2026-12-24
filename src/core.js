// Allowance core: on-chain budgeted agent wallet on Stellar testnet.
//
// The hard money boundary lives on-chain:
//   - The owner funds claimable-balance "tranches" (daily budget pockets).
//   - A tranche can be claimed by the agent only inside its time window
//     (claim predicate), and the owner can claw it back after expiry.
//   - Each merchant gets its own muxed address (M...) on one settlement
//     account, so agent payments are attributable per merchant.
// The soft policy (merchant allowlist, per-transaction cap) lives in the
// agent client and is verified by the paid API server. The README states
// this split honestly.

import * as StellarSdk from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";

export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const NETWORK_PASSPHRASE = StellarSdk.Networks.TESTNET;
// Fetch-based Horizon transport (the SDK client hangs behind some proxies).
export async function horizonGet(path) {
  const res = await fetch(HORIZON_URL + path, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Horizon GET ${path}: ${res.status}`);
  return res.json();
}
export async function loadAccount(publicKey) {
  const data = await horizonGet(`/accounts/${publicKey}`);
  return new StellarSdk.Account(publicKey, data.sequence);
}
async function submitTx(tx) {
  // Node fetch POST dies behind some proxies (socket closed); curl works.
  const { execFile } = await import("node:child_process");
  const body = new URLSearchParams({ tx: tx.toXDR() }).toString();
  const out = await new Promise((resolve, reject) => {
    execFile(
      "curl",
      ["-sS", "--max-time", "60", "-X", "POST", "-H", "content-type: application/x-www-form-urlencoded", "--data", body, HORIZON_URL + "/transactions"],
      (err, stdout, stderr) => (err ? reject(new Error(`curl submit: ${stderr || err.message}`)) : resolve(stdout))
    );
  });
  const data = JSON.parse(out);
  if (!data.hash) throw new Error(`submit failed: ${JSON.stringify(data.extras || data)}`);
  return data;
}

const KEYS_FILE = new URL("../.keys.json", import.meta.url).pathname;

/** Load operational testnet keys, creating them on first run (mode 600). */
export function loadKeys() {
  if (existsSync(KEYS_FILE)) return JSON.parse(readFileSync(KEYS_FILE, "utf8"));
  const keys = {};
  for (const role of ["owner", "agent", "settlement"]) {
    const kp = StellarSdk.Keypair.random();
    keys[role] = { publicKey: kp.publicKey(), secret: kp.secret() };
  }
  writeFileSync(KEYS_FILE, JSON.stringify(keys, null, 2));
  chmodSync(KEYS_FILE, 0o600);
  return keys;
}

export async function fundWithFriendbot(publicKey) {
  const res = await fetch(
    `https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`
  );
  if (!res.ok) throw new Error(`friendbot failed: ${res.status}`);
  return res.json();
}

export async function ensureFunded(keys) {
  for (const role of Object.keys(keys)) {
    try {
      await loadAccount(keys[role].publicKey);
    } catch {
      await fundWithFriendbot(keys[role].publicKey);
    }
  }
}

async function submit(tx, signers) {
  for (const s of signers) tx.sign(s);
  return submitTx(tx);
}

/**
 * Create a budget tranche: a claimable balance the agent may claim only
 * between opensAt and expiresAt (unix seconds); the owner may claw it
 * back after expiresAt. Both rules are claim predicates enforced by the
 * network, not by this code.
 */
export async function createTranche({ owner, agentPublicKey, amountXlm, opensAt, expiresAt }) {
  const ownerKp = StellarSdk.Keypair.fromSecret(owner.secret);
  const account = await loadAccount(owner.publicKey);
  const agentPredicate = StellarSdk.Claimant.predicateAnd(
    StellarSdk.Claimant.predicateNot(
      StellarSdk.Claimant.predicateBeforeAbsoluteTime(String(opensAt))
    ),
    StellarSdk.Claimant.predicateBeforeAbsoluteTime(String(expiresAt))
  );
  const ownerPredicate = StellarSdk.Claimant.predicateNot(
    StellarSdk.Claimant.predicateBeforeAbsoluteTime(String(expiresAt))
  );
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      StellarSdk.Operation.createClaimableBalance({
        asset: StellarSdk.Asset.native(),
        amount: String(amountXlm),
        claimants: [
          new StellarSdk.Claimant(agentPublicKey, agentPredicate),
          new StellarSdk.Claimant(owner.publicKey, ownerPredicate),
        ],
      })
    )
    .setTimeout(120)
    .build();
  const result = await submit(tx, [ownerKp]);
  const balances = await horizonGet(
    `/claimable_balances?claimant=${agentPublicKey}&order=desc&limit=5`
  );
  const mine = balances._embedded.records.find((b) => b.sponsor === owner.publicKey);
  return { hash: result.hash, balanceId: mine ? mine.id : null };
}

/** Agent claims a tranche inside its window. Fails on-chain outside it. */
export async function claimTranche({ agent, balanceId }) {
  const agentKp = StellarSdk.Keypair.fromSecret(agent.secret);
  const account = await loadAccount(agent.publicKey);
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(StellarSdk.Operation.claimClaimableBalance({ balanceId }))
    .setTimeout(120)
    .build();
  const result = await submit(tx, [agentKp]);
  return { hash: result.hash };
}

/** Owner claws back an expired tranche (revoke). */
export async function clawbackTranche({ owner, balanceId }) {
  const ownerKp = StellarSdk.Keypair.fromSecret(owner.secret);
  const account = await loadAccount(owner.publicKey);
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(StellarSdk.Operation.claimClaimableBalance({ balanceId }))
    .setTimeout(120)
    .build();
  const result = await submit(tx, [ownerKp]);
  return { hash: result.hash };
}

/** One muxed address per merchant on the settlement account. */
export function merchantAddress(settlementPublicKey, merchantId) {
  const base = new StellarSdk.MuxedAccount(
    new StellarSdk.Account(settlementPublicKey, "0"),
    String(merchantId)
  );
  return base.accountId();
}

/** Agent pays a merchant muxed address with an invoice memo. */
export async function payMerchant({ agent, destinationMuxed, amountXlm, memo }) {
  const agentKp = StellarSdk.Keypair.fromSecret(agent.secret);
  const account = await loadAccount(agent.publicKey);
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      StellarSdk.Operation.payment({
        destination: destinationMuxed,
        asset: StellarSdk.Asset.native(),
        amount: String(amountXlm),
      })
    )
    .addMemo(StellarSdk.Memo.text(String(memo).slice(0, 28)))
    .setTimeout(120)
    .build();
  const result = await submit(tx, [agentKp]);
  return { hash: result.hash };
}

export async function xlmBalance(publicKey) {
  const account = await horizonGet(`/accounts/${publicKey}`);
  const native = account.balances.find((b) => b.asset_type === "native");
  return native ? Number(native.balance) : 0;
}
