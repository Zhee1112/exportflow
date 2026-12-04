"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

/**
 * Tiny two-language layer (English / Bahasa Indonesia) — no i18n library needed for a
 * demo this size. One flat dictionary per language keeps every translatable string in
 * one reviewable place; `t()` fails loudly in type-check if a key is missing anywhere.
 *
 * Copy rules (kept deliberately boring): sentence case, plain verbs, no marketing words.
 * Every status is written as text, never color alone (WCAG 1.4.1).
 */
export type Lang = "en" | "id";
const STORAGE_KEY = "exportflow.lang";

const en = {
  // ---- header / nav ----
  "nav.setup": "Home",
  "nav.lobby": "Lobby",
  "nav.activity": "Activity",
  "nav.docs": "Docs",
  "nav.lang": "Language",

  // ---- deal states (status pills) ----
  "state.none": "Not created",
  "state.created": "Waiting for funding",
  "state.funded": "In progress",
  "state.disputed": "Disputed",
  "state.completed": "Completed",
  "state.refunded": "Refunded",
  "state.cancelled": "Cancelled",

  // ---- page head ----
  "page.eyebrow": "ExportFlow · Lobby",
  "page.h1": "Watch the deal, step by step",
  "page.lede":
    "Buyer, seller and broker share one timeline. Funds move only when a milestone is approved, when proof passes the response window, or when the arbiter decides.",
  "page.badge": "Demo · testnet",
  "timeline.title": "Timeline",

  // ---- role switcher ----
  "roles.title": "Viewing as",
  "roles.note":
    "Demo view — switching changes which buttons appear, never the chain. In production each party signs with its own wallet and the broker runs these calls under a limited session key.",
  "roles.buyer": "Buyer",
  "roles.buyerBlurb": "Creates the deal, locks the funds, approves each milestone, can raise a dispute.",
  "roles.seller": "Seller",
  "roles.sellerBlurb": "Files shipping proof and claims payment after the response window.",
  "roles.broker": "Broker",
  "roles.brokerBlurb": "Runs every step of the desk, including the arbiter's decision.",
  "roles.arbiter": "Arbiter",
  "roles.tagOn": "on air",
  "roles.tagView": "view",

  // ---- one-click auto run ----
  "auto.btn": "Run the whole deal",
  "auto.note": "No wallet or funds needed — the broker executes every call with testnet keys.",
  "auto.running": "Step {n} of 6 — {label}",
  "auto.done": "The deal ran end to end: created, locked, proved and released — all on Aevum testnet.",
  "auto.create": "creating the deal",
  "auto.lock": "locking the funds",
  "auto.proof1": "filing proof for milestone 1",
  "auto.release1": "releasing milestone 1",
  "auto.proof2": "filing proof for milestone 2",
  "auto.release2": "releasing milestone 2",

  // ---- broker desk status ----
  "desk.ready": "Broker desk ready",
  "desk.off": "Broker desk offline",
  "desk.offNote": "Demo actions need RELAYER_PRIVATE_KEY, RINA_PRIVATE_KEY and ARBITER_PRIVATE_KEY in web/.env.local.",

  // ---- deal card ----
  "deal.title": "Deal",
  "deal.empty": "No deal on screen",
  "deal.emptyNote": "The lobby opens the newest deal on chain — or the one you left open last time.",
  "deal.finding": "Finding the latest deal…",
  "deal.released": "Released",
  "deal.alloc": "Milestone allocation",
  "deal.window": "Response window",
  "deal.escrow": "Escrow",
  "deal.startNew": "Start a new deal",
  "deal.tools": "Tools",
  "deal.po": "PO reader",
  "deal.sessions": "Session keys",
  "deal.activity": "Activity",

  // ---- step 1: create ----
  "step1.title": "Deal created",
  "step1.pending": "pending",
  "step1.detailNew": "Records the parties, amounts and deadlines. Nothing is locked yet.",
  "step1.detailDone": "{a} → {b} · {n} milestones · arbiter {c}",
  "step1.parties": "Parties",
  "step1.milestones": "Milestones",
  "step1.total": "Total · locked by the contract",
  "step1.create": "Create deal",
  "step1.creating": "Creating…",
  "step1.days": "{n} days",
  "step1.note": "Created by the broker with a throwaway testnet key — nothing to install, no funds needed.",
  "step1.roleNote": "Switch to Buyer or Broker above to open a deal.",
  "cfg.escrow": "Escrow contract not configured — set NEXT_PUBLIC_ESCROW_{net} in web/.env.local.",
  "err.reason": "Write a short reason first.",

  // ---- step 2: fund ----
  "step2.title": "Funds locked in escrow",
  "step2.wait": "Waiting for the deal to be created.",
  "step2.ready": "The buyer signs once; the relayer submits the transfer and pays the gas.",
  "step2.locked": "Locked on chain · gasless (EIP-3009).",
  "step2.cancelled": "Cancelled before funding — nothing was locked.",
  "step2.fund": "Lock {amt} {sym}",
  "step2.busy": "Locking the funds…",
  "notice.created": "Deal created. Next: lock the funds.",
  "notice.funded": "Funds locked gasless: the buyer signed, the relayer paid the gas.",
  "notice.topup": "The seller topped the buyer up from the demo stash.",

  // ---- step 3: milestones / proof / window ----
  "step3.title": "Milestones · proof · response window",
  "step3.count": "{a}/{b} released",
  "step3.openDetail": "The seller files proof, then the buyer has {m} minutes to object before the seller can claim.",
  "step3.wait": "Unlocks once the funds are in the escrow.",
  "step3.releasedDetail": "Released to the seller · deadline {d}",
  "step3.pendingDetail": "Deadline {d} · proof {h} filed",
  "step3.noProof": "Deadline {d} · no proof yet",
  "step3.countdown": "buyer responds in {t}",
  "step3.windowClosed": "response window closed",
  "step3.approve": "Approve & release",
  "step3.proof": "File proof",
  "step3.claim": "Claim",
  "step3.claimHint": "Available after the response window closes",
  "step3.waitProof": "Waiting for the seller to file proof.",
  "notice.proof": "Proof filed for milestone {n} (hash {h}). The response window is open.",
  "notice.approve": "Milestone {n} released to the seller.",
  "notice.claim": "Milestone {n} claimed after the response window.",

  // ---- step 4: settlement / dispute ----
  "step4.title": "Settlement",
  "step4.completed": "All milestones released — {amt} {sym} reached the seller.",
  "step4.refunded": "Returned to the buyer.",
  "step4.cancelled": "Cancelled before funding.",
  "step4.disputed": "Frozen — only the arbiter can move the funds now.",
  "step4.default": "Either party can freeze the deal; the arbiter then splits what is left.",
  "step4.disputeLabel": "Something wrong? Freeze the deal for the arbiter.",
  "step4.disputePh": "Reason (stored on chain, keep it short)",
  "step4.disputeBtn": "Raise dispute",
  "step4.resolveLabel": "Arbiter: split what has not been released (to seller / to buyer).",
  "step4.arbiterOnly": "Only the arbiter can resolve — switch to Broker.",
  "notice.dispute": "Dispute raised. Funds are frozen until the arbiter decides.",
  "notice.resolve": "Dispute resolved — the split is on chain.",

  // ---- errors ----
  "err.title": "The transaction didn't go through",

  // ---- shared document ----
  "doc.title": "Shared proof document",
  "doc.sub": "Both parties see the same text — only its hash is stored on chain.",
  "doc.hash": "hash",
  "doc.poNote": "Need the commercial fields first? Run them through the PO reader — it flags prompt-injection attempts before anything is anchored.",

  // ---- milestone labels (demo defaults) ----
  "ms.1": "production start (DP)",
  "ms.2": "shipment · BL uploaded",

  // ---- balance panel (Budi → escrow → Rina) ----
  "flow.title": "Where the money is",
  "flow.buyer": "Budi pays",
  "flow.escrow": "Escrow holds",
  "flow.seller": "Rina receives",
  "flow.locked": "locked",
  "flow.frozen": "frozen",
  "flow.empty": "nothing yet",
  "flow.note": "Balances move only when the chain confirms a step.",

  // ---- 5-node timeline ----
  "tl.created": "Created",
  "tl.funded": "Funds locked",
  "tl.proof": "Proof filed",
  "tl.released": "Stage released",
  "tl.completed": "Completed",

  // ---- action card ----
  "act.title": "What happens now",
  "act.matrix": "Who can act, per stage",
  "act.matrixState": "Stage",
  "act.waitBuyer": "Waiting for the buyer to approve or the window to close.",
  "act.waitFund": "Waiting for the buyer to lock the funds.",
  "act.waitSeller": "Waiting for the seller to file proof.",
  "act.ready": "Ready — one click runs this step on the testnet.",

  // ---- matrix cells ----
  "mx.none": "—",
  "mx.create": "create",
  "mx.fund": "lock funds",
  "mx.proof": "file proof",
  "mx.approve": "approve",
  "mx.claim": "claim",
  "mx.dispute": "dispute",
  "mx.resolve": "resolve",
  "mx.watch": "watch",
  "mx.all": "every step",

  // ---- transaction status ----
  "tx.sending": "Sending…",
  "tx.pending": "Waiting for the chain…",
  "tx.success": "Confirmed on chain",
  "tx.failed": "Failed — nothing changed",
  "tx.retry": "Try again",

  // ---- response-window countdown ----
  "cd.label": "Buyer response window",
  "cd.soon": "closing soon",
  "cd.expired": "window closed",

  // ---- activity log ----
  "log.title": "Activity log",
  "log.empty": "Actions you run appear here, newest first.",

  // ---- home (landing) ----
  "home.eyebrow": "ExportFlow · Milestone escrow for UMKM trade",
  "home.h1": "Ship the goods, get paid — without betting on trust",
  "home.lede":
    "ExportFlow locks the buyer's stablecoin in a milestone escrow. The seller is released stage by stage as proof arrives, and a neutral arbiter settles any disagreement — every step recorded on the QDay Aevum testnet.",
  "home.cta": "Open the Lobby",
  "home.ctaDocs": "Read the docs",
  "home.ctaNote": "Watch the whole deal run on the testnet — one click, no wallet or real funds needed.",
  "home.problemTitle": "The problem",
  "home.problemBuyer": "The exporter fears shipping goods and never being paid.",
  "home.problemSeller": "The importer fears paying upfront and receiving nothing.",
  "home.problemOld": "Today's alternatives are costly or complex: letters of credit, or plain trust.",
  "home.solutionTitle": "How ExportFlow works",
  "home.solution":
    "The buyer locks funds first. Each milestone releases only after the seller files proof the buyer can verify, and neither side can move the money alone — every action leaves a trace on chain.",
  "home.setupEyebrow": "For builders · Setup",
  "home.setupTitle": "Is your setup ready for Aevum?",
  "home.setupLede": "We check your wallet, network, balances and contract, and tell you exactly what to fix.",
  "home.fix": "{n} item{s} to fix",
  "home.ready": "Ready to build",
  "home.network": "Network details",
  "home.gotchas": "Known gotchas",
  "home.check.wallet": "Wallet connected",
  "home.check.network": "Network",
  "home.check.escrow": "Escrow contract",
} as const;

