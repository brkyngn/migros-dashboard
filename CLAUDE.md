# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> Note: `README.md`, `KURULUM.md`, and `PROJE-YAPISI.md` are **outdated** — they describe an SQLite database and a `backend/`+`agent/` directory split that no longer exist. The real system uses **PostgreSQL** (Railway) and a flat repo layout. Trust the code over those docs.

## Commands

All commands run from the repo root.

```bash
# Install everything (postinstall also installs client deps)
npm install

# Build the React client into client/dist (server serves this statically)
npm run build

# Run BOTH processes together (production start): server.js + agent.js
npm start          # concurrently "node server.js" "node agent.js"

# Run just the agent (scheduler + Migros data fetch)
npm run agent

# Frontend dev server with HMR (proxies /api, /auth, /report to localhost:8080)
cd client && npm run dev

# Lint the React client
cd client && npm run lint
```

There is **no test suite**. Verification is done by hitting endpoints (see Debug/verification below).

**Dev port gotcha:** `client/vite.config.ts` proxies API calls to `localhost:8080`, but `server.js` defaults `PORT` to `3000`. For local dev with the Vite proxy, start the server with `PORT=8080 node server.js`.

## Architecture

Two independent Node processes share one PostgreSQL database (`DATABASE_URL`, SSL required). They are started together by `npm start` but never call each other in-process.

### `server.js` — Express API + static host
- Serves the built React SPA from `client/dist`, plus legacy static HTML tools under `frontend/` (`/tools`, `/karsilastirma`, `/gunluk-stok`).
- **Two classes of endpoints:**
  - **`/report/*`, `/isleticirapor/*`, `/auth/login`** — thin proxies that forward the browser's request straight to the Migros B2B API (`api-prod.migros.com.tr`). Auth headers (`Authorization`, `ConnectionCode`) pass through from the client.
  - **`/api/db-*`** — read the local Postgres tables (`db-stok`, `db-gunluk`, `db-ozet`, `db-stok-gecmis`, etc.). This is what the React app actually consumes via `client/src/api/migros.ts`.
