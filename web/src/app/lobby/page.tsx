"use client";

import { getLogsChunked, txUrl } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { motion, useReducedMotion } from "motion/react";
import { CountUp } from "@/components/CountUp";
import { formatUnits, getAbiItem, parseUnits, type Hash, type Hex } from "viem";
import { useConfig, usePublicClient, useReadContract } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { CheckIcon } from "@/components/Icons";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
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
  /** G. Activity log — newest first; every action and error lands here. */
  const [log, setLog] = useState<{ time: string; text: string; tone: "" | "good" | "bad" }[]>([]);
  /** Retry re-runs whichever action last failed, so "Try again" is never a dead end. */
  const retryRef = useRef<(() => void) | null>(null);

  function pushLog(text: string, tone: "" | "good" | "bad" = "") {
    const time = new Date().toLocaleTimeString("en-GB", { hour12: false });
    setLog((prev) => [{ time, text, tone }, ...prev].slice(0, 40));
  }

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
  const stateKey = `state.${state.toLowerCase()}` as StrKey;

  function fail(e: unknown) {
    const msg = explain(e);
    setError(msg);
    setPhase("error");
    setAutoStep(0);
    pushLog(msg, "bad");
  }

  /** 4. Transaction status, shown while an action runs: sending → pending → done. */
  const txState: "idle" | "sending" | "pending" | "done" | "error" =
    phase === "working" ? (txHash ? "pending" : "sending") : phase;

  async function wait(hash: Hash) {
    setTxHash(hash); // the tx is on its way — show "pending" while the chain confirms
    const receipt = await waitForTransactionReceipt(config, { hash, chainId: appChain.id });
    if (receipt.status !== "success") throw new Error("The transaction reverted on chain. Nothing changed.");
    dealQuery.refetch();
    desk.refetch();
    return receipt;
  }

  /** Every lobby button lands here: one allowlisted action on the broker desk. */
  async function demoPost(
    action: string,
    extra: Record<string, unknown> = {},
  ): Promise<{ hash: Hash; escrowId?: Hex; toppedUp?: boolean }> {
    setTxHash(null); // a stale hash from the previous action would fake "pending" status
    setToppedUp(false); // same for the top-up note from an earlier fund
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
    retryRef.current = () => void createDeal();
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
      pushLog(t("notice.created"), "good");
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  async function fund() {
    if (!dealId) return;
    retryRef.current = () => void fund();
    setError(null);
    setNotice(null);
    setToppedUp(false);
    setPhase("working");
    try {
      const data = await demoPost("fund", { escrowId: dealId });
      await wait(data.hash);
      setToppedUp(Boolean(data.toppedUp));
      setNotice(t("notice.funded"));
      pushLog(t("notice.funded"), "good");
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  async function approve(index: number) {
    if (!dealId) return;
    retryRef.current = () => void approve(index);
    setError(null);
    setPhase("working");
    try {
      const data = await demoPost("approve", { escrowId: dealId, index: String(index) });
      await wait(data.hash);
      setNotice(t("notice.approve", { n: index + 1 }));
      pushLog(t("notice.approve", { n: index + 1 }), "good");
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  /** Only keccak256 of the document ever leaves the browser. */
  async function fileEvidence(index: number) {
    if (!dealId) return;
    retryRef.current = () => void fileEvidence(index);
    setError(null);
    setPhase("working");
    try {
      const hash = docHash(evidenceText);
      const data = await demoPost("proof", { escrowId: dealId, index: String(index), evidence: hash });
      await wait(data.hash);
      setNotice(t("notice.proof", { n: index + 1, h: short(hash) }));
      pushLog(t("notice.proof", { n: index + 1, h: short(hash) }), "good");
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  async function claim(index: number) {
    if (!dealId) return;
    retryRef.current = () => void claim(index);
    setError(null);
    setPhase("working");
    try {
      const data = await demoPost("claim", { escrowId: dealId, index: String(index) });
      await wait(data.hash);
      setNotice(t("notice.claim", { n: index + 1 }));
      pushLog(t("notice.claim", { n: index + 1 }), "good");
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  async function raiseDispute() {
    if (!dealId) return;
    retryRef.current = () => void raiseDispute();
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
      pushLog(t("notice.dispute"), "bad");
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  async function resolve(toSellerPercent: number) {
    if (!dealId) return;
    retryRef.current = () => void resolve(toSellerPercent);
    setError(null);
    setPhase("working");
    try {
      const data = await demoPost("resolve", { escrowId: dealId, percent: String(toSellerPercent) });
      await wait(data.hash);
      setNotice(t("notice.resolve"));
      pushLog(t("notice.resolve"), "good");
      setPhase("done");
    } catch (e) {
      fail(e);
    }
  }

  /** The easy path: a fresh deal run end to end, one step at a time, so the timeline tells the story. */
  async function runFullDemo() {
    if (busy || !desk.data?.enabled) return;
    retryRef.current = () => void runFullDemo();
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
      pushLog(t("notice.created"), "good");
      setAutoStep(2);
      await nap();

      const fundedRes = await demoPost("fund", { escrowId: id });
      await wait(fundedRes.hash);
      setToppedUp(Boolean(fundedRes.toppedUp));
      setNotice(t("notice.funded"));
      pushLog(t("notice.funded"), "good");
      setAutoStep(3);
      await nap();

      const h0 = docHash(evidenceText);
      const proof0 = await demoPost("proof", { escrowId: id, index: "0", evidence: h0 });
      await wait(proof0.hash);
      setNotice(t("notice.proof", { n: 1, h: short(h0) }));
      pushLog(t("notice.proof", { n: 1, h: short(h0) }), "good");
      setAutoStep(4);
      await nap();

      const appr0 = await demoPost("approve", { escrowId: id, index: "0" });
      await wait(appr0.hash);
      setNotice(t("notice.approve", { n: 1 }));
      pushLog(t("notice.approve", { n: 1 }), "good");
      setAutoStep(5);
      await nap();

      const h1 = docHash(evidenceText);
      const proof1 = await demoPost("proof", { escrowId: id, index: "1", evidence: h1 });
      await wait(proof1.hash);
      setNotice(t("notice.proof", { n: 2, h: short(h1) }));
      pushLog(t("notice.proof", { n: 2, h: short(h1) }), "good");
      setAutoStep(6);
      await nap();

      const appr1 = await demoPost("approve", { escrowId: id, index: "1" });
      await wait(appr1.hash);
      setNotice(t("auto.done"));
      pushLog(t("auto.done"), "good");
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
  const dateFmt = (ts: bigint) => new Date(Number(ts) * 1000).toLocaleDateString("en-US", { day: "2-digit", month: "short" });
  const msLabel = (i: number) => (MS_KEYS[i] ? t(MS_KEYS[i]) : `${i + 1}`);

  // ---- F. allocation chart: one bar per milestone, green once released ----
  // Two plain <Bar>s with a shared stackId instead of <Cell>/shape: recharts 3.8
  // zeroes bar width when a bar carries children or a custom shape, while a plain
  // bar renders correctly. Exactly one of the two values is 0 per row, and zero-width
  // rectangles are dropped — so each row shows a single correctly-coloured segment.
  // Keyed on the milestone values (not the deal object): react-query hands back a new
  // deal reference on every poll, and a fresh data array restarts the bar animation
  // from width 0 — the chart would flicker at zero on every refetch.
  const allocKey = (deal?.milestones ?? []).map((m) => `${m.amount}:${m.released}`).join("|");
  const alloc = useMemo(() => {
    const rows = allocKey ? allocKey.split("|") : [];
    return rows.map((row, i) => {
      const [amountRaw, releasedRaw] = row.split(":");
      const amount = Number(formatUnits(BigInt(amountRaw), token.decimals));
      const released = releasedRaw === "true";
      return {
        name: `${t("act.matrixState")} ${i + 1}`,
        amount,
        released,
        releasedAmt: released ? amount : 0,
        lockedAmt: released ? 0 : amount,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- allocKey already encodes deal milestones; token/t are used by value
  }, [allocKey, token.decimals, t]);
  const allocConfig: ChartConfig = {
    releasedAmt: { label: t("tl.released"), color: "var(--chart-4)" },
    lockedAmt: { label: t("deal.escrow"), color: "var(--chart-1)" },
  };

  // ---- C. balance panel: three numbers that count up when the chain confirms ----
  const fmtAmt = (raw: string | null | undefined): number => {
    if (!raw) return 0;
    try {
      return Number(formatUnits(BigInt(raw), token.decimals));
    } catch {
      return 0;
    }
  };
  const buyerBal = fmtAmt(desk.data?.buyerBalance);
  const sellerBal = fmtAmt(desk.data?.sellerBalance);
  const escrowHeld = funded && deal ? Number(formatUnits(deal.total - releasedSoFar, token.decimals)) : 0;
  const flowFrozen = state === "Disputed";
  const flowMoving = phase === "working";

  // ---- D. five-node timeline: created → funded → proof → released → completed ----
  const anyProof = Boolean(deal?.milestones.some((m) => m.evidence !== ZERO32));
  const nodes = [
    { key: "tl.created" as StrKey, done: created, at: created && deal ? dateFmt(deal.createdAt) : "" },
    { key: "tl.funded" as StrKey, done: funded, at: funded && deal ? `${fmt(deal.total)} ${token.symbol}` : "" },
    { key: "tl.proof" as StrKey, done: anyProof, at: "" },
    { key: "tl.released" as StrKey, done: releasedSoFar > 0n, at: releasedSoFar > 0n ? `${fmt(releasedSoFar)} ${token.symbol}` : "" },
    { key: "tl.completed" as StrKey, done: state === "Completed", at: state === "Completed" ? `${fmt(releasedSoFar)} ${token.symbol}` : "" },
  ];
  const activeIdx = nodes.findIndex((n) => !n.done);

  // ---- E. matrix: 7 deal states × 3 roles, current row highlighted ----
  const mx = (v: StrKey) => t(v);
  const matrix: { state: EscrowState; cells: StrKey[][] }[] = [
    { state: "None", cells: [["mx.create"], ["mx.none"], ["mx.create"]] },
    { state: "Created", cells: [["mx.fund"], ["mx.none"], ["mx.fund"]] },
    { state: "Funded", cells: [["mx.approve", "mx.dispute"], ["mx.proof", "mx.claim"], ["mx.all"]] },
    { state: "Disputed", cells: [["mx.watch"], ["mx.watch"], ["mx.resolve"]] },
    { state: "Completed", cells: [["mx.watch"], ["mx.watch"], ["mx.watch"]] },
    { state: "Refunded", cells: [["mx.watch"], ["mx.watch"], ["mx.watch"]] },
    { state: "Cancelled", cells: [["mx.none"], ["mx.none"], ["mx.none"]] },
  ];

  // ---- the next milestone that still needs action (drives the primary button) ----
  const nextMsIdx = deal ? deal.milestones.findIndex((m) => !m.released) : -1;
  const nextMs = nextMsIdx >= 0 && deal ? deal.milestones[nextMsIdx] : null;
  const nextHasEvidence = Boolean(nextMs && nextMs.evidence !== ZERO32);
  const nextElapsed =
    nextMs && nextHasEvidence && responseWindow !== undefined
      ? Number(nextMs.evidenceAt) + Number(responseWindow) - now <= 0
      : false;

  // ---- Response-window countdown for the first unreleased stage with proof ----
  // Only while the deal is live: after a dispute resolves the flags may stay unset,
  // but there is no window left to wait for.
  const pendingMs = state === "Funded" ? deal?.milestones.find((m) => !m.released && m.evidence !== ZERO32) : undefined;
  const rwLeft =
    pendingMs && responseWindow !== undefined ? Number(pendingMs.evidenceAt) + Number(responseWindow) - now : null;
  const rwTotal = responseWindow !== undefined ? Number(responseWindow) : 600;
  const rwExpired = rwLeft !== null && rwLeft <= 0;
  const rwSoon = rwLeft !== null && rwLeft > 0 && rwLeft < 60;
  const rwPct = rwLeft !== null ? Math.max(0, Math.min(100, (rwLeft / rwTotal) * 100)) : 0;

  /** Plain-language "why" line under the action heading. */
  const actWhy = !created
    ? t("step1.detailNew")
    : state === "Created"
      ? t("step2.ready")
      : state === "Funded"
        ? pendingMs
          ? anyProof && !rwExpired
            ? t("act.waitBuyer")
            : t("act.ready")
          : t("act.waitSeller")
        : state === "Disputed"
          ? t("step4.disputed")
          : state === "Completed"
            ? t("step4.completed", { amt: fmt(releasedSoFar), sym: token.symbol })
            : state === "Refunded"
              ? t("step4.refunded")
              : t("step4.cancelled");

  /** motion: honour prefers-reduced-motion for the entrance animations (CountUp does its own). */
  const reduceMotion = useReducedMotion();

  return (
    <main className="shell">
      {/* Entrance: header settles in first, the deal bar follows — one gentle pass
          on load only (no re-trigger on polling refetches). */}
      <motion.div
        className="page-head"
        initial={reduceMotion ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: "easeOut" }}
      >
        <div>
          <p className="eyebrow">{t("page.eyebrow")}</p>
          <h1>{t("page.h1")}</h1>
          <p className="lede">{t("page.lede")}</p>
        </div>
        <span className="badge-demo">{t("page.badge")}</span>
      </motion.div>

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

      {/* ---------------- A. deal bar ---------------- */}
      <motion.div
        className="deal-bar"
        initial={reduceMotion ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, delay: 0.08, ease: "easeOut" }}
      >
        <span className={`status-pill ${STATE_TONE[state]}`}>{t(stateKey)}</span>
        <span className="deal-bar-id">{dealId ? dealLabel(dealId) : t("deal.empty")}</span>
        <div className="deal-bar-end">
          <span className="fine">{desk.data?.enabled ? t("desk.ready") : t("desk.off")}</span>
          {txHash && hasExplorer && (
            <a className="fine" href={txUrl(txHash)} target="_blank" rel="noreferrer">
              {short(txHash)} ↗
            </a>
          )}
        </div>
      </motion.div>

      {/* ---------------- B. viewing role ---------------- */}
      <section className="card stack" aria-label={t("roles.title")}>
        <div className="check-top" style={{ alignItems: "baseline" }}>
          <h2>{t("roles.title")}</h2>
          <span className="fine">{t("roles.note")}</span>
        </div>
        <div className="roles-seg" role="radiogroup" aria-label={t("roles.title")}>
          {ROLES.map((r) => (
            <button
              key={r.id}
              type="button"
              role="radio"
              className="role-seg"
              aria-checked={role === r.id}
              onClick={() => pickRole(r.id)}
            >
              <span className="role-seg-name">
                {r.id === "buyer" ? "Budi" : r.id === "seller" ? "Rina" : "Duta"}
                <span className="tag">{role === r.id ? t("roles.tagOn") : t("roles.tagView")}</span>
              </span>
              <span className="role-seg-role">{t(r.titleKey)} · {t(r.blurbKey)}</span>
            </button>
          ))}
        </div>
      </section>

      {/* ---------------- C. balance panel ---------------- */}
      <section className="card stack" aria-label={t("flow.title")}>
        <div className="check-top" style={{ alignItems: "baseline" }}>
          <h2>{t("flow.title")}</h2>
          <span className="fine">{t("flow.note")}</span>
        </div>
        <div className={`flow${flowMoving ? " moving" : ""}`} aria-live="polite">
          <div className="flow-node">
            <span className="flow-label">{t("flow.buyer")}</span>
            <span className="flow-amt num"><CountUp value={buyerBal} /></span>
            <span className="flow-sub">{token.symbol}</span>
          </div>
          <div className="flow-arrow" aria-hidden="true"><span className="flow-dot" /></div>
          <div className={`flow-node escrow${flowFrozen ? " frozen" : ""}`}>
            <span className="flow-label">{t("flow.escrow")}</span>
            <span className="flow-amt num">
              {flowFrozen ? t("flow.frozen") : escrowHeld > 0 ? <CountUp value={escrowHeld} /> : t("flow.empty")}
            </span>
            <span className="flow-sub">{flowFrozen ? t("state.disputed") : `${token.symbol} · ${t("flow.locked")}`}</span>
          </div>
          <div className="flow-arrow" aria-hidden="true"><span className="flow-dot" /></div>
          <div className="flow-node">
            <span className="flow-label">{t("flow.seller")}</span>
            <span className="flow-amt good num"><CountUp value={sellerBal} /></span>
            <span className="flow-sub">{token.symbol}</span>
          </div>
        </div>
      </section>

      {/* ---------------- D. five-node timeline ---------------- */}
      <section className="card stack" aria-label={t("timeline.title")}>
        <div className="check-top" style={{ alignItems: "baseline" }}>
          <h2>{t("timeline.title")}</h2>
          <span className="fine">{t("step3.count", { a: deal?.milestones.filter((m) => m.released).length ?? 0, b: deal?.milestones.length ?? 0 })}</span>
        </div>
        <ol className="tl5">
          {nodes.map((n, i) => (
            <li key={n.key} className={`tl5-node${n.done ? " done" : i === activeIdx ? " active" : ""}`} aria-current={i === activeIdx ? "step" : undefined}>
              <span className="tl5-dot" aria-hidden="true">{n.done ? <CheckIcon /> : i + 1}</span>
              <span className="tl5-label">{t(n.key)}</span>
              {n.at && <span className="tl5-time">{n.at}</span>}
            </li>
          ))}
        </ol>
        {deal && deal.milestones.length > 0 && (
          <div className="stage-pills">
            {deal.milestones.map((m, i) => (
              <span key={i} className={`stage-pill${m.released ? " done" : m.evidence !== ZERO32 ? " active" : ""}`}>
                {m.released ? <CheckIcon /> : <span className="mono">{i + 1}</span>}
                {msLabel(i)}
                <span className="mono">{fmt(m.amount)}</span>
              </span>
            ))}
          </div>
        )}
      </section>

      {/* ---------------- E. action card: what happens now + who can act ---------------- */}
      <section className="card" aria-label={t("act.title")}>
        <div className="act-grid">
          <div className="act-main">
            <h2 className="act-h">{t("act.title")}</h2>
            <p className="act-why">{actWhy}</p>

            {/* what will be created, before it exists */}
            {!created && (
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
            )}

            {/* primary action — the one click that moves the deal forward */}
            {!created && can.create && (
              <div className="stack" style={{ gap: 8 }}>
                <button type="button" className="btn big" disabled={busy || !desk.data?.enabled || !escrowAddress} onClick={createDeal}>
                  {busy ? t("step1.creating") : t("step1.create")}
                </button>
                <p className="fine">{t("step1.note")}</p>
              </div>
            )}
            {!created && !can.create && <p className="fine">{t("step1.roleNote")}</p>}

            {created && state === "Created" && can.fund && (
              <div className="stack" style={{ gap: 8 }}>
                <button type="button" className="btn big" disabled={busy || !desk.data?.enabled} onClick={fund}>
                  {busy ? t("step2.busy") : t("step2.fund", { amt: fmt(deal!.total), sym: token.symbol })}
                </button>
                <p className="fine">{t("step2.ready")}</p>
              </div>
            )}
            {created && state === "Created" && !can.fund && <p className="fine">{t("act.waitFund")}</p>}

            {created && state === "Funded" && nextMs && !nextHasEvidence && can.proof && (
              <button type="button" className="btn big" disabled={busy || !desk.data?.enabled} onClick={() => fileEvidence(nextMsIdx)}>
                {t("step3.proof")}
              </button>
            )}
            {created && state === "Funded" && nextMs && !nextHasEvidence && !can.proof && (
              <p className="fine">{t("act.waitSeller")}</p>
            )}

            {created && state === "Funded" && nextMs && nextHasEvidence && can.approve && (
              <div className="stack" style={{ gap: 8 }}>
                <button type="button" className="btn big" disabled={busy || !desk.data?.enabled} onClick={() => approve(nextMsIdx)}>
                  {t("step3.approve")}
                </button>
                {nextElapsed && can.claim && (
                  <button type="button" className="btn small secondary" disabled={busy || !desk.data?.enabled} onClick={() => claim(nextMsIdx)}>
                    {t("step3.claim")}
                  </button>
                )}
              </div>
            )}
            {created && state === "Funded" && nextMs && nextHasEvidence && !can.approve && can.claim && (
              <div className="stack" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn big"
                  disabled={busy || !nextElapsed || !desk.data?.enabled}
                  onClick={() => claim(nextMsIdx)}
                  title={nextElapsed ? "" : t("step3.claimHint")}
                >
                  {t("step3.claim")}
                </button>
                <p className="fine">{nextElapsed ? t("step3.windowClosed") : t("act.waitBuyer")}</p>
              </div>
            )}

            {/* dispute / resolve — the safety valve, in plain sight */}
            {state === "Funded" && can.dispute && (
              <div className="stack" style={{ gap: 8 }}>
                <span className="fine">{t("step4.disputeLabel")}</span>
                <input
                  className="field"
                  placeholder={t("step4.disputePh")}
                  value={disputeReason}
                  maxLength={140}
                  onChange={(e) => setDisputeReason(e.target.value)}
                />
                <button type="button" className="btn warn" disabled={busy || !desk.data?.enabled} onClick={raiseDispute}>
                  {t("step4.disputeBtn")}
                </button>
              </div>
            )}
            {state === "Disputed" && can.resolve && (
              <div className="stack" style={{ gap: 8 }}>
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

            {/* transaction status: sending → pending → confirmed / failed + retry */}
            {txState !== "idle" && (
              <div
                className={`txstate ${txState === "sending" || txState === "pending" ? "working" : txState === "done" ? "good" : "bad"}`}
                role={txState === "error" ? "alert" : "status"}
              >
                {(txState === "sending" || txState === "pending") && <span className="spin" aria-hidden="true" />}
                <span>
                  {txState === "sending" && t("tx.sending")}
                  {txState === "pending" && t("tx.pending")}
                  {txState === "done" && (notice ?? t("tx.success"))}
                  {txState === "error" && error}
                </span>
                {txState === "done" && txHash && hasExplorer && (
                  <a className="fine" href={txUrl(txHash)} target="_blank" rel="noreferrer">
                    {short(txHash)} ↗
                  </a>
                )}
                {txState === "done" && toppedUp && <span className="fine">{t("notice.topup")}</span>}
                {txState === "error" && (
                  <button type="button" className="btn small secondary" onClick={() => retryRef.current?.()}>
                    {t("tx.retry")}
                  </button>
                )}
              </div>
            )}

            {/* response-window countdown */}
            {rwLeft !== null && pendingMs && (
              <div className={`rw${rwExpired ? " expired" : rwSoon ? " soon" : ""}`}>
                <div className="rw-top">
                  <span className="rw-name">{t("cd.label")}</span>
                  <span className="rw-clock">
                    {rwExpired ? t("cd.expired") : `${mmss(Math.max(0, rwLeft))}${rwSoon ? ` · ${t("cd.soon")}` : ""}`}
                  </span>
                </div>
                <span className="rw-track" aria-hidden="true">
                  <span className="rw-fill" style={{ width: `${rwPct}%` }} />
                </span>
              </div>
            )}
          </div>

          {/* who can act, per stage */}
          <div>
            <p className="fine" style={{ marginBottom: 8 }}>
              {t("act.matrix")}
            </p>
            <table className="matrix">
              <thead>
                <tr>
                  <th scope="col">{t("act.matrixState")}</th>
                  <th scope="col">{t("roles.buyer")}</th>
                  <th scope="col">{t("roles.seller")}</th>
                  <th scope="col">{t("roles.broker")}</th>
                </tr>
              </thead>
              <tbody>
                {matrix.map((row) => (
                  <tr key={row.state} className={row.state === state ? "current" : undefined}>
                    <th scope="row">{t(`state.${row.state.toLowerCase()}` as StrKey)}</th>
                    {row.cells.map((cell, ci) => (
                      <td key={ci}>{cell.map(mx).join(" · ")}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* ---------------- F. details: parties, money, milestones, evidence ---------------- */}
      <section className="card stack" aria-label={t("deal.title")}>
        <div className="check-top" style={{ alignItems: "baseline" }}>
          <h2>{t("deal.title")}</h2>
          <span className="mono" style={{ color: "var(--text-muted)" }}>
            {dealId ? dealLabel(dealId) : "—"}
          </span>
        </div>

        {created && deal ? (
          <>
            <p className="fine">
              {t("step1.detailDone", {
                a: short(deal.buyer),
                b: short(deal.seller),
                n: deal.milestones.length,
                c: short(deal.arbiter),
              })}
            </p>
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

            {/* Allocation: one bar per milestone — green once released, blue while locked. */}
            {alloc.length > 0 && (
              <div className="stack" style={{ gap: 6 }}>
                <span className="fine">{t("deal.alloc")}</span>
                <ChartContainer config={allocConfig} className="h-[110px] w-full">
                  <BarChart data={alloc} layout="vertical" margin={{ top: 0, right: 48, bottom: 0, left: 0 }}>
                    <CartesianGrid horizontal={false} stroke="var(--line)" strokeDasharray="2 4" />
                    {/* No `hide` on the value axis: recharts 3.8 collapses the X scale to
                        zero width when it is hidden. Keep it present but unstyled instead. */}
                    <XAxis
                      type="number"
                      domain={[0, "dataMax"]}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fontSize: 10, fill: "var(--text-faint)" }}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      tickLine={false}
                      axisLine={false}
                      width={64}
                      tick={{ fontSize: 11, fill: "var(--text-faint)" }}
                    />
                    <ChartTooltip
                      cursor={{ fill: "var(--surface-2)" }}
                      content={
                        <ChartTooltipContent
                          formatter={(v) => `${v} ${token.symbol}`}
                          labelFormatter={(l) => String(l)}
                        />
                      }
                    />
                    {/* Recharts' own bar animation is disabled: with a stacked bar it
                        renders width 0 (the rectangle never enters the DOM) in
                        recharts 3.8. Entrance polish comes from motion.dev instead. */}
                    <Bar
                      dataKey="releasedAmt"
                      name={t("tl.released")}
                      stackId="alloc"
                      fill="var(--chart-4)"
                      radius={[0, 4, 4, 0]}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="lockedAmt"
                      name={t("deal.escrow")}
                      stackId="alloc"
                      fill="var(--chart-1)"
                      radius={[0, 4, 4, 0]}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ChartContainer>
              </div>
            )}

            <div className="lines">
              {deal.milestones.map((m, i) => {
                const hasEvidence = m.evidence !== ZERO32;
                return (
                  <div key={i} className="line" style={{ flexDirection: "column", alignItems: "stretch", gap: 4, padding: "10px 0" }}>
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
                    </p>
                  </div>
                );
              })}
            </div>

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
          </>
        ) : (
          <div
            className="notice"
            role="status"
            style={{ borderColor: "var(--line-info)", background: "var(--surface-info)", color: "var(--accent-text)" }}
          >
            <strong>{discovery.isFetching ? t("deal.finding") : t("deal.empty")}</strong>
            <span>{t("deal.emptyNote")}</span>
          </div>
        )}
      </section>

      {/* ---------------- G. activity log ---------------- */}
      <section className="card stack" aria-label={t("log.title")}>
        <div className="check-top" style={{ alignItems: "baseline" }}>
          <h2>{t("log.title")}</h2>
          <span className="fine">{log.length > 0 ? `${log.length}` : ""}</span>
        </div>
        {log.length === 0 ? (
          <p className="fine">{t("log.empty")}</p>
        ) : (
          <ul className="log-list">
            {log.map((entry, i) => (
              <li key={`${entry.time}-${i}`} className={`log-item ${entry.tone}`}>
                <span className="log-time">{entry.time}</span>
                <span className="log-text">{entry.text}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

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

      {/* ---------------- H. bottom bar: run + restart ---------------- */}
      <div className="lobby-bar">
        <button
          type="button"
          className="btn big"
          disabled={busy || !desk.data?.enabled}
          onClick={runFullDemo}
        >
          <svg className="play" width="11" height="13" viewBox="0 0 11 13" aria-hidden="true">
            <path d="M0 0v13l11-6.5z" fill="currentColor" />
          </svg>
          {t("auto.btn")}
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={startNew}>
          {t("deal.startNew")}
        </button>
        <span className="fine">
          {autoStep > 0 ? t("auto.running", { n: autoStep, label: t(AUTO_KEYS[autoStep - 1]) }) : t("auto.note")}
        </span>
      </div>
    </main>
  );
}

