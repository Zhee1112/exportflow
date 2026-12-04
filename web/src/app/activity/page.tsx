"use client";

import { txUrl } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { formatUnits, getAbiItem, type AbiEvent, type Address, type PublicClient } from "viem";
import { usePublicClient } from "wagmi";
import { useToken } from "@/components/useToken";
import { escrowAbi } from "@/lib/exportflow";
import { useNetwork } from "@/lib/network";
import { short } from "@/lib/order";

/** Every Escrow.sol event, matched in one eth_getLogs pass per chunk (OR on topic0). */
const EVENT_NAMES = [
  "Created",
  "Funded",
  "EvidenceFiled",
  "MilestoneReleased",
  "Refunded",
  "DisputeRaised",
  "DisputeResolved",
  "Cancelled",
] as const;
const ESCROW_EVENTS: AbiEvent[] = EVENT_NAMES.map((name) => getAbiItem({ abi: escrowAbi, name }));

const EVENT_LABEL: Record<string, string> = {
  Created: "Deal created",
  Funded: "Funds locked",
  EvidenceFiled: "Proof filed",
  MilestoneReleased: "Milestone released",
  Refunded: "Refunded",
  DisputeRaised: "Dispute raised",
  DisputeResolved: "Dispute resolved",
  Cancelled: "Deal cancelled",
};

interface EscrowLog {
  transactionHash?: `0x${string}`;
  logIndex?: number;
  blockNumber: bigint | null;
  eventName?: string;
  args?: Record<string, unknown>;
}

/** One line of human-readable detail per event type. */
function detailOf(l: EscrowLog, decimals: number, symbol: string): string {
  const a = l.args ?? {};
  const fmt = (v: unknown) => (typeof v === "bigint" ? `${formatUnits(v, decimals)} ${symbol}` : "—");
  switch (l.eventName) {
    case "Created":
      return `${fmt(a.total)} · ${short(String(a.buyer))} → ${short(String(a.seller))}`;
    case "Funded":
      return fmt(a.total);
    case "EvidenceFiled":
      return `milestone #${String(a.index)} · ${short(String(a.evidence))}`;
    case "MilestoneReleased":
      return `${fmt(a.amount)}${a.byBuyer ? " · released by buyer" : ""}`;
    case "Refunded":
      return fmt(a.amount);
    case "DisputeRaised":
      return `${short(String(a.by))} · ${String(a.reason ?? "")}`;
    case "DisputeResolved":
      return `seller ${fmt(a.toSeller)} · buyer ${fmt(a.toBuyer)}`;
    case "Cancelled":
      return "deal cancelled";
    default:
      return "—";
  }
}

const CHUNK = 1_000n; // Aevum rejects eth_getLogs over wider ranges.
const CONCURRENCY = 8; // measured: ~17s for the full ~950-chunk history, 0 errors.

async function fetchRange(
  client: PublicClient,
  address: Address,
  events: AbiEvent[],
  fromBlock: bigint,
  toBlock: bigint,
): Promise<EscrowLog[]> {
  const get = () => client.getLogs({ address, events, fromBlock, toBlock }) as Promise<EscrowLog[]>;
  try {
    return await get();
  } catch {
    // One retry per chunk: the public RPC hiccups occasionally.
    await new Promise((r) => setTimeout(r, 300));
    return await get();
  }
}

/** Same ≤1,000-block chunks as getLogsChunked, run 8-wide — full history stays interactive. */
async function scanEscrowLogs(
  client: PublicClient,
  {
    address,
    events,
    fromBlock,
    toBlock,
    onProgress,
  }: { address: Address; events: AbiEvent[]; fromBlock: bigint; toBlock: bigint; onProgress: (done: bigint, total: bigint) => void },
): Promise<EscrowLog[]> {
  const total = toBlock - fromBlock + 1n;
  const out: EscrowLog[] = [];
  let next = fromBlock;
  while (next <= toBlock) {
    const wave: Promise<EscrowLog[]>[] = [];
    for (let i = 0; i < CONCURRENCY; i++) {
      const start = next + BigInt(i) * CHUNK;
      if (start > toBlock) break;
      const stop = start + CHUNK - 1n > toBlock ? toBlock : start + CHUNK - 1n;
      wave.push(fetchRange(client, address, events, start, stop));
    }
    const settled = await Promise.all(wave);
    for (const logs of settled) out.push(...logs);
    next += BigInt(wave.length) * CHUNK;
    onProgress(next - fromBlock, total);
  }
  return out;
}

const WINDOWS = [
  { key: "deploy", label: "Since deploy", blocks: null },
  { key: "20k", label: "Last 20k blocks", blocks: 20_000n },
  { key: "1k", label: "Last 1k blocks", blocks: 1_000n },
] as const;
type WinKey = (typeof WINDOWS)[number]["key"];

