# Allowance — an on-chain budgeted agent wallet for Stellar

Give an AI agent a Stellar spending wallet with a daily budget, a merchant
allowlist, and an expiry — enforced on-chain, not by trusting the agent's code.

## Who it is for

Teams running paid AI agents (x402-style paid APIs, pay-per-token services)
who need to hand an agent money without handing it the vault keys.

## How it works

- **Budget tranches (on-chain, hard boundary).** The owner funds
  claimable-balance tranches. Each tranche can be claimed by the agent only
  inside its time window (claim predicate), and the owner can claw it back
  after expiry. A daily budget is one tranche per day. Amount, window, and
  clawback are enforced by the Stellar network, not by this code.
- **Muxed merchant addresses (on-chain attribution).** Every merchant gets
  its own muxed address (M...) on one settlement account, so each agent
  payment is attributable per merchant without separate accounts.
- **x402-style paid API (demo server).** An unpaid request returns
  `402 Payment Required` with an invoice (amount, muxed destination, memo).
  The agent checks policy, pays, and retries with the payment tx hash; the
  server verifies the payment on Horizon (destination, amount, memo,
  single redemption) before serving.
- **Policy engine (client-side, soft boundary).** Merchant allowlist,
  per-transaction cap, remaining budget, and tranche expiry are checked
  before any payment, and every decision is logged with reasons.

### Honest limits

The allowlist and per-transaction cap live in the agent client and are
verified by the paid API server; they are **not** a Soroban contract. What
is on-chain is the hard money boundary: how much exists, when it can be
claimed, and the owner's clawback. A compromised agent can spend at most
the current tranche, only inside its window. Moving the soft policy into a
Soroban smart account is the obvious next step and is not done here.
Everything runs on **testnet** with friendbot funds. No mainnet, no real
money.

## Run it (one command)

```bash
npm install
npm run demo
```

The demo creates local testnet keys (`.keys.json`, mode 600, gitignored),
funds them via friendbot, then prints every transaction hash with a
testnet explorer link:

1. Owner creates a 5 XLM budget tranche (1-hour claim window).
2. Agent claims it inside the window.
3. Agent buys from two allowlisted merchants through the 402 flow,
   paying each merchant's muxed address.
4. Refusals: over per-transaction cap, merchant not allowlisted, and an
   expired tranche whose claim is **refused on-chain** by the predicate,
   followed by the owner's clawback (revoke) transaction.
5. Decision log and remaining budget; state written for the dashboard.

Owner dashboard: after the demo, serve this folder statically
(for example `npx serve .`) and open `dashboard.html`.

Tests (policy engine + muxed addressing, offline):

```bash
npm test
```

## Layout

- `src/core.js` — tranches, claim, clawback, muxed addresses, payments,
  fetch-based Horizon transport.
- `src/policy.js` — agent spending policy and decision log.
- `src/server.js` — x402-style paid API with Horizon payment verification.
- `src/demo.js` — end-to-end testnet demo.
- `dashboard.html` — owner dashboard over `dashboard-state.json`.
- `test/policy.test.js` — offline tests.

## Proven on testnet (24 Dec 2026)

Demo run landed on Stellar testnet, verifiable on Horizon:

- Budget tranche created (5 XLM, ledger 6418415):
  `6b50afd0bc4b4200b7a964552402ecc6c8ee9301256b1610f1dfdcecabc4c067`
- Agent claim inside the window:
  `2cea0c124a6751fb285d531c2166a6550a20e76a32b5384c8d5cb884123c8e2f`
- 402 payments to two muxed merchant addresses:
  `734e2766f3657ac38b8c06257c93c60d9b77f018dabc2a8159e170f6d636f6e6`
  and `b418ef8710443b95a64e313fa6f3992d11a4bbb8346324a2a7294e0ecf5b7c43`
- Expired tranche claim refused on-chain by the predicate, then owner
  clawback:
  `110ba67a507bd6311b4750c2d5147faf9a021414f61cbb2c06e8ca16c6311af0`
- Policy refusals proven: over per-transaction cap, merchant not
  allowlisted. Offline tests: 8/8 passing (`npm test`).

Built for Stellar Hacks: Full Orbit (DoraHacks), December 2026.
