"use client";

import { getLogsChunked, txUrl } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatUnits, getAbiItem, parseUnits, type Hash, type Hex } from "viem";
import { useConfig, usePublicClient, useReadContract } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { CheckIcon } from "@/components/Icons";
import { useToken } from "@/components/useToken";
import { docHash, SAMPLE_PO } from "@/lib/doc";
import {
  DEMO_DEAL_ID,
  dealLabel,
  escrowAbi,
  ESCROW_STATE,
  MILESTONE_DEMO,
  short,
  STATE_TONE,
  type EscrowState,
} from "@/lib/exportflow";
import { explain } from "@/lib/errors";
import { useLang, type StrKey } from "@/lib/i18n";
import { useNetwork } from "@/lib/network";

/**
 * The lobby: one shared timeline of a deal that buyer, seller and broker all watch.
 * Which buttons appear depends on the role you are viewing as — but nothing here needs
 * a wallet: every action is executed by the broker desk (/api/demo) with throwaway
 * testnet keys, so anyone can try the full flow. In production each party signs with
 * its own wallet and the broker operates a limited session key (see /session).
 */
type Role = "buyer" | "seller" | "broker";
type Phase = "idle" | "working" | "done" | "error";

const ZERO32 = ("0x" + "0".repeat(64)) as Hex;
const DEAL_KEY = "exportflow.lobby.deal";
const ROLE_KEY = "exportflow.lobby.role";
const MS_KEYS: StrKey[] = ["ms.1", "ms.2"];
const AUTO_KEYS: StrKey[] = ["auto.create", "auto.lock", "auto.proof1", "auto.release1", "auto.proof2", "auto.release2"];

const ROLES = [
  { id: "buyer", titleKey: "roles.buyer", blurbKey: "roles.buyerBlurb" },
  { id: "seller", titleKey: "roles.seller", blurbKey: "roles.sellerBlurb" },
  { id: "broker", titleKey: "roles.broker", blurbKey: "roles.brokerBlurb" },
] as const;

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
const nap = (ms = 700) => new Promise<void>((r) => setTimeout(r, ms));

