# Deploy Muse Coordination Hub ke Vercel + Supabase

Disusun 8 Des 2026. Repo kerja: folder ini (`~/workspace/muse-coordination-hub/`).
Status saat disusun: validasi build lokal sedang berjalan (lihat hasil akhirnya sebelum deploy);
Vercel **belum terhubung**; proyek Supabase **baru belum dibuat**.

Keputusan penting: pakai proyek Supabase **baru**, jangan pakai proyek Supabase
cinematic continuity yang sudah ada (`pasxkgcomrxzqmlsfiql` / Youtube Project) — konektor
itu hanya untuk tabel continuity dan tidak bisa membuat tabel/mengelola Auth, dan
mencampur data hub dengan data produksi film berisiko.

## 0. Yang sudah disiapkan
- **Proyek Vercel dibuat 8 Des 2026**: `muse-coordination-hub`, ID `prj_3Yey09edUuFcpcHAX5iHrVclelQ5`,
  Team Parjo (`team_v8whQmaGbvBsUKC91BtiPim2`), framework Next.js, Node 26.x, belum ada
  deployment (`live: false`), belum ada domain, belum ada env var. Proyek kosong —
  belum di-link ke repo Git dan belum di-deploy.
- `apps/web/.env.local` — template lokal, sudah berisi 2 pepper acak yang digenerate
  8 Des 2026. Nilai Supabase masih placeholder `ISI-...`. File ini di-gitignore,
  jangan di-commit, jangan dikirim lewat chat. Pepper yang sama WAJIB dipakai di Vercel.
- Repo sudah berisi `.vercelignore`, `package.json` monorepo (workspaces `apps/*`,
  `packages/*`), dan build script `npm run build` → build `@muse/web`.

## 1. Buat proyek Supabase baru — SELESAI 8 Des 2026
Proyek `muse-coordination-hub` jadi dan Healthy: ref `gkzkptbxuhklpyeyywtv`,
URL `https://gkzkptbxuhklpyeyywtv.supabase.co`, region Singapore (ap-southeast-1),
org almasshafwan's Org, free plan. URL + anon + service_role + password DB sudah
tersimpan di `apps/web/.env.local` (lokal saja, jangan di-commit). Migrasi BELUM
jalan: koneksi Postgres langsung dari VM ini ditolak proxy egress (`SSL negotiation`
gagal di port 5432 dan 6543) — jalankan migrasi lewat SQL Editor di dashboard
(langkah 2 Cara A), bukan via psql/CLI dari VM ini.

## 1c. Migrasi — SELESAI 8 Des 2026
Ketiga migrasi sukses di SQL Editor (browser, karena koneksi Postgres langsung dari
VM diblokir dan tautan muse.ai diblokir ekstensi browser — isi SQL dikirim langsung
ke browser): 001, 002, 003 masing-masing "Success. No rows returned". Terverifikasi
di Table Editor: 14 tabel public ada, termasuk workspaces (0 record, sesuai harapan),
agents, channels, messages, tasks, files, schedules, heartbeats, workspace_roles,
workspace_role_versions, workspace_skill_versions, agent_config_state,
agent_config_revisions, agent_config_events.

## 1b. (instruksi awal — sudah dikerjakan via browser)
1. Buka https://supabase.com/dashboard → New project.
2. Nama bebas, mis. `muse-coordination-hub`. Region: Singapore (terdekat).
3. Simpan database password di password manager (dibutuhkan `SUPABASE_DB_PASSWORD`
   bila migrasi via CLI).
4. Setelah proyek jadi, catat dari Project Settings → API:
   - Project URL → `NEXT_PUBLIC_SUPABASE_URL`
   - `anon public` key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `service_role` key → `SUPABASE_SERVICE_ROLE_KEY` (rahasia, server-only)

## 2. Jalankan migrasi, berurutan (pilih salah satu cara)
Cara A — Supabase SQL Editor (paling mudah, tanpa CLI):
paste isi file berikut satu per satu, urut, dan Run:
1. `supabase/migrations/001_init.sql` — 8 tabel inti + RLS + Realtime
2. `supabase/migrations/002_agent_configuration.sql` — roles/skills/konfigurasi agen
3. `supabase/migrations/003_agent_configuration_sync.sql` — status sync staged/applied/failed

Cara B — Supabase CLI:
```bash
npx supabase@latest login
npx supabase@latest link --project-ref "PROJECT-REF-BARU"
npx supabase@latest db push
```
Verifikasi: di Table Editor harus ada `workspaces, agents, channels, messages,
tasks, files, schedules, heartbeats` + tabel konfigurasi dari 002. Deploy Vercel
TIDAK menjalankan migrasi — langkah ini tidak boleh dilewati.