- **`/api/agent-stok`, `/api/agent-gunluk`, `/api/agent-calistir`** — let the UI manually trigger a Migros fetch using the server's own login (mirrors the agent's fetch logic).
- **`/api/trigger-email`** — manually send the daily report email (same code path as the agent's scheduled send).
- Also has one-off maintenance endpoints (`/api/fix-date-format`, `/api/temizle-bozuk-tarih`, `/api/import-excel-satis`) used to repair data.

### `agent.js` — scheduled data fetcher + emailer
- A `setInterval` 1-minute tick drives everything (see `startScheduler`). Times are computed in **Turkey time (UTC+3)** by offsetting `Date.now()`.
- **Günlük Satış** retries from 06:00 TR, **Stok** from 06:15 TR, each **every 30 min until it succeeds**. Success/failure flags (`satisBasarili`, `stokBasarili`, `emailGonderildi`) reset at midnight TR.
- When **both** sales and stock succeed, it sends the daily email once (`emailGonderildi` guard).
- Migros auth = SHA1(`connectionCode` + username) sent as the `ConnectionCode` header (see `sha1()` / `fetchData()`).
- **Stok pagination is mandatory:** the stok endpoint returns `next_url`; you must follow every page until it's null or Migros locks the session. `extractPath()` strips the API prefix off `next_url`; there's a 20-page safety cap.
- Sales/stock rows are stamped with `veri_tarihi` and upserted. `gunluk_satis` uses `ON CONFLICT (...) DO NOTHING` for idempotency; columns are auto-added via `ensureColumns()` because the Migros payload shape can vary.

### `emailReport.js` — shared email module
Imported by **both** `server.js` and `agent.js` (single source of truth — don't duplicate email logic into either).
- `buildEmailData(pool, date)` — queries yesterday's sales, current-month sales, all-time cumulative sales, and latest stock. **Stock always uses `MAX(veri_tarihi)`**, not a hardcoded date, because stok data may lag behind the sales date.
- `buildEmailHTML(data)` — table-based HTML email (email-client-safe inline styles).
- `resendSend(...)` — sends via the **Resend HTTP API** (`api.resend.com`) using the native `https` module. This is deliberate: the deploy host (Render) blocks SMTP ports, and the `resend` npm package had connection issues here, so raw HTTPS on port 443 is used — the same pattern as the Migros API calls. From address is a verified domain (`rapor@kittycady.com`).
- `EMAIL_TO` supports a **comma-separated** list of recipients.

### `financeRoutes.js` + `invoiceAI.js` — P&L (Kâr/Zarar) modülü
- `financeRoutes.js` exports `financeRoutes(pool)` (Express router mounted at `/api` in server.js — **must stay registered before the SPA fallback**, so it's mounted at module scope right after pool creation) and `initializeFinanceTables(pool)` (called in `startServer`; idempotent CREATE TABLE + seed).
- Tables: `products` (SKU cards: birim_maliyet, komisyon_orani_override, koli_ici_adet), `expense_categories` (each mapped to a P&L block: SMM/KANAL/IADE_FIRE/PAZARLAMA/OPERASYONEL/PERSONEL/FINANSMAN/DIGER), `expenses`, `recurring_expenses`, `settings` (key-value: komisyon_orani=50, satis_kdv_orani=20, `satis_kdv_dahil=false` — NetSalesValue is VAT-exclusive).
- **Recurring expenses materialize on read** (`materializeRecurring`): every `GET /api/expenses` / `GET /api/pnl` inserts missing monthly rows with `ON CONFLICT (tekrarlayan_id, donem) DO NOTHING` (partial unique index). Templates are deactivated, never deleted (FK from materialized rows).
- P&L math lives server-side: `GET /api/pnl?from&to` (waterfall JSON), `/api/pnl/trend?months=12`, `/api/pnl/unit-economics?from&to` (per-box breakdown + breakeven), `/api/stok-sermayesi`. Sales queries CAST TEXT columns and guard with `"DateTransaction" ~ '^\d{4}-\d{2}-\d{2}'`.
- `invoiceAI.js` — `POST /api/fatura-analiz`: multer **memoryStorage** (file never touches disk), 15MB / pdf+jpg+png+webp whitelist, Anthropic `claude-opus-4-8` with `output_config.format` json_schema (no temperature — 400s on Opus 4.8). Returns parsed JSON only; saving always goes through user-approved `POST /api/expenses`. Requires `ANTHROPIC_API_KEY`. Şema tevkifat alanlarını da çıkarır (tevkifat_var/orani/tutari/sebebi/odenecek_tutar).
- **KDV Tevkifatı:** `expenses.tevkifat_orani` ("2/10" gibi), `tevkifat_tutari` (devlete sorumlu sıfatıyla ödenen = hesaplanan KDV × oran), `odenecek_tutar` (satıcıya fiilen ödenen = brüt − tevkifat). `hesaplaTevkifat()` oranı "pay/payda" olarak parse eder. **Cari borç = `SUM(COALESCE(odenecek_tutar, brut_tutar))`** — tevkifatlı faturada satıcıya brüt değil ödenecek tutar borçludur, banka ödemesi böylece mutabık olur. P&L'de gider hâlâ net üzerinden (tevkifat P&L'i etkilemez; sadece KDV'nin kime ödendiğini değiştirir). Tevkifat tüm kalemlere aynı oranda uygulanır (KDV'yle orantılı olduğu için satır toplamları doğru toplanır).
- Frontend: pages `Expenses.tsx` / `ProfitLoss.tsx` / `FinanceSettings.tsx` / `Banka.tsx` / `Cari.tsx`, api client `client/src/api/finance.ts`, types `client/src/types/finance.ts`, Turkish number input parsing in `client/src/utils/money.ts` (`parseTrNumber` — comma decimal). Sidebar is grouped (Migros / Finans) with localStorage-persisted collapse state.

### `bankParser.js` — banka ekstresi (Excel) ayrıştırıcı
- `parseBankStatement(buffer)` → `{account: {iban, unvan, hesap_adi, banka_adi, devreden_bakiye}, transactions: [...]}`. Türk banka ekstresi formatı: üstte etiket(A sütunu)/değer(C sütunu) meta blok, sonra `İşlem Tarihi` başlık satırı, ardından hareketler.
- **Türkçe karakter tuzağı:** başlık/etiket eşleştirmede `İ`/`ş`/`ı` yüzünden düz `toLowerCase` başarısız olur → `asciiKey()` (NFD + diakritik sıyırma) kullanılıyor. `toLocaleLowerCase('tr')` KULLANMA (`I`→`ı` yapar).
- Banka adı IBAN'ın 5 haneli banka kodundan türetilir (`BANK_CODES` map). B/A = Alacak(giriş,+)/Borç(çıkış,−); `Tutar` zaten işaretli.
- **Mükerrer önleme:** `satir_hash = sha1(iban|tarih|tutar|bakiye|fis_no|aciklama)`. `Bakiye` yürüyen bakiye olduğu için hesap içinde her satırı benzersizleştirir; unique index `(bank_account_id, satir_hash)` + `ON CONFLICT DO NOTHING` çakışan tarih aralıklı yüklemeleri güvenle atlar.
- `extractKarsiTaraf()` açıklamadan alıcı/gönderen adını çeker (cari eşleştirme önerisi için).

### Banka + Cari Hesaplar modülleri (financeRoutes.js)
- **Banka:** `bank_accounts` (IBAN unique), `bank_transactions`. `POST /api/banka/yukle` (multer memoryStorage, .xls/.xlsx), `/api/banka/hesaplar`, `/api/banka/hareketler`, `POST /api/banka/hareket/:id/cari` (ödemeyi cariye eşle), `DELETE /api/banka/hesaplar/:id` (CASCADE).
- **Cari:** `cari_accounts` (unique index on `LOWER(ad)`). `expenses.cari_id` FK — gider create/update'te tedarikçi adından `findOrCreateCari` ile otomatik bağlanır; `initializeFinanceTables` mevcut tedarikçileri backfill eder. `/api/cari` (borç = SUM expenses.brut, ödeme = SUM(-bank_tx.tutar), bakiye = borç−ödeme), `/api/cari/:id` (fatura + ödeme detayı), POST/PUT.
- Banka yükleme sırasında karşı taraf mevcut bir cari adıyla eşleşirse otomatik bağlanır; eşleşmeyen çıkışlar Banka sayfasından manuel/tek-tıkla (`+ oluştur`) eşleştirilir.
- **Banka masrafı:** `bank_transactions.banka_masrafi` boolean. Eşleştirme dropdown'unda "🏦 Banka Masrafı" seçeneği (EFT ücreti/BSMV gibi). Masraf işaretli hareketler `computePnl`'de OPERASYONEL gidere eklenir (`SUM(-tutar)`); cari ödemeleri P&L'e GİRMEZ (sadece nakit hareketi, çift sayımı önlemek için — faturalar zaten accrual gider). `POST /api/banka/hareket/:id/cari` gövdesi `{cari_id, masraf}` alır (masraf=true → cari_id null).
- **Cari silme:** `DELETE /api/cari/:id` — bağlı expenses/bank_transactions cari_id'lerini NULL yapıp cariyi siler (kayıtlar silinmez). UI'da liste satırında 🗑 ve ekstre başlığında Sil butonu.

### `client/` — React 19 + Vite + TypeScript + Tailwind SPA
- Single-page app with **manual page switching via `useState`** in `App.tsx` (no router). Pages live in `client/src/pages/`.
- Data fetched through `client/src/api/migros.ts`, which hits the server's `/api/db-*` endpoints.
- Tailwind custom colors: `ac: #C0392B` (Active Carbon), `mb: #1A3A5C` (Marseille Breeze), `sidebar: #1A1A2E`.

## Key domain facts

- **Two tracked SKUs** (hardcoded in `emailReport.js`): `41075315` = Active Carbon 5L, `41075312` = Marseille Breeze 5L (Kittycady cat litter).
- **Stok table column names come from the Migros payload in Turkish**, and are the frequent source of bugs. Store identity is `TESLIM_NOKTASI_ID` (delivery point), quantity is `STOK_MIKTARI`, SKU is `SATICI_URUN_KODU`, product name is `URUN_SATICI_ADI`. There is **no** `MAGAZA_NO`/`StoreNumber` column — code that assumes those will silently produce zeros.
- `gunluk_satis` uses different (English) column names: `SupplierItemNumber` (SKU), `QuantitySold`, `NetSalesValue`, `StoreNumber`, `DateTransaction`.
- **Date format hazard:** `DateTransaction` should be `YYYY-MM-DD`. Excel imports / older records sometimes land as `MM/DD/YYYY HH:MM:SS`; `normalizeDateStr()` in `agent.js` fixes new inserts, and `/api/fix-date-format` repairs existing rows.

## Deployment

Deployed on **Railway** since 2026-12-02 (project `Migros DB`, region `sfo`, same project as the Postgres service, repo `brkyngn/migros-dashboard` connected so every push to `main` redeploys). URL: `https://migros-dashboard-production.up.railway.app`. Build/start via `nixpacks.toml` → `npm install && npm run build`, then `npm start`. Node 20 (`.node-version`, `.nvmrc`). `docker-compose.yml` exists but is legacy/unused.

> **Previously on Render**, because Railway's IPs were blocked by the Migros API. **That is no longer true** and the move back was verified by measurement: from Railway `sfo`, DNS/TCP/TLS to `api-prod.migros.com.tr` all succeed, an unauthenticated probe returns HTTP 400 from Migros's own Kong gateway, and a real login returns `✅ Migros Login başarılı`. Migros has **no per-customer IP allowlist** (a home IP gets the same 400), so Railway's Pro-plan static outbound IPs are **not** needed.

`DATABASE_URL` is a Railway reference (`${{Postgres.DATABASE_URL}}`) resolving to `postgres.railway.internal:5432` — private networking, unlike Render which connected over the public internet.

Required env vars: `DATABASE_URL`, `MIGROS_USERNAME`, `MIGROS_PASSWORD`, `SATICI_ID`, `RESEND_API_KEY`, `EMAIL_TO`, `EMAIL_FROM`, `PORT`, `ANTHROPIC_API_KEY` (fatura AI), `AGENT_ENABLED`.

**`AGENT_ENABLED`** (added 2026-12-02, `agent.js`): defaults to **on**; set it to the string `false` and the scheduler never starts — `agent.js` logs a pause line and exits 0, leaving `server.js` running under `concurrently`. Use it whenever two environments run in parallel: two `agent.js` processes hitting Migros collide with the API's **15-minute cooldown** (consecutive fetches lock the session) and each sends its own copy of the daily report email.

**Known defect:** the scheduler's success flags (`satisBasarili`, `stokBasarili`, `emailGonderildi`) live only in process memory, so **any mid-day restart re-fetches and re-sends the daily report email**. They should be seeded from `cekme_loglari` for the current TR date.

Railway CLI is not installed globally; use `npx -y @railway/cli@latest …`. `railway up` (local upload) hangs at "Indexing"; connect the repo with `railway service source connect --repo … --branch main` instead.

## Debugging / verification

- `GET /api/health` — liveness.
- `GET /api/debug/stok-schema` — dumps the live `stok` table columns + a sample row. Use this first whenever stock values come back zero; the cause is almost always a column-name mismatch in `emailReport.js`.
- `POST /api/trigger-email` — send the report on demand to verify email content end-to-end.
- `cekme_loglari` table + the process console logs record every fetch/email attempt (`BAŞARILI` / `HATA`).
