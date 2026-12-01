# ExportFlow

**[English](README.md) · Bahasa Indonesia**

**Escrow bertahap dengan stablecoin + agen dokumen AI untuk ekspor-impor UMKM**, dibangun di **testnet QDay Aevum** (chain `44005`).

Uang pembeli aman di kontrak, penjual dibayar per tahap setelah ada bukti, dan semua
pergerakan tercatat di blockchain. Di sekitar inti itu ada dua pendukung: **kontrak
kebijakan session-key** yang memungkinkan agen otomatis bekerja di dalam batas keras,
dan **document registry + pembaca PO berbasis AI** yang mengubah purchase order menjadi
jangkar hash di chain serta menandai upaya prompt-injection.

> Testnet saja. tQDAY dan tUSD8 di Aevum adalah token uji coba yang tidak bernilai;
> proyek ini tidak menerbitkan token dan tidak menjanjikan imbal hasil.

**Berdasarkan [Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs)** —
konfigurasi chain, relayer gasless EIP-3009, dan kerangka web berasal dari kit tersebut.
Lihat [LICENSE](LICENSE) dan [NOTICE.md](NOTICE.md).

---

## Daftar isi

- [Masalah yang dipecahkan](#masalah-yang-dipecahkan)
- [Contoh — Budi dan Rina](#contoh--budi-dan-rina)
- [Cara kerja](#cara-kerja)
- [Dua bagian pendukung](#dua-bagian-pendukung)
- [Coba — Lobby](#coba--lobby)
- [Jalankan secara lokal](#jalankan-secara-lokal)
- [Kontrak yang di-deploy (testnet Aevum)](#kontrak-yang-di-deploy-testnet-aevum)
- [Bukti on-chain](#bukti-on-chain)
- [Arsitektur](#arsitektur)
- [Session key tanpa bundler](#session-key-tanpa-bundler)
- [Catatan gas dan keamanan](#catatan-gas-dan-keamanan)
- [Struktur repositori](#struktur-repositori)
- [Test](#test)
- [Keamanan](#keamanan)
- [Keterbatasan yang diketahui](#keterbatasan-yang-diketahui)
- [Glosarium](#glosarium)
- [Roadmap](#roadmap)

---

## Masalah yang dipecahkan

Eksportir dan importir kecil hampir selalu berdagang dengan orang yang belum pernah
mereka temui:

- **Eksportir takut** barang sudah dikirim tetapi pembayaran tidak pernah datang.
- **Importir takut** uang sudah ditransfer tetapi barang tidak dikirim atau tidak sesuai.
- Pilihan yang ada mahal atau rumit: letter of credit lewat bank, atau percaya begitu saja.

ExportFlow menaruh uang di tengah. Pembeli mengunci dana lebih dulu, tetapi penjual
hanya menerima dana per tahap setelah ada bukti, dan ada pihak netral yang memutuskan
bila terjadi perselisihan. Tidak ada pihak yang bisa mengambil dana secara sepihak
tanpa jejak.

---

## Contoh — Budi dan Rina

Budi (importir) memesan kopi Gayo dari Rina (eksportir) senilai **2,0 tUSD8** dalam
dua tahap — transaksi yang sama dengan yang dijalankan demo di chain:

1. Budi membuat kesepakatan dan mengunci 2,0 tUSD8 di kontrak escrow. Rina bisa melihat
   dana benar-benar ada, jadi ia mulai memproduksi tanpa bertaruh pada kepercayaan.
2. Rina menyelesaikan tahap 1 (mulai produksi) dan mengirim bukti — hash dokumen,
   misalnya laporan kemajuan produksi.
3. Budi punya jendela tanggapan (10 menit pada transaksi demo ini). Jika ia menyetujui,
   dana tahap langsung cair. Jika ia diam sampai jendela habis, Rina bisa mengklaim
   tahap itu sendiri.
4. Jika Budi tidak setuju, salah satu pihak bisa membuka sengketa. Dana beku dan
   arbiter (Duta pada demo) memutuskan pembagiannya — di chain, terbuka untuk semua.
5. Tahap 2 (pengiriman · BL diunggah) berjalan dengan cara yang sama.

Tidak ada pihak yang bisa kabur membawa uang: pembeli tidak bisa menarik dana yang
sudah dikunci sepihak, dan penjual tidak bisa mengambil dana tanpa bukti.

---

## Cara kerja

| Langkah | Siapa | Yang terjadi |
|---|---|---|
| 1. Buat | Pembeli | Menentukan penjual, arbiter, dan tahap (nominal + tenggat tiap tahap). Kontrak menghitung total dari jumlah tahap, jadi dana terkunci dan dana cair tidak pernah bisa berbeda. |
| 2. Danai | Pembeli | Mengunci stablecoin — tanpa gas: pembeli cukup menandatangani satu pesan EIP-3009 secara off-chain, relayer yang membayar biaya jaringan. |
| 3. Bukti | Penjual | Mengirim bukti (hash dokumen) per tahap. |
| 4. Setujui / klaim | Pembeli atau penjual | Pembeli menyetujui dan dana langsung cair, atau penjual mengklaim setelah jendela tanggapan habis. |
| 5. Sengketa | Arbiter | Bila kedua pihak tidak sepakat, arbiter membagi dana yang belum cair. |

---

## Dua bagian pendukung

- **Pembaca PO (AI).** Tempel atau unggah purchase order: agen mengekstrak data
  komersial (nomor PO, nilai, incoterms…), memindai teks mentah dari upaya
  prompt-injection, dan menanam `keccak256(teks ternormalisasi)` di `DocRegistry`
  sebagai bukti tidak berubahnya dokumen. Dokumen selalu diperlakukan sebagai *data,
  bukan instruksi* — baik ada model atau tidak.
- **Session key.** Agen otomatis memegang kunci yang hanya boleh bekerja di dalam
  batas keras — kontrak target yang diizinkan, fungsi yang diizinkan, anggaran panggilan,
  plafon dana, masa berlaku — dan pemilik bisa mencabutnya dengan satu transaksi. Agen
  tidak pernah memegang kunci utama pemilik. Lihat
  [Session key tanpa bundler](#session-key-tanpa-bundler).

---

## Coba — Lobby

<!-- screenshot: docs/lobby.png -->

**Buka Lobby: tidak perlu wallet, tidak perlu ekstensi browser, tidak perlu dana
testnet.** Sebuah "meja broker" (`/api/demo`) menjalankan setiap aksi dengan kunci uji
coba, sehingga siapa pun bisa:

- mengklik **"Jalankan seluruh transaksi"** dan melihat enam langkah berjalan penuh di
  testnet Aevum sungguhan — buat → kunci dana → bukti → cair → bukti → cair;
- berganti antara tiga peran tampilan — **Pembeli (Budi)**, **Penjual (Rina)**,
  **Broker (Duta)** — yang mengubah tombol yang tersedia, bukan data di chain;
- memantau linimasa bersama, pencairan per tahap, hitung mundur jendela tanggapan,
  sengketa, dan keputusan arbiter — semua dalam satu layar.

UI ini dwibahasa: sakelar **EN / ID** di header (tersimpan per browser).

Halaman: **Lobby** (mulai dari sini) · **Setup** (cek wallet/jaringan) · **PO Reader**
(dokumen → data + pindai injeksi + jangkar hash) · **Sessions** (pemberian session key,
aksi agen, pencabutan) · **Activity** (event on-chain) · **Docs**.

> Pada produksi, tiap pihak menandatangani dengan dompetnya sendiri; broker menjalankan
> session key yang dibatasi SessionPolicy. Panggilan on-nya identik — kontrak sama,
> aturan sama, event sama.

---

## Jalankan secara lokal

Butuh Node 22+, pnpm, Foundry.

```bash
pnpm install            # dependensi workspace
cd contracts && forge install   # pustaka Solidity (atau: make install di root)

# kontrak
forge test --no-match-path 'test/fork/*'        # unit test
forge test --match-path 'test/fork/*' --fork-url https://rpc-test.qday.info   # fork test

# web
cp web/.env.example web/.env.local              # isi alamat di bawah
pnpm typecheck
pnpm build
pnpm dev                                        # http://localhost:3000
```

Faucet: Discord `/faucet <address>` (1 tQDAY + 5 tUSD8) atau https://faucet.qday.info.

---

## Kontrak yang di-deploy (testnet Aevum)

| Kontrak | Alamat | Tx deploy |
|---|---|---|
| `Escrow` | [`0x0b9165e8665e76485ac8cf48c69e09352a7ae1aa`](https://explorer-test.qday.info/address/0x0b9165e8665e76485ac8cf48c69e09352a7ae1aa) | [`0xce3da55c…39417b`](https://explorer-test.qday.info/tx/0xce3da55c4f379e15d7eb4592d164ae48215156d9c6ca3e953c93b355c839417b) |
| `SessionPolicy` | [`0xf41f86877b70fa88bca81c6da9a9573b5a59e753`](https://explorer-test.qday.info/address/0xf41f86877b70fa88bca81c6da9a9573b5a59e753) | [`0x387ad462…429691`](https://explorer-test.qday.info/tx/0x387ad4626e05bdc226eec4758bc2715ce9417e8c48dedd711ca691e955429691) |
| `DocRegistry` | [`0xf9f0fdd9750c2333cc4843a68fb9191e7af3e879`](https://explorer-test.qday.info/address/0xf9f0fdd9750c2333cc4843a68fb9191e7af3e879) | [`0xd636bd68…1d9c2a`](https://explorer-test.qday.info/tx/0xd636bd681607755f41333c7070a894d7b5474b57e556194b82ba4cc0291d9c2a) |

- Token: **tUSD8** [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) (6 desimal, EIP-3009)
- Blok deploy Escrow: **3920736** (`NEXT_PUBLIC_DEPLOY_BLOCK_AEVUM`)
- `responseWindow`: **600 detik** (10 menit bagi pembeli untuk menyanggah bukti)
- Sumber: repo ini, commit `a281375` — verifier explorer rusak, jadi verifikasi lewat
  tautan sumber (keterbatasan Aevum yang diketahui, lihat FAQ starter kit)
- `Checkout.sol` (contoh pembayaran sederhana di balik `/checkout` dan
  `/receipts/[orderId]`) ada di repo ini tetapi **tidak di-deploy** ke Aevum; aplikasi
  tetap berjalan tanpanya dan halaman Setup menyatakan hal itu.

---

## Bukti on-chain

Jalur uji lengkap dari awal sampai akhir (`web/tools/e2e-fund.mjs`, pembeli = dompet
relayer, semuanya di testnet Aevum):

| Langkah | Tx | Hasil |
|---|---|---|
| `Escrow.create` (2 tahap, 1,5 + 0,5 tUSD8) | [`0xb3b9a3bf…37a5c8e`](https://explorer-test.qday.info/tx/0xb3b9a3bf8578fb9f45855836d3302d6c7f1587b3670deef6afc55558337a5c8e) | state → `Created` |
| Danai tanpa gas: pembeli tanda tangan EIP-3009, relayer kirim (`/api/relay`) | [`0xa517ddbb…ac84c56`](https://explorer-test.qday.info/tx/0xa517ddbb7afa42c1a664da37009e842c9da700766e3618c1d9486b823ac84c56) | pembeli bayar **0 gas**; state → `Funded` |
| `Escrow.approveMilestone(0)` → penjual | [`0x997a194b…9a78a61`](https://explorer-test.qday.info/tx/0x997a194b4f46903911f927998d76c7a8040f0c60348d4880d992ebe319a78a61) | penjual menerima 1,5 tUSD8 |

Ulangi dengan server dev berjalan: `node web/tools/e2e-fund.mjs`
(hanya testnet — skrip menolak chain selain `44005`).

Lobby juga menjalankan transaksi lengkap lewat meja broker di kontrak yang sama;
transaksi terkininya muncul di [Activity](#coba--lobby) seperti transaksi lain.

---

## Arsitektur

```
┌──────────┐   tombol, linimasa, saldo      ┌──────────────────┐   panggilan kontrak  ┌─────────────────────────┐
│ Browser  │ ─────────────────────────────▶ │   Aplikasi web   │ ─────────────────▶ │  Kontrak di blockchain   │
│(pengguna)│      tanpa wallet              │  Next.js + API   │                    │  Escrow · SessionPolicy  │
└──────────┘                                └──────────────────┘                    │  · DocRegistry · tUSD8   │
                                                                                    └─────────────────────────┘
```

Isi aplikasi web:

| Bagian | Tugas |
|---|---|
| `/lobby` | linimasa transaksi bersama, pemilih peran, jalankan demo sekali klik |
| `/api/demo` | meja broker: menjalankan aksi lobby dengan kunci uji coba |
| `/api/relay` | relayer gasless: mengirim tanda tangan EIP-3009 pembeli, membayar gas |
| `/api/agent` | agen penjual: kirim bukti, klaim, buka sengketa — selalu membaca ulang state chain |
| `/api/po` | pembaca PO: parser deterministik (+ model opsional), pindai injeksi, jangkar hash |
| `/session` | pemberian session key → agen bekerja di dalam batas → pencabutan |

Kontrak (Foundry, Solidity 0.8.24, EVM Shanghai):

- **`Escrow.sol`** — mesin state `None → Created → Funded → (Disputed) → Completed/Refunded/Cancelled`.
  Tiap tahap mengemas 2 slot storage; `token`/`responseWindow` immutable; custom error;
  checks-effects-interactions + `nonReentrant` di jalur uang; bukti ditulis malas.
  Pendanaan mendukung `fund()` (approve + transferFrom) dan `fundWithAuthorization()`
  (satu tanda tangan EIP-3009, nonce terikat ke escrow id sehingga satu tanda tangan
  hanya bisa mendanai satu transaksi).
- **`SessionPolicy.sol`** — catatan per sesi: kontrak target, daftar selector yang
  diizinkan, anggaran panggilan, plafon stablecoin, masa berlaku, bendera cabut. Setiap
  panggilan agen diperiksa terhadap semuanya; pemilik bisa mencabut dengan satu transaksi.
- **`DocRegistry.sol`** — jangkar hash `keccak256` append-only dengan pengunggah,
  hash konten, dan waktu.
- **`Checkout.sol`** — contoh pembayaran tunggal yang sederhana: satu order id hanya
  bisa dibayar sekali, lewat `pay()` (pembeli bayar gas) atau `payWithAuthorization()`
  (relayer kirim, pembeli tidak bayar gas). Dipakai halaman `/checkout` dan
  `/receipts/[orderId]` sebagai padanan yang lebih sederhana dari alur escrow.

---

## Session key tanpa bundler

Aevum **tidak punya bundler atau paymaster resmi**, jadi demo session key diimplementasikan
sebagai lapisan kebijakan berbasis kontrak (`SessionPolicy`) — bukan session key
ERC-4337. Ia memetakan 1:1 ke session key native bila platform menambahkannya nanti —
lima kontrol yang sama (target, selector, anggaran, plafon, masa berlaku) akan pindah
ke lingkup izin kunci itu sendiri.

Cerita demo: browser menghasilkan **kunci sementara** (bukan kunci pemilik) yang hanya
boleh memanggil `DocRegistry.register` dan `spend` dengan plafon. Pemilik memberi izin,
agen bekerja di dalam batas, pemilik mencabut — setiap pelanggaran batas (lewat plafon,
selector tak terdaftar) revert dengan custom error yang bisa Anda lihat di transaksinya.

---

## Catatan gas dan keamanan

Terukur di Aevum (~1 gwei): `create` ≈ 189k · `fund` ≈ 60k · `fundWithAuthorization`
≈ 72k · `approveMilestone` ≈ 53k · `claimAfterDeadline` ≈ 47k · `submitEvidence` ≈ 44k ·
`refund` ≈ 46k · `raiseDispute` ≈ 31k · `resolveDispute` ≈ 48k.

Pilihan desain agar murah + aman:

- **Storage terpadatkan** — struct `Deal` muat 3 slot + panjang array, `Milestone` 2 slot
  (1 sebelum bukti dikirim). Tanpa penulisan nol saat push; inkrement `unchecked`.
- **Immutable** `token` dan `responseWindow` (dibaca dari code, bukan storage).
- **Custom error**, bukan string revert.
- **CEI + `nonReentrant`** di setiap fungsi yang memindahkan token; jalur baca tidak
  membayar slot guard.
- **Tanpa transient storage EIP-1153** — Aevum Shanghai, bukan Cancun (TSTORE akan
  `invalid opcode` di runtime meski deploy-nya lolos).
- **Total dihitung on-chain** dari jumlah tahap — kontrak tidak pernah percaya total
  dari klien.
- **Ikat tanda tangan** — nonce EIP-3009 diturunkan per escrow id, jadi satu otorisasi
  hanya mendanai satu transaksi.
- **Relayer tidak pernah percaya klien**: nominal, state, dan pembeli dibaca dari chain
  sebelum mengirim apa pun; disimulasi dulu, jendela tanda tangan dibatasi, kunci yang
  diketahui publik ditolak di jaringan live, dan dibatasi per IP/pembayar.

---

## Struktur repositori

```
contracts/               Proyek Foundry
  src/Escrow.sol           escrow bertahap (inti)
  src/SessionPolicy.sol    session-key: allowlist / anggaran / plafon / masa berlaku / cabut
  src/DocRegistry.sol      jangkar hash di chain
  src/Checkout.sol         contoh pembayaran tunggal (lokal/fork, bukan di Aevum)
  test/*.t.sol             51 unit test + 3 fork test Aevum
  script/                  skrip deploy (Deploy, DeployEscrow, DeployPlatform)
web/                     Aplikasi Next.js (wagmi + RainbowKit)
  src/app/lobby/          linimasa transaksi bersama + pemilih peran + jalankan demo
  src/app/trade/          UI alur escrow (langkah demi langkah)
  src/app/po/             pembaca PO + pindai injeksi + jangkar
  src/app/session/        demo pemberian / aksi / pencabutan session key
  src/app/checkout/       contoh pembayaran Checkout.sol
  src/app/api/demo/       meja broker: menjalankan aksi lobby dengan kunci uji coba
  src/app/api/relay/      relayer gasless (EIP-3009, penjaga state chain)
  src/app/api/agent/      agen penjual (bukti / klaim / sengketa, penjaga state chain)
  src/app/api/po/         parser deterministik + panggilan model opsional
  src/lib/i18n.tsx        lapisan bahasa EN/ID (sakelar header, tersimpan)
  src/lib/doc.ts          normalisasi, hashing, parsing PO, pola injeksi
  tools/e2e-fund.mjs      uji ujung-ke-ujung on-chain (hanya testnet)
packages/aevum/         konfigurasi chain + ABI (dari starter kit)
```

---

## Test

- **51 unit test** — Escrow (20: mesin state, tenggat, sengketa, refund, reentrancy,
  total), SessionPolicy (15: allowlist, anggaran, plafon, masa berlaku, cabut),
  Checkout (11: bayar dobel, ikatan tanda tangan, kedaluwarsa, replay), DocRegistry (5).
- **3 fork test** — `Checkout` terhadap **tUSD8 asli** pada fork lokal Aevum
  (`test/fork/AevumFork.t.sol`): cek domain EIP-712, `payWithAuthorization` tanpa gas,
  `approve` + `pay`. Tanpa dana — saldo hanya ditulis ke dalam fork.
- **Cek bytecode Shanghai** — `foundry.toml` mengunci `evm_version = "shanghai"`, jadi
  kompiler menolak opcode khusus Cancun (`TSTORE`, `MCOPY`, operasi blob) saat build:
  kontrak yang lolos build di sini tidak bisa gagal on-chain dengan invalid opcode.
- **E2E on-chain** — `web/tools/e2e-fund.mjs` menjalankan create → danai tanpa gas →
  cair di testnet live (lihat [Bukti on-chain](#bukti-on-chain)).

Jalankan: `forge test` (unit) dan `make test-fork` (fork). Lihat
[Jalankan secara lokal](#jalankan-secara-lokal).

---

## Keamanan

- **Hanya testnet.** Kunci di `.env.local` / `.keys/` di-gitignore; jangan pernah
  meng-commit-nya. Dompet deployer dan penjual untuk demo adalah dompet uji coba.
- Prompt pembaca PO secara eksplisit memperlakukan dokumen sebagai data; teks mentah
  selalu dipindai dari pola injeksi, terkonfigurasi model atau tidak.
- Rute API relayer, agen penjual, dan meja broker membaca ulang state chain di setiap
  panggilan — klien tidak bisa menentukan nominal, state, atau pihak lawan. Meja broker
  hanya mengizinkan tujuh panggilan Escrow dan mengambil nominal serta pihak hanya dari
  konstanta server, bukan dari badan request.
- **Header keamanan di setiap respons** (OWASP A05): Content-Security-Policy
  (`default-src 'self'`, `frame-ancestors 'none'`, tanpa asal skrip remote), plus
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`,
  `Permissions-Policy`, dan HSTS — diatur di `web/next.config.ts`.
- **Batas laju per-IP di semua rute API** (relay, agen, PO reader, meja demo), dengan
  IP pemanggil diambil dari `TRUSTED_IP_HEADER` atau entri *terakhir* `x-forwarded-for`
  — bukan entri pertama yang dikendalikan klien (`web/src/lib/ratelimit.ts`).
- **Audit dependensi bersih:** `pnpm audit --prod` melaporkan 0 kerentanan yang
  diketahui; advisori `zod`, `decode-uri-component`, dan `uuid` turunan WalletConnect
  dikunci lewat `pnpm.overrides` di `package.json` root.
- Tanpa penerbitan token, tanpa janji imbal hasil, tanpa kode berbahaya.

Tidak ada sistem yang membuat perdagangan barang fisik bebas penipuan 100%. ExportFlow
dirancang agar **tidak ada pihak yang bisa memindahkan dana secara sepihak tanpa
jejak**: pembeli hanya melepas dana setelah ada bukti, penjual hanya menerima dana yang
sudah terkunci, dan perselisihan diputuskan arbiter netral dengan acuan syarat
kesepakatan yang sudah disepakati. Ini mengurangi risiko; bukan menghilangkannya.

---

## Keterbatasan yang diketahui

Jujur sejak awal — ini properti nyata kontrak saat ini, dicatat di
[Roadmap](#roadmap):

| Keterbatasan | Siapa yang menanggung | Mitigasi hari ini |
|---|---|---|
| Pembeli memilih arbiter saat `create`; penjual tidak menyetujui pilihan itu secara formal (kontrak hanya melarang arbiter = salah satu pihak) | Penjual | Pilih arbiter terkemuka; arbiter multi-sig/2-of-3 direncanakan |
| Tanpa batas waktu arbiter — sengketa menunggu selamanya bila arbiter menghilang | Kedua pihak | Koordinasi off-chain; aturan timeout direncanakan |
| Setelah bukti dikirim atau tahap apa pun cair, `refund` ke pembeli terkunci — satu-satunya jalan keluar dana tersisa adalah sengketa | Pembeli | Pembeli memeriksa bukti di dalam jendela tanggapan dan menyengketakan lebih awal |
| Bukti hanya hash `bytes32` telanjang — kontrak tidak bisa memeriksa keaslian dokumen | Pembeli | Jendela tanggapan + sengketa; kewajiban pendaftaran di `DocRegistry` (atau attestasi surveyor) direncanakan |
| Pihak mana pun bisa membuka sengketa kapan saja selama terdanai, membekukan pencairan | Penjual | Arbiter memutuskan berdasar merit; sengketa palsu terlihat di chain |
| Satu `responseWindow` immutable untuk seluruh kontrak (600 detik di sini — sengaja pendek untuk demo) | Kedua pihak | Jendela per-deal/per-tahap direncanakan |
| Pembagian arbiter tidak punya rujukan on-chain ke syarat kesepakatan | Kedua pihak | `termsHash` (spesifikasi, volume, toleransi, Incoterms) dicatat saat `create` direncanakan |

---

## Glosarium

| Istilah | Arti |
|---|---|
| **Escrow** | Dana ditahan kontrak netral sampai syarat terpenuhi — "dana tertahan". |
| **Milestone / tahap** | Satu langkah yang disepakati (mis. mulai produksi, pengiriman) dengan nominal dan tenggat sendiri. |
| **Stablecoin** | Token yang nilainya ditujukan stabil; di sini `tUSD8`, token **uji** yang tidak bernilai. |
| **Gasless** | Penandatangan tidak butuh koin jaringan: ia menandatangani off-chain, relayer yang bayar biayanya. |
| **Jendela tanggapan** | Waktu pembeli untuk menyanggah setelah bukti dikirim; setelah habis, penjual bisa mengklaim. |
| **Hash** | Sidik jari dokumen: perubahan apa pun menghasilkan sidik jari yang sama sekali berbeda. |
| **Arbiter** | Pihak netral ketiga yang memutuskan sengketa — "penengah". |
| **Session key** | Kunci terbatas dan bisa dicabut yang boleh dipakai agen otomatis sebagai pengganti kunci utama pemilik. |
| **Testnet** | Jaringan uji; koinnya tidak bernilai. Testnet Aevum = chain 44005. |

---

## Roadmap

Ditunda di luar MVP hackathon:

- **Ketahanan sengketa** — batas waktu arbiter dengan aturan default, dan
  penggantian/negosiasi arbiter yang tidak merespons.
- **Bukti yang lebih kuat** — `termsHash` dicatat saat `create`; bukti wajib terdaftar
  di `DocRegistry`; attestasi surveyor/inspektor independen (EIP-712) sebagai buktu yang
  benar-benar membuka pembayaran — jawaban yang tepat untuk barang fisik, di mana hash
  penjual sendiri tidak membuktikan berat atau mutu.
- **Tenggat dan jendela tanggapan per-deal/per-tahap** (transaksi komoditas berjalan
  dalam hari-bukan-menit), dengan tahap terakhir ditahan sampai inspeksi tiba.
- **Refund per tahap** — tahap terlewat tanpa bukti kembali ke pembeli tanpa membongkar
  seluruh transaksi.
- **Penguatan arbiter** — multisig 2-of-3 atau daftar arbiter yang disepakati bersama.
- AdvancePool (pembiayaan terhadap tahap terkunci), jadwal pencairan bertingkat,
  reputasi penjual, dan pasar pembeli/penjual.

---

Lisensi MIT. Berdasarkan Aevum Starter Kit © 2026 PQA Labs — lihat [LICENSE](LICENSE);
lisensi pihak ketiga di [NOTICE.md](NOTICE.md).
