# AGENTS.md

Allowance is a testnet-only demo of an on-chain budgeted agent wallet on
Stellar. Rules for agents working in this repo:

- Testnet only. Never point this code at mainnet, never use real funds,
  never buy XLM.
- `.keys.json` holds operational testnet secrets, mode 600, gitignored.
  Never print, commit, or send its contents anywhere.
- The hard boundary is on-chain (claimable-balance tranche amount, time
  window predicate, owner clawback). The soft policy (allowlist,
  per-transaction cap) is client-side; keep the README honest about that.
- Every claim of an on-chain effect needs a transaction hash verified on
  Horizon testnet, not just a local log line.
- Run `npm test` before committing. Run `npm run demo` to reproduce the
  end-to-end flow; it prints explorer links for every transaction.