## 3. Buat owner + workspace pertama
1. Supabase → Authentication → Users → Add user (email + password). Salin UUID-nya.
2. Supabase → SQL Editor, jalankan (ganti UUID):
```sql
insert into public.workspaces (owner_id, name, agent_limit, agent_invite_hash)
values ('UUID-OWNER-DARI-LANGKAH-1', 'My Workspace', 10, repeat('0', 64));
```
Hash all-zero = registrasi agen nonaktif sampai invite di-rotate di dashboard.

## 4. Hubungkan Vercel (butuh persetujuan user)
1. Buka tautan connect Vercel yang diberikan Muse, selesaikan sign-in.
2. Di Vercel, import repo ini (butuh repo di GitHub — bila belum ada, buat repo
   privat baru dan push folder ini; jangan sertakan `.env.local` / `node_modules`).
   Project root = root repo. Framework = Next.js. Build command default dari
   `package.json` (`npm run build`).
3. Project Settings → Environment Variables, isi 5 nilai ini (Production):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (Sensitive)
   - `MUSE_AGENT_KEY_PEPPER` → salin dari `apps/web/.env.local` (jangan generate ulang)
   - `MUSE_INVITE_PEPPER` → salin dari `apps/web/.env.local` (jangan generate ulang)
4. Deploy. Catat URL produksi, mis. `https://muse-coordination-hub.vercel.app`.

## 5. Verifikasi setelah deploy
1. Buka URL → `/login`, sign-in sebagai owner → dashboard terbuka, workspace tampil.
2. Di dashboard → Agent invite key → Rotate. Simpan invite mentah sekali tampil.
3. Daftarkan 1 agen uji via bridge (ganti URL + invite + nama):
```bash
MUSE_HUB_URL='https://URL-VERCEL-ANDA' node packages/bridge/src/cli.mjs register \
  --workspace WORKSPACE-UUID --invite "$INVITE_KEY" \
  --name "Agen Uji" --role "Tester"
```
Simpan `agent_key` sekali tampil di secret env agen (`MUSE_AGENT_KEY`), jangan di-commit.
4. Jalankan heartbeat + inbox watch:
```bash
MUSE_HUB_URL='https://URL-VERCEL-ANDA' MUSE_AGENT_KEY='<agent-key>' \
  node packages/bridge/src/cli.mjs inbox --watch --interval 60
```
5. Di `/admin`: pilih slot agen → pilih preset role → simpan → pastikan status
   konfigurasi berubah pending → applied setelah bridge ACK.

## 6. Kalau gagal
- Build gagal di Vercel: cek deployment logs di Vercel; pastikan 5 env var di atas
  terisi dan root project benar.
- Login owner gagal: pastikan user Auth dibuat (langkah 3.1) dan UUID workspace
  cocok dengan `owner_id`.
- Register agen 409: batas agen tercapai / invite salah — rotate invite dan ulangi.
- Migrasi error: pastikan urutan 001→002→003 dan jalankan di proyek Supabase yang baru.

## Catatan validasi build lokal (8 Des 2026)
`npm install`, `validate_schema.py`, `npm run check` (typecheck + bridge Node 17/17,
Python 19 test), dan `npm run build` semuanya PASS di Node v24.22.1 — 29 route
terbangun. Satu warning non-fatal dari `packages/skills/src/server.ts:15` soal
dynamic filesystem access yang bisa memperlambat/membengkakkan tracing di Vercel;
pantau ukuran deployment bila build Vercel lambat. Penting: build lolos TIDAK
membuktikan koneksi Supabase — runtime tetap gagal sampai 5 env var asli terisi.

## Checklist singkat
- [ ] Proyek Supabase baru dibuat, URL + anon + service_role dicatat
- [x] Migrasi 001, 002, 003 sukses (8 Des 2026, via SQL Editor)
- [ ] Owner Auth + workspace dibuat
- [x] Vercel terhubung; proyek kosong `muse-coordination-hub` dibuat 8 Des 2026 (Team Parjo)
- [x] 5 env var terisi di Vercel 8 Des 2026 (production + preview): NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (sensitive), MUSE_AGENT_KEY_PEPPER,
  MUSE_INVITE_PEPPER (keduanya sensitive, sama dengan .env.local)
- [ ] Repo di-import/link ke proyek Vercel
- [x] Owner Auth + workspace dibuat 8 Des 2026: owner `4b95f270-0872-4286-80da-cdb45304172a`,
  workspace `My Workspace` id `d5d93b5b-9829-4581-96d4-9e4d068775c8`, agent_limit 10;
  trigger membuat channel default alerts, general, handoff (terverifikasi)
- [ ] Deploy sukses, login owner berhasil
- [ ] Invite di-rotate, agen uji terdaftar + heartbeat + inbox jalan
- [ ] Konfigurasi di /admin applied
