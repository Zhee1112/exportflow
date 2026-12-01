import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { createPublicClient, createWalletClient, http, isHex, parseSignature, parseUnits, type Address, type Hex } from "viem";
import { nonceManager, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { authorizationWindow, checkoutTypedData, erc20Abi, isAnvilAccount, localAnvil, aevumFork } from "@aevum-kit/aevum";
import { defaultNetwork, networkByChainId, type Network } from "@/lib/env";
import { explain } from "@/lib/errors";
import { DEMO_ARBITER, DEMO_SELLER, escrowAbi, MILESTONE_DEMO } from "@/lib/exportflow";
import { clientIp, overLimit } from "@/lib/ratelimit";

/**
 * The broker desk behind the lobby's demo mode. Every button on the lobby maps to one
 * action here, so a visitor can try the whole flow with **no wallet, no extension and
 * no testnet funds** — the desk signs with throwaway testnet keys kept in .env.local.
 *
 * This is the demo stand-in for the production shape: in production each party signs
 * with its own wallet and the broker operates a SessionPolicy-limited session key
 * (see /session). The on-chain calls are identical either way — same Escrow contract,
 * same rules, same events; only who holds the key changes.
 *
 * Safety rails (testnet demo only):
 *  1. Allowlist of seven Escrow calls — nothing else can be reached from this route.
 *  2. Amounts, deadlines and counterparties come from OUR constants and the chain,
 *     never from the request body (body only carries ids, indexes, a short reason, a percent).
 *  3. Every call is simulated first; a bad state costs nothing.
 *  4. State pre-checks mirror the contract, so users get words instead of reverts.
 *  5. Per-IP rate limit; anvil default keys are refused on non-local networks.
 */
export const runtime = "nodejs";

const ACTIONS = new Set(["create", "fund", "approve", "proof", "claim", "dispute", "resolve"]);
const INDEX_ACTIONS = new Set(["approve", "proof", "claim"]);
const LOCAL_CHAINS = new Set<number>([localAnvil.id, aevumFork.id]);
const isDev = process.env.NODE_ENV !== "production";

const isUint = (v: unknown): v is string => typeof v === "string" && /^\d{1,4}$/.test(v);
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** One throwaway key per demo persona, refused when it is a publicly known anvil key. */
function keyOf(envName: string, net: Network): PrivateKeyAccount | undefined {
  const raw = process.env[envName]?.trim();
  const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
  if (!raw || !isHex(key) || key.length !== 66) return undefined;
  const account = privateKeyToAccount(key, { nonceManager });
  if (isAnvilAccount(account.address) && !LOCAL_CHAINS.has(net.chain.id)) return undefined;
  return account;
}

function networkFor(chainId: unknown): Network | undefined {
  if (chainId === undefined || chainId === null || chainId === "") return defaultNetwork;
  return networkByChainId(Number(chainId));
}

/** GET /api/demo — desk availability plus the demo personas' addresses and balances. */
export async function GET(req: Request) {
  const net = networkFor(new URL(req.url).searchParams.get("chainId"));
  const buyer = net ? keyOf("RELAYER_PRIVATE_KEY", net) : undefined;
  const seller = net ? keyOf("RINA_PRIVATE_KEY", net) : undefined;
  const arbiter = net ? keyOf("ARBITER_PRIVATE_KEY", net) : undefined;

  let buyerBalance: string | null = null;
  let sellerBalance: string | null = null;
  if (buyer && seller && net?.escrow) {
    try {
      const client = createPublicClient({ chain: net.chain, transport: http() });
      const token = (await client.readContract({ address: net.escrow, abi: escrowAbi, functionName: "token" })) as Address;
      const [b, s] = await Promise.all([
        client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [buyer.address] }),
        client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [seller.address] }),
      ]);
      buyerBalance = String(b);
      sellerBalance = String(s);
    } catch {
      // Balances are decoration; the desk can still be on without them.
    }
  }

  return NextResponse.json({
    enabled: Boolean(buyer && seller && net?.escrow),
    buyer: buyer?.address ?? null,
    seller: seller?.address ?? null,
    arbiter: arbiter?.address ?? null,
    arbiterReady: Boolean(arbiter),
    buyerBalance,
    sellerBalance,
  });
}

