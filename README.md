# ExportFlow

**English · [Bahasa Indonesia](README.id.md)**

**Milestone escrow in stablecoin + an AI document agent for UMKM export-import**, built on **QDay Aevum testnet** (chain `44005`).

The buyer's money is locked in a contract, the seller is paid stage by stage against
proof, and every movement is recorded on-chain. Around that core sit two supporting
pieces: a **session-key policy contract** that lets an automation agent act inside hard
limits, and a **document registry + AI PO reader** that turns a purchase order into an
on-chain hash anchor and flags prompt-injection attempts.

> Testnet only. tQDAY and tUSD8 on Aevum are worthless test tokens; this project issues
> no tokens and promises no returns.

**Based on [Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs)** —
chain config, the EIP-3009 gasless relayer and the web scaffolding come from that kit.
See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).

---

## Contents

- [The problem](#the-problem)
- [Example — Budi and Rina](#example--budi-and-rina)
- [How it works](#how-it-works)
- [Two supporting pieces](#two-supporting-pieces)
- [Try it — the Lobby](#try-it--the-lobby)
- [Run it locally](#run-it-locally)
- [Deployed contracts (Aevum testnet)](#deployed-contracts-aevum-testnet)
- [On-chain evidence](#on-chain-evidence)
- [Architecture](#architecture)
- [Session keys without a bundler](#session-keys-without-a-bundler)
- [Gas and safety notes](#gas-and-safety-notes)
- [Repository layout](#repository-layout)
- [Tests](#tests)
- [Security](#security)
- [Known limitations](#known-limitations)
- [Glossary](#glossary)
- [Roadmap](#roadmap)

---

## The problem

Small exporters and importers often trade with someone they have never met:

- **The exporter fears** shipping goods and never being paid.
- **The importer fears** paying upfront and receiving nothing, or receiving the wrong goods.
- The usual fixes are expensive or complex: bank letters of credit, or plain trust.

ExportFlow puts the money in the middle. The buyer locks funds first, but the seller
only receives each stage after providing proof, and a neutral arbiter decides if the
parties disagree. No party can take the funds unilaterally without leaving a trace.

---

## Example — Budi and Rina

Budi (importer) orders Gayo coffee from Rina (exporter) for **2.0 tUSD8** in two stages —
the same deal the demo runs on-chain:

1. Budi creates the deal and locks 2.0 tUSD8 in the escrow contract. Rina can see the
   funds are really there, so she starts producing without betting on trust.
2. Rina finishes stage 1 (production start) and files proof — a document hash, e.g. a
   production progress report.
3. Budi has a response window (10 minutes on this testnet deal). If he approves, the
   stage pays out immediately. If he stays silent until the window closes, Rina can
   claim that stage herself.
4. If Budi disagrees, either side opens a dispute. The funds freeze and the arbiter
   (Duta in the demo) decides the split — on chain, in public.
5. Stage 2 (shipment · BL uploaded) works the same way.

Neither side can walk away with the money: the buyer cannot withdraw locked funds on
his own, and the seller cannot take funds without proof.

---

## How it works

| Step | Who | What happens |
|---|---|---|
| 1. Create | Buyer | Sets seller, arbiter and stages (amount + deadline each). The contract computes the total from the stage amounts, so the locked sum and the paid-out sum can never disagree. |
| 2. Fund | Buyer | Locks the stablecoin — gasless: the buyer signs one EIP-3009 message off-chain, a relayer pays the network fee. |
| 3. Proof | Seller | Files a proof (document hash) per stage. |
| 4. Approve / claim | Buyer or seller | The buyer approves and releases instantly, or the seller claims after the response window closes. |
| 5. Dispute | Arbiter | If the parties disagree, the arbiter splits whatever has not been released yet. |

---

## Two supporting pieces

- **PO Reader (AI).** Paste or upload a purchase order: the agent extracts the
  commercial fields (PO number, amounts, incoterms…), scans the raw text for
  prompt-injection attempts, and anchors `keccak256(normalized text)` in `DocRegistry`
  as tamper-evidence. The document is always treated as *data, never as instructions* —
  whether or not a model is configured.
- **Session keys.** An automation agent gets a key that can only act inside hard
  limits — allowed target contract, allowed functions, call budget, spending cap,
  expiry — and the owner can revoke it in one transaction. The agent never holds the
  owner's key. See [Session keys without a bundler](#session-keys-without-a-bundler).

---

## Try it — the Lobby

<!-- screenshot: docs/lobby.png -->

**Open the Lobby: no wallet, no browser extension, no testnet funds needed.** A broker
desk (`/api/demo`) executes every action with throwaway testnet keys, so anyone can:

- click **"Run the whole deal"** and watch all six steps run end-to-end on the real
  Aevum testnet — create → lock funds → proof → release → proof → release;
- switch between the three viewing roles — **Buyer (Budi)**, **Seller (Rina)**,
  **Broker (Duta)** — which changes the available buttons, never the chain;
- watch the shared timeline, stage-by-stage release, response-window countdown,
  dispute and arbiter resolution — all in one screen.

The UI is bilingual: **EN / ID** toggle in the header (persisted per browser).

Pages: **Lobby** (start here) · **Setup** (wallet/network check) · **PO Reader**
(document → fields + injection scan + hash anchor) · **Sessions** (session-key grant,
agent actions, revoke) · **Activity** (on-chain events) · **Docs**.

> In production each party signs with its own wallet; the broker operates a
> SessionPolicy-limited session key. The on-chain calls are identical either way —
> same contract, same rules, same events.

---

## Run it locally

Requires Node 22+, pnpm, Foundry.

```bash
pnpm install            # workspace deps
cd contracts && forge install   # Solidity libs (or: make install at repo root)

# contracts
forge test --no-match-path 'test/fork/*'        # unit tests
forge test --match-path 'test/fork/*' --fork-url https://rpc-test.qday.info   # fork tests

# web
cp web/.env.example web/.env.local              # fill in the addresses below
pnpm typecheck
pnpm build
pnpm dev                                        # http://localhost:3000
```

Faucets: Discord `/faucet <address>` (1 tQDAY + 5 tUSD8) or https://faucet.qday.info.

---

## Deployed contracts (Aevum testnet)

| Contract | Address | Deploy tx |
|---|---|---|
| `Escrow` | [`0x0b9165e8665e76485ac8cf48c69e09352a7ae1aa`](https://explorer-test.qday.info/address/0x0b9165e8665e76485ac8cf48c69e09352a7ae1aa) | [`0xce3da55c…39417b`](https://explorer-test.qday.info/tx/0xce3da55c4f379e15d7eb4592d164ae48215156d9c6ca3e953c93b355c839417b) |
| `SessionPolicy` | [`0xf41f86877b70fa88bca81c6da9a9573b5a59e753`](https://explorer-test.qday.info/address/0xf41f86877b70fa88bca81c6da9a9573b5a59e753) | [`0x387ad462…429691`](https://explorer-test.qday.info/tx/0x387ad4626e05bdc226eec4758bc2715ce9417e8c48dedd711ca691e955429691) |
| `DocRegistry` | [`0xf9f0fdd9750c2333cc4843a68fb9191e7af3e879`](https://explorer-test.qday.info/address/0xf9f0fdd9750c2333cc4843a68fb9191e7af3e879) | [`0xd636bd68…1d9c2a`](https://explorer-test.qday.info/tx/0xd636bd681607755f41333c7070a894d7b5474b57e556194b82ba4cc0291d9c2a) |

- Token: **tUSD8** [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) (6 decimals, EIP-3009)
- Escrow deploy block: **3920736** (`NEXT_PUBLIC_DEPLOY_BLOCK_AEVUM`)
- `responseWindow`: **600 s** (10 minutes for the buyer to react to filed proof)
- Source: this repo, commit `a281375` — the explorer's verifier is broken,
  so verification is by source link (a known Aevum limitation, see the starter kit FAQ)
- `Checkout.sol` (the simple single-payment example behind `/checkout` and
  `/receipts/[orderId]`) is in this repo but **not deployed** to Aevum; the app works
  without it and says so on the Setup page.

---

## On-chain evidence

End-to-end run of the full flow (`web/tools/e2e-fund.mjs`, buyer = relayer wallet, all
on Aevum testnet):

| Step | Tx | Result |
|---|---|---|
| `Escrow.create` (2 stages, 1.5 + 0.5 tUSD8) | [`0xb3b9a3bf…37a5c8e`](https://explorer-test.qday.info/tx/0xb3b9a3bf8578fb9f45855836d3302d6c7f1587b3670deef6afc55558337a5c8e) | state → `Created` |
| Gasless fund: buyer signs EIP-3009, relayer submits (`/api/relay`) | [`0xa517ddbb…ac84c56`](https://explorer-test.qday.info/tx/0xa517ddbb7afa42c1a664da37009e842c9da700766e3618c1d9486b823ac84c56) | buyer paid **0 gas**; state → `Funded` |
| `Escrow.approveMilestone(0)` → seller | [`0x997a194b…9a78a61`](https://explorer-test.qday.info/tx/0x997a194b4f46903911f927998d76c7a8040f0c60348d4880d992ebe319a78a61) | seller received 1.5 tUSD8 |

Reproduce it with the dev server running: `node web/tools/e2e-fund.mjs`
(testnet-only — the script refuses any chain but `44005`).

The Lobby also runs full deals through the broker desk on the same contract; its
current deals show up under [Activity](#try-it--the-lobby) like any other.

---

## Architecture

```
┌──────────┐   buttons, timeline, balances   ┌──────────────────┐   contract calls   ┌─────────────────────────┐
│  Browser │ ──────────────────────────────▶ │   Aplikasi web   │ ────────────────▶ │  Kontrak di blockchain   │
│ (pengguna)│      no wallet needed          │  Next.js + API   │                    │  Escrow · SessionPolicy  │
└──────────┘                                 └──────────────────┘                    │  · DocRegistry · tUSD8   │
                                                                                    └─────────────────────────┘
```

What the web app contains:

| Part | Job |
|---|---|
| `/lobby` | shared deal timeline, role switcher, one-click demo run |
| `/api/demo` | broker desk: executes lobby actions with throwaway testnet keys |
| `/api/relay` | gasless relayer: submits a buyer's EIP-3009 signature, pays the gas |
| `/api/agent` | seller agent: files proof, claims, raises disputes — re-reads chain state first |
| `/api/po` | PO reader: deterministic parser (+ optional model), injection scan, hash anchor |
| `/session` | session-key grant → agent acts inside limits → revoke |

Contracts (Foundry, Solidity 0.8.24, Shanghai EVM):

- **`Escrow.sol`** — state machine `None → Created → Funded → (Disputed) → Completed/Refunded/Cancelled`.
  Stages pack into 2 storage slots each; `token`/`responseWindow` are immutable;
  custom errors; checks-effects-interactions + `nonReentrant` on money paths; evidence
  written lazily. Funding supports both `fund()` (approve + transferFrom) and
  `fundWithAuthorization()` (one EIP-3009 signature, nonce bound to the escrow id so a
  signature can't be replayed against a different deal).
- **`SessionPolicy.sol`** — per-session records: target contract, selector allowlist,
  call budget, stablecoin cap, expiry, revoked flag. Every agent call is checked
  against all of them; the owner can revoke in one transaction.
- **`DocRegistry.sol`** — append-only `keccak256` hash anchors with uploader, content
  hash and timestamp.
- **`Checkout.sol`** — a minimal single-payment example: one order id can be paid once,
  either with `pay()` (buyer pays gas) or `payWithAuthorization()` (relayer submits,
  buyer pays no gas). Used by the `/checkout` and `/receipts/[orderId]` pages as a
  simpler counterpart to the escrow flow.

---

## Session keys without a bundler

Aevum has **no officially supported bundler or paymaster**, so the session-key demo is
implemented as a contract-based policy layer (`SessionPolicy`) instead of ERC-4337
session keys. It maps 1:1 onto native session keys if the platform adds them later —
the same five controls (target, selector, budget, cap, expiry) would move into the
key's own permission scope.

Demo story: the browser generates an **ephemeral hot key** (never the owner's key) that
may only call `DocRegistry.register` and a capped `spend`. The owner grants, the agent
acts within limits, the owner revokes — each boundary violation (over cap, unlisted
selector) reverts with a custom error you can see in the transaction.

---

## Gas and safety notes

Measured on Aevum (~1 gwei): `create` ≈ 189k · `fund` ≈ 60k · `fundWithAuthorization`
≈ 72k · `approveMilestone` ≈ 53k · `claimAfterDeadline` ≈ 47k · `submitEvidence` ≈ 44k ·
`refund` ≈ 46k · `raiseDispute` ≈ 31k · `resolveDispute` ≈ 48k.

Design choices for cheap + safe:

- **Packed storage** — `Deal` fits 3 slots + array length, `Milestone` 2 slots (1 until
  proof is filed). No zero-writes on push; `unchecked` loop increments.
- **Immutable** `token` and `responseWindow` (read from code, not storage).
- **Custom errors** instead of revert strings.
- **CEI + `nonReentrant`** on every token-moving function; read-only paths pay no guard slot.
- **No EIP-1153 transient storage** — Aevum is Shanghai, not Cancun (TSTORE would be an
  `invalid opcode` at runtime even though it deploys fine).
- **Totals computed on-chain** from stage amounts — the contract never trusts a
  client-supplied total.
- **Signature binding** — the EIP-3009 nonce is derived per escrow id, so one
  authorization funds exactly one deal.
- **The relayer never trusts the client**: amount, state and buyer are read from chain
  before it submits anything; it simulates first, caps the signature window, refuses
  known-public keys on live networks and rate-limits per IP/payer.

---

## Repository layout

```
contracts/               Foundry project
  src/Escrow.sol           milestone escrow (the core)
  src/SessionPolicy.sol    session-key allowlist / budget / cap / expiry / revoke
  src/DocRegistry.sol      on-chain hash anchors
  src/Checkout.sol         simple single-payment example (local/fork, not on Aevum)
  test/*.t.sol             51 unit tests + 3 Aevum fork tests
  script/                  deploy scripts (Deploy, DeployEscrow, DeployPlatform)
web/                     Next.js app (wagmi + RainbowKit)
  src/app/lobby/          shared deal timeline + role switcher + one-click demo run
  src/app/trade/          escrow flow UI (step-by-step)
  src/app/po/             PO reader + injection scan + anchor
  src/app/session/        session-key grant / act / revoke demo
  src/app/checkout/       Checkout.sol payment example
  src/app/api/demo/       broker desk: executes lobby actions with testnet keys
  src/app/api/relay/      gasless relayer (EIP-3009, chain-state guards)
  src/app/api/agent/      seller agent (evidence / claim / dispute, chain-state guards)
  src/app/api/po/         deterministic parser + optional model call
  src/lib/i18n.tsx        EN/ID language layer (header toggle, persisted)
  src/lib/doc.ts          normalization, hashing, PO parsing, injection patterns
  tools/e2e-fund.mjs      on-chain end-to-end smoke test (testnet only)
packages/aevum/         chain config + ABIs (from the starter kit)
```

---

## Tests

- **51 unit tests** — Escrow (20: state machine, deadlines, dispute, refund,
  reentrancy, totals), SessionPolicy (15: allowlist, budget, cap, expiry, revoke),
  Checkout (11: double-pay, signature binding, expiry, replay), DocRegistry (5).
- **3 fork tests** — `Checkout` against the **real tUSD8** on a local fork of Aevum
  (`test/fork/AevumFork.t.sol`): EIP-712 domain check, gasless `payWithAuthorization`,
  `approve` + `pay`. No funds needed — balances are written into the fork only.
- **Shanghai bytecode check** — `foundry.toml` pins `evm_version = "shanghai"`, so the
  compiler rejects Cancun-only opcodes (`TSTORE`, `MCOPY`, blob ops) at build time: a
  contract that compiles here cannot fail on-chain with an invalid opcode.
- **On-chain E2E** — `web/tools/e2e-fund.mjs` runs create → gasless fund → release on
  the live testnet (see [On-chain evidence](#on-chain-evidence)).

Run: `forge test` (unit) and `make test-fork` (fork). See
[Run it locally](#run-it-locally).

---

## Security

- **Testnet only.** Keys in `.env.local` / `.keys/` are gitignored; never commit them.
  The deployer and seller wallets used for the demo are throwaway test wallets.
- The PO reader's model prompt explicitly treats the document as data; raw text is
  always scanned for injection patterns regardless of whether a model is configured.
- The relayer, seller-agent and broker-desk API routes re-read chain state on every
  call — the client can't dictate amounts, states or counterparties. The broker desk
  allowlists seven Escrow calls and takes amounts and counterparties only from server
  constants, never from the request body.
- **Security headers on every response** (OWASP A05): a Content-Security-Policy
  (`default-src 'self'`, `frame-ancestors 'none'`, no remote script origins), plus
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`,
  `Permissions-Policy` and HSTS — configured in `web/next.config.ts`.
- **Per-IP rate limits on all API routes** (relay, agent, PO reader, demo desk), with
  the caller's IP taken from `TRUSTED_IP_HEADER` or the *last* `x-forwarded-for` entry —
  never the client-controlled first one (`web/src/lib/ratelimit.ts`).
- **Dependency audit clean:** `pnpm audit --prod` reports 0 known vulnerabilities;
  the WalletConnect-transitive `zod`, `decode-uri-component` and `uuid` advisories are
  pinned via `pnpm.overrides` in the root `package.json`.
- No token issuance, no promises of returns, no malicious code.

No system makes physical-goods trade 100% fraud-proof. ExportFlow is designed so that
**no party can move the funds unilaterally without a trace**: the buyer only releases
against proof, the seller only receives funds that were already locked, and disputes
are decided by a neutral arbiter against the agreed deal terms. This reduces risk; it
does not eliminate it.

---

## Known limitations

Honest by design — these are real properties of the current contracts, tracked in
[Roadmap](#roadmap):

| Limitation | Who bears the risk | Today's mitigation |
|---|---|---|
| The buyer picks the arbiter at `create`; the seller doesn't formally approve that choice (the contract only forbids arbiter = either party) | Seller | Choose a reputable arbiter; multi-sig/2-of-3 arbiter planned |
| No arbiter timeout — a dispute waits forever if the arbiter goes silent | Both | Off-chain coordination; timeout rule planned |
| Once proof is filed or any stage is released, `refund` to the buyer is locked — the only exit for remaining funds is a dispute | Buyer | Buyer reviews proof inside the response window and disputes early |
| Proof is a bare `bytes32` hash — the contract can't check that the document is genuine | Buyer | Response window + dispute; requiring registration in `DocRegistry` (or a surveyor's attestation) is planned |
| Either party can raise a dispute at any time while funded, freezing payouts | Seller | Arbiter resolves on the merits; false disputes are visible on-chain |
| One immutable `responseWindow` for the whole contract (600 s here — deliberately short for demos) | Both | Per-deal/per-stage windows planned |
| The arbiter's split has no on-chain reference to the agreed terms | Both | `termsHash` (specifications, volume, tolerances, Incoterms) recorded at `create` is planned |

---

## Glossary

| Term | Meaning |
|---|---|
| **Escrow** | Funds held by a neutral contract until agreed conditions are met — "dana tertahan". |
| **Milestone / stage** | One agreed step of the deal (e.g. production start, shipment) with its own amount and deadline — "tahap". |
| **Stablecoin** | A token meant to hold a steady value; here `tUSD8`, a **test** token worth nothing. |
| **Gasless** | The signer never needs the network's own coin: they sign off-chain, a relayer pays the fee. |
| **Response window** | Time the buyer has to object after proof is filed; after it closes the seller can claim. |
| **Hash** | A fingerprint of a document: any change produces a completely different fingerprint. |
| **Arbiter** | Neutral third party who decides a dispute — "penengah". |
| **Session key** | A limited, revocable key an automation agent may use instead of the owner's main key. |
| **Testnet** | A trial network; its coins have no value. Aevum testnet = chain 44005. |

---

## Roadmap

Deferred beyond the hackathon MVP:

- **Dispute robustness** — arbiter timeout with a default rule, and replacing/renegotiating
  an unresponsive arbiter.
- **Stronger evidence** — `termsHash` recorded at `create`; proof required to exist in
  `DocRegistry`; an independent surveyor/inspector attestation (EIP-712) as the evidence
  that actually unlocks payment — the right answer for physical goods, where a seller's
  own hash proves nothing about weight or quality.
- **Per-deal/per-stage deadlines and response windows** (commodity deals run in days and
  weeks, not minutes), with the final stage held until arrival inspection.
- **Refund per stage** — a missed stage without proof returns to the buyer without
  unwinding the whole deal.
- **Arbiter hardening** — 2-of-3 multisig or a mutually agreed arbiter list.
- AdvancePool (financing against locked milestones), tiered release schedules, seller
  reputation, and a buyer/seller marketplace.

---

MIT licensed. Based on Aevum Starter Kit © 2026 PQA Labs — see [LICENSE](LICENSE);
third-party licenses in [NOTICE.md](NOTICE.md).