export default function LobbyPage() {
  const { net } = useNetwork();
  const appChain = net.chain;
  const escrowAddress = net.escrow;
  const hasExplorer = net.hasExplorer;
  const config = useConfig();
  const client = usePublicClient({ chainId: appChain.id });
  const token = useToken();
  const { t } = useLang();

  // ---- viewing role (demo persona) ---------------------------------------
  const [role, setRole] = useState<Role>("buyer");
  useEffect(() => {
    const saved = localStorage.getItem(ROLE_KEY);
    if (saved === "buyer" || saved === "seller" || saved === "broker") setRole(saved);
  }, []);
  function pickRole(r: Role) {
    setRole(r);
    localStorage.setItem(ROLE_KEY, r);
  }
  const can = {
    create: role === "buyer" || role === "broker",
    fund: role === "buyer" || role === "broker",
    approve: role === "buyer" || role === "broker",
    proof: role === "seller" || role === "broker",
    claim: role === "seller" || role === "broker",
    dispute: true, // either party may freeze the deal; the desk picks the right key
    resolve: role === "broker", // only the arbiter resolves — the broker desk holds that key
  };

  // ---- deal selection ------------------------------------------------------
  const [dealId, setDealId] = useState<Hex | null>(null);
  /** Once the visitor starts a deal, discovery must not overwrite their choice. */
  const lockedRef = useRef(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [autoStep, setAutoStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<Hash | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [toppedUp, setToppedUp] = useState(false);
  const [disputeReason, setDisputeReason] = useState("");
  const [evidenceText, setEvidenceText] = useState(SAMPLE_PO);

  /** Restore the last deal from this browser, else the newest on chain, else the recorded E2E deal. */
  const discovery = useQuery({
    queryKey: ["lobby-deal", appChain.id, escrowAddress ?? ""],
    enabled: Boolean(client && escrowAddress),
    staleTime: Infinity,
    retry: 1,
    queryFn: async (): Promise<Hex | null> => {
      const stored = localStorage.getItem(DEAL_KEY);
      if (stored && /^0x[0-9a-fA-F]{64}$/.test(stored)) {
        const known = (await client!.readContract({
          address: escrowAddress!,
          abi: escrowAbi,
          functionName: "dealOf",
          args: [stored as Hex],
        })) as { state: number };
        if (known.state !== 0) return stored as Hex;
      }
      // Aevum serves at most 1,000 blocks per eth_getLogs: chunk the recent window.
      const head = await client!.getBlockNumber();
      const back = 20_000n;
      let from = head > back ? head - back : 0n;
      if (net.deployBlock !== undefined && net.deployBlock > from) from = net.deployBlock;
      const logs = await getLogsChunked(client!, {
        address: escrowAddress!,
        event: getAbiItem({ abi: escrowAbi, name: "Created" }),
        fromBlock: from,
        toBlock: head,
      });
      const last = logs.at(-1);
      if (last?.args.escrowId) return last.args.escrowId as Hex;
      // Nothing recent: the recorded E2E deal still proves the flow — show it if it exists.
      const known = (await client!.readContract({
        address: escrowAddress!,
        abi: escrowAbi,
        functionName: "dealOf",
        args: [DEMO_DEAL_ID],
      })) as { state: number };
      return known.state !== 0 ? DEMO_DEAL_ID : null;
    },
  });
  useEffect(() => {
    if (!discovery.data || lockedRef.current) return;
    setDealId((prev) => prev ?? discovery.data);
    localStorage.setItem(DEAL_KEY, discovery.data);
  }, [discovery.data]);

  // ---- broker desk status --------------------------------------------------
  const desk = useQuery({
    queryKey: ["demo-desk", appChain.id],
    staleTime: 30_000,
    queryFn: async () =>
      (await fetch(`/api/demo?chainId=${appChain.id}`)).json() as Promise<{
        enabled: boolean;
        buyer: string | null;
        seller: string | null;
        arbiter: string | null;
        arbiterReady: boolean;
        buyerBalance: string | null;
        sellerBalance: string | null;
      }>,
  });

  // ---- on-chain reads ------------------------------------------------------
  const dealQuery = useReadContract({
    address: escrowAddress,
    abi: escrowAbi,
    functionName: "dealOf",
    args: dealId ? [dealId] : undefined,
    chainId: appChain.id,
    query: { enabled: Boolean(escrowAddress && dealId), refetchInterval: 8_000 },
  });
  const deal = dealQuery.data;
  const state: EscrowState = deal ? (ESCROW_STATE[deal.state] ?? "None") : "None";

  const windowQuery = useReadContract({
    address: escrowAddress,
    abi: escrowAbi,
    functionName: "responseWindow",
    chainId: appChain.id,
    query: { enabled: Boolean(escrowAddress) },
  });
  const responseWindow = windowQuery.data;

  // One tick a second so the response-window countdown moves while you watch.
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1_000);
    return () => clearInterval(t);
  }, []);

  const total = useMemo(() => {
    // dealOf returns a zeroed struct for an unknown id — only a real deal carries the on-chain total.
    if (deal && deal.state !== 0) return deal.total;
    try {
      return MILESTONE_DEMO.reduce((s, m) => s + parseUnits(m.amount, token.decimals), 0n);
    } catch {
      return 0n;
    }
  }, [deal, token.decimals]);

  const busy = phase === "working";
  const created = deal !== undefined && deal.state !== 0;
  const funded = state === "Funded" || state === "Disputed" || state === "Completed";
  const releasedSoFar = deal?.totalReleased ?? 0n;
  const progress = deal && deal.total > 0n ? Number((releasedSoFar * 100n) / deal.total) : 0;
  const settled = state === "Completed" || state === "Refunded" || state === "Cancelled";
  const stateKey = `state.${state.toLowerCase()}` as StrKey;

  function fail(e: unknown) {
    setError(explain(e));
    setPhase("error");
    setAutoStep(0);
  }

  async function wait(hash: Hash) {
    const receipt = await waitForTransactionReceipt(config, { hash, chainId: appChain.id });
    if (receipt.status !== "success") throw new Error("The transaction reverted on chain. Nothing changed.");
    setTxHash(hash);
    dealQuery.refetch();
    desk.refetch();
    return receipt;
  }

  /** Every lobby button lands here: one allowlisted action on the broker desk. */
  async function demoPost(
    action: string,
    extra: Record<string, unknown> = {},
  ): Promise<{ hash: Hash; escrowId?: Hex; toppedUp?: boolean }> {
    const res = await fetch("/api/demo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chainId: appChain.id, action, ...extra }),
    });
    const data = (await res.json()) as { hash?: Hash; escrowId?: Hex; toppedUp?: boolean; error?: string };
    if (!res.ok || !data.hash) throw new Error(data.error ?? "The demo desk refused the action.");
    return { hash: data.hash, escrowId: data.escrowId, toppedUp: data.toppedUp };
  }

  // ---- actions --------------------------------------------------------------
  async function createDeal() {
    if (!escrowAddress) return;
    lockedRef.current = true;
    setError(null);
    setNotice(null);
    setPhase("working");
    try {
      const data = await demoPost("create");
      if (data.escrowId) {
        setDealId(data.escrowId);
        localStorage.setItem(DEAL_KEY, data.escrowId);
      }
      await wait(data.hash);
      setNotice(t("notice.created"));
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  async function fund() {
    if (!dealId) return;
    setError(null);
    setNotice(null);
    setToppedUp(false);
    setPhase("working");
    try {
      const data = await demoPost("fund", { escrowId: dealId });
      await wait(data.hash);
      setToppedUp(Boolean(data.toppedUp));
      setNotice(t("notice.funded"));
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  async function approve(index: number) {
    if (!dealId) return;
    setError(null);
    setPhase("working");
    try {
      const data = await demoPost("approve", { escrowId: dealId, index: String(index) });
      await wait(data.hash);
      setNotice(t("notice.approve", { n: index + 1 }));
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  /** Only keccak256 of the document ever leaves the browser. */
  async function fileEvidence(index: number) {
    if (!dealId) return;
    setError(null);
    setPhase("working");
    try {
      const hash = docHash(evidenceText);
      const data = await demoPost("proof", { escrowId: dealId, index: String(index), evidence: hash });
      await wait(data.hash);
      setNotice(t("notice.proof", { n: index + 1, h: short(hash) }));
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  async function claim(index: number) {
    if (!dealId) return;
    setError(null);
    setPhase("working");
    try {
      const data = await demoPost("claim", { escrowId: dealId, index: String(index) });
      await wait(data.hash);
      setNotice(t("notice.claim", { n: index + 1 }));
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  async function raiseDispute() {
    if (!dealId) return;
    const reason = disputeReason.trim();
    if (!reason) {
      setError(t("err.reason"));
      setPhase("error");
      return;
    }
    setError(null);
    setPhase("working");
    try {
      const data = await demoPost("dispute", { escrowId: dealId, reason, role });
      await wait(data.hash);
      setNotice(t("notice.dispute"));
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  async function resolve(toSellerPercent: number) {
    if (!dealId) return;
    setError(null);
    setPhase("working");
    try {
      const data = await demoPost("resolve", { escrowId: dealId, percent: String(toSellerPercent) });
      await wait(data.hash);
      setNotice(t("notice.resolve"));
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  /** The easy path: a fresh deal run end to end, one step at a time, so the timeline tells the story. */
  async function runFullDemo() {
    if (busy || !desk.data?.enabled) return;
    lockedRef.current = true;
    setError(null);
    setNotice(null);
    setToppedUp(false);
    setPhase("working");
    setAutoStep(1);
    try {
      localStorage.removeItem(DEAL_KEY);
      setDealId(null);

      const createdRes = await demoPost("create");
      const id = createdRes.escrowId;
      if (!id) throw new Error("The desk didn't return a deal id.");
      setDealId(id);
      localStorage.setItem(DEAL_KEY, id);
      await wait(createdRes.hash);
      setNotice(t("notice.created"));
      setAutoStep(2);
      await nap();

      const fundedRes = await demoPost("fund", { escrowId: id });
      await wait(fundedRes.hash);
      setToppedUp(Boolean(fundedRes.toppedUp));
      setNotice(t("notice.funded"));
      setAutoStep(3);
      await nap();

      const h0 = docHash(evidenceText);
      const proof0 = await demoPost("proof", { escrowId: id, index: "0", evidence: h0 });
      await wait(proof0.hash);
      setNotice(t("notice.proof", { n: 1, h: short(h0) }));
      setAutoStep(4);
      await nap();

      const appr0 = await demoPost("approve", { escrowId: id, index: "0" });
      await wait(appr0.hash);
      setNotice(t("notice.approve", { n: 1 }));
      setAutoStep(5);
      await nap();

      const h1 = docHash(evidenceText);
      const proof1 = await demoPost("proof", { escrowId: id, index: "1", evidence: h1 });
      await wait(proof1.hash);
      setNotice(t("notice.proof", { n: 2, h: short(h1) }));
      setAutoStep(6);
      await nap();

      const appr1 = await demoPost("approve", { escrowId: id, index: "1" });
      await wait(appr1.hash);
      setNotice(t("auto.done"));
      setAutoStep(0);
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  function startNew() {
    lockedRef.current = true;
    setDealId(null);
    localStorage.removeItem(DEAL_KEY);
    setPhase("idle");
    setAutoStep(0);
    setError(null);
    setNotice(null);
    setTxHash(null);
  }

  // ---- render helpers --------------------------------------------------------
  const fmt = (v: bigint) => Number(formatUnits(v, token.decimals)).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const fmtRaw = (raw: string | null | undefined) => {
    if (!raw) return "—";
    try {
      return fmt(BigInt(raw));
    } catch {
      return "—";
    }
  };
  const dateFmt = (ts: bigint) => new Date(Number(ts) * 1000).toLocaleDateString("en-US", { day: "2-digit", month: "short" });
  const msLabel = (i: number) => (MS_KEYS[i] ? t(MS_KEYS[i]) : `${i + 1}`);

  const personas = (
    <div className="personas">
      {(
        [
          { mono: "B", name: "Budi", roleKey: "roles.buyer" as StrKey, addr: desk.data?.buyer, bal: desk.data?.buyerBalance },
          { mono: "R", name: "Rina", roleKey: "roles.seller" as StrKey, addr: desk.data?.seller, bal: desk.data?.sellerBalance },
          { mono: "D", name: "Duta", roleKey: "roles.arbiter" as StrKey, addr: desk.data?.arbiter, bal: null },
        ]
      ).map((p) => (
        <div className="persona" key={p.name}>
          <span className="persona-mono" aria-hidden="true">
            {p.mono}
          </span>
          <span className="persona-who">
            <span className="persona-name">{p.name}</span>
            <span className="persona-role">{t(p.roleKey)}</span>
          </span>
          <span className="persona-addr">{p.addr ? short(p.addr) : "—"}</span>
          <span className="persona-bal">{p.bal !== null ? `${fmtRaw(p.bal)} ${token.symbol}` : "—"}</span>
        </div>
      ))}
    </div>
  );

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">{t("page.eyebrow")}</p>
          <h1>{t("page.h1")}</h1>
          <p className="lede">{t("page.lede")}</p>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span className={`status-pill ${STATE_TONE[state]}`}>{t(stateKey)}</span>
          <span className="badge-demo">{t("page.badge")}</span>
        </div>
      </div>

      {!escrowAddress && (
        <div className="notice bad" role="alert">
          <strong>{t("desk.off")}</strong>
          <span>{t("cfg.escrow", { net: net.key.toUpperCase() })}</span>
        </div>
      )}
      {desk.data && !desk.data.enabled && (
        <div className="notice warn" role="alert">
          <strong>{t("desk.off")}</strong>
          <span>{t("desk.offNote")}</span>
        </div>
      )}

      {/* ---------------- viewing role + one-click run ---------------- */}
      <section className="card stack" aria-label={t("roles.title")}>
        <div className="check-top" style={{ alignItems: "baseline" }}>
          <h2>{t("roles.title")}</h2>
          <span className="fine">{t("roles.note")}</span>
        </div>
        <div className="modes three" role="radiogroup" aria-label={t("roles.title")}>
          {ROLES.map((r) => (
            <button key={r.id} type="button" role="radio" className="mode" aria-checked={role === r.id} onClick={() => pickRole(r.id)}>
              <span className="mode-top">
                {t(r.titleKey)}
                <span className="tag">{role === r.id ? t("roles.tagOn") : t("roles.tagView")}</span>
              </span>
              <span className="mode-desc">{t(r.blurbKey)}</span>
            </button>
          ))}
        </div>
        <div className="auto-strip">
          <button type="button" className="btn big" disabled={busy || !desk.data?.enabled} onClick={runFullDemo}>
            <svg className="play" width="11" height="13" viewBox="0 0 11 13" aria-hidden="true">
              <path d="M0 0v13l11-6.5z" fill="currentColor" />
            </svg>
            {t("auto.btn")}
          </button>
          <span className="fine">
            {autoStep > 0 ? t("auto.running", { n: autoStep, label: t(AUTO_KEYS[autoStep - 1]) }) : t("auto.note")}
          </span>
        </div>
      </section>

      <div className="row">
        {/* ---------------- deal card ---------------- */}
        <section className="card stack" aria-label={t("deal.title")} style={{ flex: "1 1 320px" }}>
          <div className="check-top" style={{ alignItems: "baseline" }}>
            <h2>{t("deal.title")}</h2>
            <span className="mono" style={{ color: "var(--text-muted)" }}>
              {dealId ? dealLabel(dealId) : "—"}
            </span>
          </div>

          {personas}

          {created && deal ? (
            <>
              <div className="rule" />
              <dl className="kv" style={{ fontSize: 13 }}>
                <dt>{t("deal.released")}</dt>
                <dd className="num">
                  {fmt(releasedSoFar)} / {fmt(deal.total)} {token.symbol}
                </dd>
                <dt>{t("deal.window")}</dt>
                <dd>{responseWindow !== undefined ? `${Number(responseWindow) / 60} min` : "—"}</dd>
                <dt>{t("deal.escrow")}</dt>
                <dd>{escrowAddress ? short(escrowAddress) : "—"}</dd>
              </dl>
              <div className="progress" aria-hidden="true">
                <span style={{ width: `${progress}%` }} />
              </div>
              <p className="fine">
                {progress}% {t("deal.released").toLowerCase()}
              </p>
              <button type="button" className="btn ghost block" disabled={busy} onClick={startNew}>
                {t("deal.startNew")}
              </button>
            </>
          ) : (
            <div className="notice" role="status" style={{ borderColor: "var(--line-info)", background: "var(--surface-info)", color: "var(--accent-text)" }}>
              <strong>{discovery.isFetching ? t("deal.finding") : t("deal.empty")}</strong>
              <span>{t("deal.emptyNote")}</span>
            </div>
          )}

          <div className="rule" />
          <span className="fine">{t("deal.tools")}</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <Link className="btn small secondary" href="/po">
              {t("deal.po")}
            </Link>
            <Link className="btn small secondary" href="/session">
              {t("deal.sessions")}
            </Link>
            <Link className="btn small secondary" href="/activity">
              {t("deal.activity")}
            </Link>
          </div>
        </section>

        {/* ---------------- timeline ---------------- */}
        <section className="card stack" aria-label={t("step1.title")} style={{ flex: "1.5 1 460px" }}>
          <div className="check-top" style={{ alignItems: "baseline" }}>
            <h2>{t("step3.title")}</h2>
            <span className="fine">{desk.data?.enabled ? t("desk.ready") : t("desk.off")}</span>
          </div>

          {/* step 1 — created */}
          <div className="check">
            <div className={`chip ${created ? "ok" : "idle"}`}>
              {created ? <CheckIcon /> : 1}
            </div>
            <div className="check-body">
              <div className="check-top">
                <span className="check-title">{t("step1.title")}</span>
                <span className="check-value">{created && deal ? dateFmt(deal.createdAt) : t("step1.pending")}</span>
              </div>
              <p className="check-detail">
                {created && deal
                  ? t("step1.detailDone", {
                      a: short(deal.buyer),
                      b: short(deal.seller),
                      n: deal.milestones.length,
                      c: short(deal.arbiter),
                    })
                  : t("step1.detailNew")}
              </p>

              {!created && can.create && (
                <div className="stack" style={{ gap: 10, marginTop: 8 }}>
                  <span className="fine">{t("step1.milestones")}</span>
                  <div className="lines">
                    {MILESTONE_DEMO.map((m, i) => (
                      <div className="line" key={i}>
                        <span>
                          {i + 1} · {msLabel(i)}
                        </span>
                        <span className="check-value">
                          {m.amount} {token.symbol} · {t("step1.days", { n: m.days })}
                        </span>
                      </div>
                    ))}
                    <div className="rule" />
                    <div className="line" style={{ alignItems: "baseline" }}>
                      <span style={{ fontWeight: 600 }}>{t("step1.total")}</span>
                      <span className="total">
                        {fmt(total)} <small>{token.symbol}</small>
                      </span>
                    </div>
                  </div>
                  <button type="button" className="btn big block" disabled={busy || !desk.data?.enabled || !escrowAddress} onClick={createDeal}>
                    {busy ? t("step1.creating") : t("step1.create")}
                  </button>
                  <p className="fine">{t("step1.note")}</p>
                </div>
              )}
              {!created && !can.create && <p className="fine">{t("step1.roleNote")}</p>}
            </div>
          </div>

          {/* step 2 — funded */}
          <div className="check">
            <div className={`chip ${funded ? "ok" : "idle"}`}>{funded ? <CheckIcon /> : 2}</div>
            <div className="check-body">
              <div className="check-top">
                <span className="check-title">{t("step2.title")}</span>
                <span className="check-value">
                  {funded && deal ? `${fmt(deal.total)} ${token.symbol}` : `— ${token.symbol}`}
                </span>
              </div>
              <p className="check-detail">
                {!created
                  ? t("step2.wait")
                  : state === "Created"
                    ? t("step2.ready")
                    : state === "Cancelled"
                      ? t("step2.cancelled")
                      : t("step2.locked")}
              </p>

              {created && state === "Created" && can.fund && (
                <div className="stack" style={{ gap: 8, marginTop: 8 }}>
                  <button type="button" className="btn big block" disabled={busy || !desk.data?.enabled} onClick={fund}>
                    {busy ? t("step2.busy") : t("step2.fund", { amt: fmt(deal!.total), sym: token.symbol })}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* step 3 — milestones, proof, response window */}
          <div className="check">
            <div className={`chip ${state === "Completed" ? "ok" : funded ? "warn" : "idle"}`}>{state === "Completed" ? <CheckIcon /> : 3}</div>
            <div className="check-body">
              <div className="check-top">
                <span className="check-title">{t("step3.title")}</span>
                <span className="check-value">
                  {deal && deal.milestones.length
                    ? t("step3.count", { a: deal.milestones.filter((m) => m.released).length, b: deal.milestones.length })
                    : "—"}
                </span>
              </div>
              <p className="check-detail">
                {funded && responseWindow !== undefined
                  ? t("step3.openDetail", { m: Number(responseWindow) / 60 })
                  : t("step3.wait")}
              </p>

              {funded && deal && deal.milestones.length > 0 && (
                <div className="stack" style={{ gap: 0, marginTop: 6 }}>
                  {deal.milestones.map((m, i) => {
                    const hasEvidence = m.evidence !== ZERO32;
                    const left = hasEvidence && responseWindow !== undefined ? Number(m.evidenceAt) + Number(responseWindow) - now : null;
                    const elapsed = left !== null && left <= 0;
                    return (
                      <div key={i} className="line" style={{ flexDirection: "column", alignItems: "stretch", gap: 6, padding: "10px 0" }}>
                        <div className="check-top">
                          <span className="check-title">
                            {m.released ? <CheckIcon /> : i + 1} {msLabel(i)}
                          </span>
                          <span className="check-value">
                            {fmt(m.amount)} {token.symbol}
                          </span>
                        </div>
                        <p className="check-detail">
                          {m.released
                            ? t("step3.releasedDetail", { d: dateFmt(m.deadline) })
                            : hasEvidence
                              ? t("step3.pendingDetail", { d: dateFmt(m.deadline), h: short(m.evidence) })
                              : t("step3.noProof", { d: dateFmt(m.deadline) })}
                          {!m.released && hasEvidence && !elapsed && left !== null && (
                            <> · {t("step3.countdown", { t: mmss(left) })}</>
                          )}
                          {!m.released && hasEvidence && elapsed && <> · {t("step3.windowClosed")}</>}
                        </p>

                        {!m.released && state === "Funded" && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                            {can.approve && (
                              <button type="button" className="btn small" disabled={busy || !desk.data?.enabled} onClick={() => approve(i)}>
                                {t("step3.approve")}
                              </button>
                            )}
                            {can.proof && (
                              <>
                                {!hasEvidence && (
                                  <button type="button" className="btn small secondary" disabled={busy || !desk.data?.enabled} onClick={() => fileEvidence(i)}>
                                    {t("step3.proof")}
                                  </button>
                                )}
                                {hasEvidence && (
                                  <button
                                    type="button"
                                    className="btn small secondary"
                                    disabled={busy || !elapsed || !desk.data?.enabled}
                                    onClick={() => claim(i)}
                                    title={elapsed ? "" : t("step3.claimHint")}
                                  >
                                    {t("step3.claim")}
                                  </button>
                                )}
                              </>
                            )}
                            {!hasEvidence && !can.proof && <span className="fine">{t("step3.waitProof")}</span>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* step 4 — settlement + dispute */}
          <div className="check">
            <div className={`chip ${settled ? "ok" : state === "Disputed" ? "warn" : "idle"}`}>
              {settled ? <CheckIcon /> : 4}
            </div>
            <div className="check-body">
              <div className="check-top">
                <span className="check-title">{t("step4.title")}</span>
                <span className="check-value">{t(stateKey)}</span>
              </div>
              <p className="check-detail">
                {state === "Completed" && deal
                  ? t("step4.completed", { amt: fmt(releasedSoFar), sym: token.symbol })
                  : state === "Refunded"
                    ? t("step4.refunded")
                    : state === "Cancelled"
                      ? t("step4.cancelled")
                      : state === "Disputed"
                        ? t("step4.disputed")
                        : t("step4.default")}
              </p>

              {state === "Funded" && can.dispute && (
                <div className="stack" style={{ gap: 8, marginTop: 8 }}>
                  <span className="fine">{t("step4.disputeLabel")}</span>
                  <input
                    className="field"
                    placeholder={t("step4.disputePh")}
                    value={disputeReason}
                    maxLength={140}
                    onChange={(e) => setDisputeReason(e.target.value)}
                  />
                  <button type="button" className="btn warn block" disabled={busy || !desk.data?.enabled} onClick={raiseDispute}>
                    {t("step4.disputeBtn")}
                  </button>
                </div>
              )}

              {state === "Disputed" && can.resolve && (
                <div className="stack" style={{ gap: 8, marginTop: 8 }}>
                  <span className="fine">{t("step4.resolveLabel")}</span>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {[100, 70, 50, 30, 0].map((p) => (
                      <button key={p} type="button" className="btn small secondary" disabled={busy || !desk.data?.enabled} onClick={() => resolve(p)}>
                        {p}/{100 - p}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {state === "Disputed" && !can.resolve && <p className="fine">{t("step4.arbiterOnly")}</p>}
            </div>
          </div>

          {error && (
            <div className="notice bad" role="alert">
              <strong>{t("err.title")}</strong>
              <span>{error}</span>
            </div>
          )}
          {notice && !error && (
            <div className="notice good" role="status">
              <div className="row-between">
                <strong>{notice}</strong>
                {txHash && hasExplorer && (
                  <a href={txUrl(txHash)} target="_blank" rel="noreferrer">
                    Explorer
                  </a>
                )}
              </div>
              {toppedUp && <span className="fine">{t("notice.topup")}</span>}
            </div>
          )}
        </section>
      </div>

      {/* ---------------- shared proof document ---------------- */}
      {created && (
        <section className="card stack" aria-label={t("doc.title")}>
          <div className="check-top" style={{ alignItems: "baseline" }}>
            <h2>{t("doc.title")}</h2>
            <span className="fine">{t("doc.sub")}</span>
          </div>
          <textarea
            className="field"
            rows={7}
            style={{ minHeight: 140, resize: "vertical", lineHeight: 1.5 }}
            value={evidenceText}
            onChange={(e) => setEvidenceText(e.target.value)}
          />
          <p className="fine mono">
            {t("doc.hash")}: {evidenceText ? docHash(evidenceText) : "—"}
          </p>
          <p className="fine">
            {t("doc.poNote")} <Link href="/po">{t("deal.po")}</Link>
          </p>
        </section>
      )}
    </main>
  );
}