export async function POST(req: Request) {
  if (overLimit(`ip:${clientIp(req)}`, 15)) return fail("Too many requests. Wait a minute.", 429);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail("Invalid JSON.");
  }

  const net = networkFor(body.chainId);
  if (!net?.escrow) return fail("The demo desk isn't configured for this network.", 503);

  const action = typeof body.action === "string" ? body.action : "";
  if (!ACTIONS.has(action)) return fail("Unknown demo action.");

  const buyer = keyOf("RELAYER_PRIVATE_KEY", net); // the demo buyer (and, in this setup, the relayer)
  const seller = keyOf("RINA_PRIVATE_KEY", net);
  const arbiter = keyOf("ARBITER_PRIVATE_KEY", net);
  if (!buyer || !seller) {
    return fail(
      isDev
        ? "Set RELAYER_PRIVATE_KEY (demo buyer) and RINA_PRIVATE_KEY (demo seller) in web/.env.local to enable the demo desk."
        : "The demo desk isn't available right now.",
      503,
    );
  }

  const escrowId = body.escrowId;
  if (action !== "create" && !(typeof escrowId === "string" && isHex(escrowId) && escrowId.length === 66)) {
    return fail("Malformed escrow id.");
  }
  if (INDEX_ACTIONS.has(action) && !isUint(body.index)) return fail("Malformed milestone index.");

  const transport = http();
  const client = createPublicClient({ chain: net.chain, transport });
  const send = (account: PrivateKeyAccount) => createWalletClient({ account, chain: net.chain, transport });
  const ZERO32 = ("0x" + "0".repeat(64)) as Hex;

  try {
    // ---- create: parties and amounts come from our demo constants, never the body ----
    if (action === "create") {
      const token = (await client.readContract({ address: net.escrow, abi: escrowAbi, functionName: "token" })) as Address;
      const decimals = Number(await client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }));
      const nowSec = Math.floor(Date.now() / 1000);
      const milestones = MILESTONE_DEMO.map((m) => ({
        amount: parseUnits(m.amount, decimals),
        deadline: BigInt(nowSec + Number(m.days) * 86_400),
      }));
      const id = `0x${randomBytes(32).toString("hex")}` as Hex;
      const call = { account: buyer, address: net.escrow, abi: escrowAbi, functionName: "create", args: [id, DEMO_SELLER, DEMO_ARBITER, milestones] };
      await client.simulateContract(call as never);
      const hash = await send(buyer).writeContract({ ...call, type: "legacy" } as never);
      return NextResponse.json({ hash, escrowId: id });
    }

    const deal = await client.readContract({ address: net.escrow, abi: escrowAbi, functionName: "dealOf", args: [escrowId as Hex] });
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    const buyerIsParty = deal.buyer.toLowerCase() === buyer.address.toLowerCase();
    const sellerIsParty = deal.seller.toLowerCase() === seller.address.toLowerCase();

    // ---- fund: EIP-3009 gasless (buyer signs off-chain; the desk submits) ----
    if (action === "fund") {
      if (deal.state !== 1) return fail("This deal isn't waiting for funding.", 409);
      if (!buyerIsParty) return fail("This deal's buyer isn't the demo buyer key.", 409);

      const token = (await client.readContract({ address: net.escrow, abi: escrowAbi, functionName: "token" })) as Address;
      const total = deal.total;
      let toppedUp = false;

      // Never let a visitor hit an empty wallet: the seller tops the buyer up from its
      // testnet stash first (funds circle between the two demo wallets forever).
      const balance = (await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [buyer.address] })) as bigint;
      if (balance < total) {
        const deficit = total - balance;
        const sellerBalance = (await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [seller.address] })) as bigint;
        if (sellerBalance < deficit) return fail("The demo wallets are short on testnet tokens — top them up from the faucet.", 409);
        const topUp = { account: seller, address: token, abi: erc20Abi, functionName: "transfer", args: [buyer.address, deficit] };
        await client.simulateContract(topUp as never);
        const topUpHash = await send(seller).writeContract({ ...topUp, type: "legacy" } as never);
        await client.waitForTransactionReceipt({ hash: topUpHash, timeout: 60_000 });
        toppedUp = true;
      }

      const nonce = (await client.readContract({
        address: net.escrow,
        abi: escrowAbi,
        functionName: "authorizationNonce",
        args: [escrowId as Hex],
      })) as Hex;
      const { validAfter, validBefore } = authorizationWindow(600);
      const signature = await buyer.signTypedData(
        checkoutTypedData(net.chain.id, token, { from: buyer.address, to: net.escrow, value: total, validAfter, validBefore, nonce }),
      );
      const { v, r, s, yParity } = parseSignature(signature);
      const vNum = v !== undefined ? Number(v) : 27 + (yParity ?? 0);
      const call = {
        account: buyer,
        address: net.escrow,
        abi: escrowAbi,
        functionName: "fundWithAuthorization",
        args: [escrowId as Hex, BigInt(validAfter), BigInt(validBefore), vNum, r, s],
      };
      await client.simulateContract(call as never);
      const hash = await send(buyer).writeContract({ ...call, type: "legacy" } as never);
      return NextResponse.json({ hash, toppedUp });
    }

    if (action === "approve") {
      if (deal.state !== 2) return fail("The deal isn't funded, so nothing can be released yet.", 409);
      const index = Number(body.index);
      const ms = deal.milestones[index];
      if (!ms) return fail("No such milestone.", 404);
      if (ms.released) return fail("That milestone is already released.", 409);
      const call = { account: buyer, address: net.escrow, abi: escrowAbi, functionName: "approveMilestone", args: [escrowId as Hex, BigInt(index)] };
      await client.simulateContract(call as never);
      const hash = await send(buyer).writeContract({ ...call, type: "legacy" } as never);
      return NextResponse.json({ hash });
    }

    if (action === "proof") {
      if (deal.state !== 2) return fail("The deal isn't funded, so the seller can't act yet.", 409);
      if (!sellerIsParty) return fail("This deal's seller isn't the demo seller key.", 409);
      const index = Number(body.index);
      const ms = deal.milestones[index];
      if (!ms) return fail("No such milestone.", 404);
      if (ms.released) return fail("That milestone is already released.", 409);
      if (ms.evidence !== ZERO32) return fail("Proof for that milestone is already filed.", 409);
      const evidence = body.evidence;
      if (!(typeof evidence === "string" && isHex(evidence) && evidence.length === 66 && evidence !== ZERO32)) {
        return fail("Malformed evidence hash.");
      }
      const call = { account: seller, address: net.escrow, abi: escrowAbi, functionName: "submitEvidence", args: [escrowId as Hex, BigInt(index), evidence] };
      await client.simulateContract(call as never);
      const hash = await send(seller).writeContract({ ...call, type: "legacy" } as never);
      return NextResponse.json({ hash });
    }

    if (action === "claim") {
      if (deal.state !== 2) return fail("The deal isn't funded, so the seller can't act yet.", 409);
      if (!sellerIsParty) return fail("This deal's seller isn't the demo seller key.", 409);
      const index = Number(body.index);
      const ms = deal.milestones[index];
      if (!ms) return fail("No such milestone.", 404);
      if (ms.released) return fail("That milestone is already released.", 409);
      if (ms.evidence === ZERO32) return fail("File proof first — a claim needs evidence on chain.", 409);
      const window = (await client.readContract({ address: net.escrow, abi: escrowAbi, functionName: "responseWindow" })) as bigint;
      if (nowSec < ms.evidenceAt + window) return fail("The buyer's response window is still open. Wait for it to pass.", 409);
      const call = { account: seller, address: net.escrow, abi: escrowAbi, functionName: "claimAfterDeadline", args: [escrowId as Hex, BigInt(index)] };
      await client.simulateContract(call as never);
      const hash = await send(seller).writeContract({ ...call, type: "legacy" } as never);
      return NextResponse.json({ hash });
    }

    // ---- dispute: buyer or seller freezes; the chosen role decides whose key signs ----
    if (action === "dispute") {
      if (deal.state !== 2) return fail("Only a funded deal can be disputed.", 409);
      const reason = String(body.reason ?? "").trim();
      if (reason.length < 1 || reason.length > 140) return fail("A dispute needs a reason of 1–140 characters.");
      const who = body.role === "seller" && sellerIsParty ? seller : buyerIsParty ? buyer : undefined;
      if (!who) return fail("The demo keys aren't parties to this deal.", 409);
      const call = { account: who, address: net.escrow, abi: escrowAbi, functionName: "raiseDispute", args: [escrowId as Hex, reason] };
      await client.simulateContract(call as never);
      const hash = await send(who).writeContract({ ...call, type: "legacy" } as never);
      return NextResponse.json({ hash });
    }

    // ---- resolve: only the arbiter key, only a disputed deal ----
    if (action === "resolve") {
      if (!arbiter) {
        return fail(isDev ? "Set ARBITER_PRIVATE_KEY in web/.env.local to enable dispute resolution." : "The arbiter isn't available right now.", 503);
      }
      if (deal.state !== 3) return fail("There is no dispute to resolve.", 409);
      if (deal.arbiter.toLowerCase() !== arbiter.address.toLowerCase()) return fail("This deal's arbiter isn't the demo arbiter key.", 409);
      const percent = Number(body.percent);
      if (!Number.isInteger(percent) || percent < 0 || percent > 100) return fail("The split must be a whole percent from 0 to 100.");
      const unreleased = deal.total - deal.totalReleased;
      const toSeller = (unreleased * BigInt(percent)) / 100n;
      const call = { account: arbiter, address: net.escrow, abi: escrowAbi, functionName: "resolveDispute", args: [escrowId as Hex, toSeller] };
      await client.simulateContract(call as never);
      const hash = await send(arbiter).writeContract({ ...call, type: "legacy" } as never);
      return NextResponse.json({ hash });
    }

    return fail("Unknown demo action.");
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/isn't waiting|isn't funded|No such milestone|already released|already filed|File proof|response window|No dispute|demo (buyer|seller|arbiter)|parties to/i.test(msg)) {
      return fail(msg, 409);
    }
    return fail(explain(e));
  }
}