export default function ActivityPage() {
  const { net } = useNetwork();
  const appChain = net.chain;
  const escrowAddress = net.escrow;
  const deployBlock = net.deployBlock;
  const hasExplorer = net.hasExplorer;
  const client = usePublicClient({ chainId: appChain.id }) as PublicClient | undefined;
  const token = useToken();
  const [win, setWin] = useState<WinKey>("deploy");
  const [progress, setProgress] = useState(0);

  const logs = useQuery({
    queryKey: ["escrow-logs", appChain.id, escrowAddress, win],
    enabled: Boolean(client && escrowAddress),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const head = await client!.getBlockNumber();
      const w = WINDOWS.find((x) => x.key === win)!;
      let from: bigint;
      if (w.blocks === null) {
        from = deployBlock ?? (head > 20_000n ? head - 20_000n : 0n);
      } else {
        from = head > w.blocks ? head - w.blocks + 1n : 0n;
        if (deployBlock !== undefined && deployBlock > from) from = deployBlock;
      }
      setProgress(0);
      const items = await scanEscrowLogs(client!, {
        address: escrowAddress!,
        events: ESCROW_EVENTS,
        fromBlock: from,
        toBlock: head,
        onProgress: (done, total) => setProgress(total ? Number((done * 100n) / total) : 100),
      });
      items.sort(
        (a, b) => Number((b.blockNumber ?? 0n) - (a.blockNumber ?? 0n)) || (b.logIndex ?? 0) - (a.logIndex ?? 0),
      );
      return { from, head, items };
    },
  });

  const items = logs.data?.items ?? [];
  const deals = new Set(items.map((l) => String(l.args?.escrowId ?? ""))).size;

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">On-chain evidence</p>
          <h1>Escrow activity</h1>
          <p className="lede">
            Every <code>Escrow</code> event on {appChain.name}: deal created, funds locked, proof filed, milestone released, dispute
            resolved — read from the chain in 1,000-block chunks.
          </p>
        </div>
        {logs.data && !logs.isFetching && (
          <div className="score">
            <span className="score-num">{items.length}</span>
            <span className="fine">
              events · {deals} deal{deals === 1 ? "" : "s"}
            </span>
          </div>
        )}
      </div>

      {!escrowAddress ? (
        <div className="card empty">
          No Escrow configured for {net.label}. Set <code>NEXT_PUBLIC_ESCROW_{net.key.toUpperCase()}</code> in{" "}
          <code>web/.env.local</code>.
        </div>
      ) : (
        <section className="card flush">
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 10,
              alignItems: "center",
              padding: "16px 20px",
              borderBottom: "1px solid var(--line)",
            }}
          >
            {WINDOWS.map((w) => (
              <button
                key={w.key}
                type="button"
                className={`btn small ${win === w.key ? "" : "secondary"}`}
                aria-pressed={win === w.key}
                onClick={() => setWin(w.key)}
              >
                {w.label}
              </button>
            ))}
            <span className="fine" style={{ marginLeft: "auto" }}>
              Escrow {short(escrowAddress)}
            </span>
          </div>

          {logs.isFetching && (
            <div style={{ padding: "16px 20px" }} aria-live="polite">
              <div className="progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                <span style={{ width: `${progress}%` }} />
              </div>
              <p className="fine" style={{ marginTop: 8 }}>
                Scanning in 1,000-block chunks, 8 in parallel… {progress}%
              </p>
            </div>
          )}

          {logs.error && <p className="empty">Couldn&apos;t read events: {(logs.error as Error).message}</p>}

          {logs.data && items.length === 0 && !logs.isFetching && (
            <p className="empty">
              No escrow events in blocks {logs.data.from.toString()}–{logs.data.head.toString()}.{" "}
              <Link href="/lobby">Run the deal in the Lobby</Link>.
            </p>
          )}

          {logs.data && items.length > 0 && !logs.isFetching && (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Deal</th>
                    <th>Detail</th>
                    <th className="right">Block</th>
                    <th>Link</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((l) => (
                    <tr key={`${l.transactionHash}-${l.logIndex}`}>
                      <td>{EVENT_LABEL[l.eventName ?? ""] ?? l.eventName ?? "—"}</td>
                      <td className="mono">{l.args?.escrowId ? short(String(l.args.escrowId)) : "—"}</td>
                      <td>{detailOf(l, token.decimals, token.symbol)}</td>
                      <td className="right num">{l.blockNumber?.toString()}</td>
                      <td>
                        {hasExplorer && l.transactionHash && (
                          <a href={txUrl(l.transactionHash)} target="_blank" rel="noreferrer">
                            Tx
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