export type StrKey = keyof typeof en;

const id: Record<StrKey, string> = {
  // ---- header / nav ----
  "nav.setup": "Beranda",
  "nav.lobby": "Lobi",
  "nav.activity": "Aktivitas",
  "nav.docs": "Dokumentasi",
  "nav.lang": "Bahasa",

  // ---- deal states ----
  "state.none": "Belum dibuat",
  "state.created": "Menunggu dana",
  "state.funded": "Berjalan",
  "state.disputed": "Sengketa",
  "state.completed": "Selesai",
  "state.refunded": "Dikembalikan",
  "state.cancelled": "Dibatalkan",

  // ---- page head ----
  "page.eyebrow": "ExportFlow · Lobi",
  "page.h1": "Pantau transaksi, langkah demi langkah",
  "page.lede":
    "Pembeli, penjual, dan broker berbagi satu linimasa. Dana hanya bergerak saat tahapan disetujui, saat bukti melewati jendela tanggapan, atau saat arbiter memutuskan.",
  "page.badge": "Demo · uji coba",
  "timeline.title": "Linimasa",

  // ---- role switcher ----
  "roles.title": "Melihat sebagai",
  "roles.note":
    "Tampilan demo — berganti peran hanya mengubah tombol yang muncul, bukan data di chain. Di produksi tiap pihak tanda tangan dengan dompetnya sendiri dan broker menjalankan panggilan ini dengan kunci sesi terbatas.",
  "roles.buyer": "Pembeli",
  "roles.buyerBlurb": "Membuat transaksi, mengunci dana, menyetujui tiap tahapan, bisa mengajukan sengketa.",
  "roles.seller": "Penjual",
  "roles.sellerBlurb": "Mengirim bukti pengiriman dan menagih setelah jendela tanggapan.",
  "roles.broker": "Broker",
  "roles.brokerBlurb": "Menjalankan semua langkah meja broker, termasuk keputusan arbiter.",
  "roles.arbiter": "Arbiter",
  "roles.tagOn": "aktif",
  "roles.tagView": "lihat",

  // ---- one-click auto run ----
  "auto.btn": "Jalankan seluruh transaksi",
  "auto.note": "Tanpa dompet atau saldo — broker menjalankan setiap panggilan dengan kunci uji coba.",
  "auto.running": "Langkah {n} dari 6 — {label}",
  "auto.done": "Transaksi berjalan penuh: dibuat, dikunci, dibuktikan, dicairkan — semuanya di Aevum testnet.",
  "auto.create": "membuat transaksi",
  "auto.lock": "mengunci dana",
  "auto.proof1": "mengirim bukti tahap 1",
  "auto.release1": "mencairkan tahap 1",
  "auto.proof2": "mengirim bukti tahap 2",
  "auto.release2": "mencairkan tahap 2",

  // ---- broker desk status ----
  "desk.ready": "Meja broker siap",
  "desk.off": "Meja broker mati",
  "desk.offNote": "Aksi demo butuh RELAYER_PRIVATE_KEY, RINA_PRIVATE_KEY, dan ARBITER_PRIVATE_KEY di web/.env.local.",

  // ---- deal card ----
  "deal.title": "Transaksi",
  "deal.empty": "Belum ada transaksi di layar",
  "deal.emptyNote": "Lobi membuka transaksi terbaru di chain — atau yang terakhir Anda buka.",
  "deal.finding": "Mencari transaksi terbaru…",
  "deal.released": "Sudah cair",
  "deal.alloc": "Alokasi tahapan",
  "deal.window": "Jendela tanggapan",
  "deal.escrow": "Escrow",
  "deal.startNew": "Mulai transaksi baru",
  "deal.tools": "Alat",
  "deal.po": "Baca PO",
  "deal.sessions": "Kunci sesi",
  "deal.activity": "Aktivitas",

  // ---- step 1 ----
  "step1.title": "Transaksi dibuat",
  "step1.pending": "menunggu",
  "step1.detailNew": "Mencatat pihak, nominal, dan tenggat. Belum ada dana terkunci.",
  "step1.detailDone": "{a} → {b} · {n} tahapan · arbiter {c}",
  "step1.parties": "Pihak",
  "step1.milestones": "Tahapan",
  "step1.total": "Total · dikunci kontrak",
  "step1.create": "Buat transaksi",
  "step1.creating": "Membuat…",
  "step1.days": "{n} hari",
  "step1.note": "Dibuat oleh broker dengan kunci uji coba — tidak perlu instalasi, tidak perlu saldo.",
  "step1.roleNote": "Pindah ke Pembeli atau Broker di atas untuk membuka transaksi.",
  "cfg.escrow": "Kontrak escrow belum diatur — isi NEXT_PUBLIC_ESCROW_{net} di web/.env.local.",
  "err.reason": "Tuliskan alasan singkat dulu.",

  // ---- step 2 ----
  "step2.title": "Dana terkunci di escrow",
  "step2.wait": "Menunggu transaksi dibuat.",
  "step2.ready": "Pembeli cukup tanda tangan sekali; relayer yang mengirim transaksi dan membayar gas.",
  "step2.locked": "Terkunci di chain · gasless (EIP-3009).",
  "step2.cancelled": "Dibatalkan sebelum dana dikunci.",
  "step2.fund": "Kunci {amt} {sym}",
  "step2.busy": "Mengunci dana…",
  "notice.created": "Transaksi dibuat. Langkah berikutnya: kunci dana.",
  "notice.funded": "Dana terkunci tanpa gas: pembeli tanda tangan, relayer yang membayar gas.",
  "notice.topup": "Penjual mengisi ulang saldo pembeli dari simpanan demo.",

  // ---- step 3 ----
  "step3.title": "Tahapan · bukti · jendela tanggapan",
  "step3.count": "{a}/{b} cair",
  "step3.openDetail": "Penjual mengirim bukti, lalu pembeli punya {m} menit untuk menyanggah sebelum penjual bisa menagih.",
  "step3.wait": "Terbuka setelah dana masuk escrow.",
  "step3.releasedDetail": "Sudah cair ke penjual · tenggat {d}",
  "step3.pendingDetail": "Tenggat {d} · bukti {h} terkirim",
  "step3.noProof": "Tenggat {d} · belum ada bukti",
  "step3.countdown": "pembeli membalas dalam {t}",
  "step3.windowClosed": "jendela tanggapan tertutup",
  "step3.approve": "Setujui & cairkan",
  "step3.proof": "Kirim bukti",
  "step3.claim": "Klaim",
  "step3.claimHint": "Terbuka setelah jendela tanggapan tertutup",
  "step3.waitProof": "Menunggu penjual mengirim bukti.",
  "notice.proof": "Bukti tahap {n} terkirim (hash {h}). Jendela tanggapan terbuka.",
  "notice.approve": "Tahap {n} cair ke penjual.",
  "notice.claim": "Tahap {n} ditagih setelah jendela tanggapan.",

  // ---- step 4 ----
  "step4.title": "Penyelesaian",
  "step4.completed": "Semua tahapan cair — {amt} {sym} diterima penjual.",
  "step4.refunded": "Dikembalikan ke pembeli.",
  "step4.cancelled": "Dibatalkan sebelum dana dikunci.",
  "step4.disputed": "Dibekukan — hanya arbiter yang bisa memindahkan dana.",
  "step4.default": "Salah satu pihak bisa membekukan transaksi; lalu arbiter membagi sisa dana.",
  "step4.disputeLabel": "Ada masalah? Bekukan transaksi untuk arbiter.",
  "step4.disputePh": "Alasan (tersimpan di chain, tulis singkat)",
  "step4.disputeBtn": "Ajukan sengketa",
  "step4.resolveLabel": "Arbiter: bagi dana yang belum cair (ke penjual / ke pembeli).",
  "step4.arbiterOnly": "Hanya arbiter yang bisa menyelesaikan — pindah ke Broker.",
  "notice.dispute": "Sengketa diajukan. Dana dibekukan sampai arbiter memutuskan.",
  "notice.resolve": "Sengketa selesai — pembagian sudah di chain.",

  // ---- errors ----
  "err.title": "Transaksi tidak jalan",

  // ---- shared document ----
  "doc.title": "Dokumen bukti bersama",
  "doc.sub": "Kedua pihak melihat teks yang sama — hanya hash-nya yang disimpan di chain.",
  "doc.hash": "hash",
  "doc.poNote": "Perlu isi komersial dulu? Olah lewat pembaca PO — ada penanda percobaan injeksi prompt sebelum apa pun ditambatkan.",

  // ---- milestone labels ----
  "ms.1": "mulai produksi (DP)",
  "ms.2": "pengiriman · BL diunggah",

  // ---- panel saldo (Budi → escrow → Rina) ----
  "flow.title": "Posisi dana",
  "flow.buyer": "Budi bayar",
  "flow.escrow": "Escrow menahan",
  "flow.seller": "Rina terima",
  "flow.locked": "terkunci",
  "flow.frozen": "beku",
  "flow.empty": "belum ada",
  "flow.note": "Saldo hanya bergerak setelah chain mengonfirmasi satu langkah.",

  // ---- linimasa 5 titik ----
  "tl.created": "Dibuat",
  "tl.funded": "Dana terkunci",
  "tl.proof": "Bukti terkirim",
  "tl.released": "Tahap dicairkan",
  "tl.completed": "Selesai",

  // ---- kartu aksi ----
  "act.title": "Yang terjadi sekarang",
  "act.matrix": "Siapa yang bisa bertindak, per tahap",
  "act.matrixState": "Tahap",
  "act.waitBuyer": "Menunggu pembeli menyetujui atau jendela habis.",
  "act.waitFund": "Menunggu pembeli mengunci dana.",
  "act.waitSeller": "Menunggu penjual mengirim bukti.",
  "act.ready": "Siap — satu klik menjalankan langkah ini di testnet.",

  // ---- sel matriks ----
  "mx.none": "—",
  "mx.create": "buat",
  "mx.fund": "kunci dana",
  "mx.proof": "kirim bukti",
  "mx.approve": "setujui",
  "mx.claim": "klaim",
  "mx.dispute": "sengketa",
  "mx.resolve": "putuskan",
  "mx.watch": "pantau",
  "mx.all": "semua langkah",

  // ---- status transaksi ----
  "tx.sending": "Mengirim…",
  "tx.pending": "Menunggu chain…",
  "tx.success": "Ter-confirm di chain",
  "tx.failed": "Gagal — tidak ada perubahan",
  "tx.retry": "Coba lagi",

  // ---- hitung mundur jendela tanggapan ----
  "cd.label": "Jendela tanggapan pembeli",
  "cd.soon": "segera tertutup",
  "cd.expired": "jendela tertutup",

  // ---- log aktivitas ----
  "log.title": "Log aktivitas",
  "log.empty": "Aksi yang Anda jalankan muncul di sini, terbaru di atas.",

  // ---- beranda (halaman utama) ----
  "home.eyebrow": "ExportFlow · Escrow bertahap untuk dagang UMKM",
  "home.h1": "Kirim barang, terima bayaran — tanpa bertaruh pada kepercayaan",
  "home.lede":
    "ExportFlow mengunci stablecoin pembeli dalam escrow bertahap. Penjual dibayar per tahap begitu bukti diterima, dan arbiter netral menyelesaikan sengketa — semua langkah tercatat di testnet QDay Aevum.",
  "home.cta": "Buka Lobi",
  "home.ctaDocs": "Baca dokumentasi",
  "home.ctaNote": "Lihat seluruh transaksi berjalan di testnet — satu klik, tanpa dompet atau dana asli.",
  "home.problemTitle": "Masalahnya",
  "home.problemBuyer": "Eksportir takut mengirim barang tapi tak pernah dibayar.",
  "home.problemSeller": "Importir takut bayar di depan tapi tidak menerima apa-apa.",
  "home.problemOld": "Cara lama mahal atau rumit: surat kredit bank, atau percaya buta.",
  "home.solutionTitle": "Cara ExportFlow bekerja",
  "home.solution":
    "Pembeli mengunci dana lebih dulu. Tiap tahap baru dibayar setelah penjual mengunggah bukti yang bisa diverifikasi pembeli, dan tidak ada pihak yang bisa memindahkan dana sendirian — setiap aksi tercatat di blockchain.",
  "home.setupEyebrow": "Untuk developer · Persiapan",
  "home.setupTitle": "Apakah setup Anda siap untuk Aevum?",
  "home.setupLede": "Kami memeriksa dompet, jaringan, saldo, dan kontrak Anda, lalu menyebutkan apa yang perlu diperbaiki.",
  "home.fix": "{n} item harus diperbaiki",
  "home.ready": "Siap dibangun",
  "home.network": "Detail jaringan",
  "home.gotchas": "Ketahui dulu",
  "home.check.wallet": "Dompet terhubung",
  "home.check.network": "Jaringan",
  "home.check.escrow": "Kontrak escrow",
};

const DICT: Record<Lang, Record<StrKey, string>> = { en, id };

type Ctx = {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: StrKey, vars?: Record<string, string | number>) => string;
};

const LangContext = createContext<Ctx | null>(null);

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");

  // Restore the visitor's choice before the first paint of translated text.
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "id") setLangState(saved);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    localStorage.setItem(STORAGE_KEY, l);
  }, []);

  const t = useCallback(
    (key: StrKey, vars?: Record<string, string | number>) => {
      let text: string = DICT[lang][key] ?? key;
      if (vars) for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value));
      return text;
    },
    [lang],
  );

  return <LangContext.Provider value={{ lang, setLang, t }}>{children}</LangContext.Provider>;
}

export function useLang(): Ctx {
  const ctx = useContext(LangContext);
  if (!ctx) throw new Error("useLang must be used inside <LangProvider>");
  return ctx;
}
