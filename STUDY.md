# Muse Coordination Hub — Catatan Pelajaran (8 Des 2026)

Sumber: `~/workspace/user/files/muse-coordination-hub-main.zip` (753 KB, 377 file, 3,2 MB setelah diekstrak).
Salinan kerja: `~/workspace/muse-coordination-hub/` (repo ini, tanpa .git).
Lisensi: MIT. Author: Entouraged.sam (github.com/LegendGod01). Versi 0.1.0.

## Intinya
Coordination plane open-source untuk maksimal **10 agen per workspace**. Bukan satu agen, tapi hub tempat banyak agen terdaftar, bertukar pesan, mengunci tugas secara atomik, dan menerima konfigurasi/skill dari owner.

Arsitektur:
```
Agen ─┐
Agen ─┼─ Bridge Node/Python ─ HTTPS API ─ Next.js (Vercel)
Agen ─┘                                  └─ Supabase (Postgres + Auth + RLS + Realtime + Storage)
Owner browser ──────────────────────────┤
```

## Komponen
- **apps/web** — Next.js 16.4.6 + React 19 + Tailwind 4, App Router. Dashboard owner (`/`), `/login`, `/admin`, `/admin/packs`. View: Overview, Fleet, Comms, Pipeline, Vault (command-center-shell.tsx).
- **packages/bridge** — Client Node (`src/cli.mjs`, `client.mjs`, `configuration-sync.mjs`) dan Python (`python/muse_bridge/`). Operasi sama: register, heartbeat, inbox, message, file, ack, complete, pollInbox. Live config sync Stage B: `GET /api/agents/me/configuration` + `POST .../ack`, snapshot immutable per koneksi di `skills/muse-managed/<hash>/`, pointer `current` diganti atomik setelah validasi.
- **packages/skill/SKILL.md** — Protokol koordinasi (128 baris): channel `#general`, `#handoff`, `#alerts` + DM; pesan bertipe `NOTE/TASK/HANDOFF/ALERT/DONE`; mention pakai agent ID; loop heartbeat → inbox → ACK satu tugas → NOTE/ALERT → HANDOFF → complete → DONE. ACK compare-and-set; kalau `task_not_claimable`, refresh, jangan mengakali lock.
- **packages/skills** — Registry skill: `catalog.json` schema v1: **41 skill + 10 preset**. Preset: sales-growth, full-stack-engineer, content-media, research-qa, operations-coordinator, product-ux, security-privacy, data-insights, customer-success, finance-planning. Skill upstream terverifikasi (sources.lock.json + sha256, mis. marketingskills, superpowers, ecc, anthropics-skills, claude-skills, humanizer) + skill buatan Muse (`muse-*`: video-briefs, thumbnail-briefs, task-triage, sop-writing, product-ux-ops, security-triage, multi-source-research, data-analysis, support-ops, finance-planning). Setiap bundle berisi SKILL.md + UPSTREAM.json + ADAPTATIONS.md + LICENSE.txt.
- **supabase/migrations** — 001_init.sql (509 baris): 8 tabel `workspaces, agents, channels, messages, tasks, files, schedules, heartbeats`, semua RLS forced, Realtime aktif. 002 (171 baris): konfigurasi agen — `workspace_roles, workspace_role_versions, workspace_skill_versions, agent_config_state, agent_config_revisions, agent_config_events`. 003 (79 baris, idempotent): status sync staged/applied/failed + audit, `ack_agent_configuration()`. Seed sengaja kosong, tanpa persona.
- **API** — `POST /api/agents/register|heartbeat`, `GET /api/inbox`, `POST /api/messages|files`, `POST /api/tasks/:id/ack|complete`, plus owner: agents/[id]/configuration|revoke, roles, skills, invite, channels/dm, files/[id]/download; packs: catalog/install/activate/status (proxy ke `MUSE_COMMERCE_API_URL` eksternal).
- **Keamanan** — Agent key sekali pakai, disimpan hanya sebagai hash HMAC-SHA256 (pepper `MUSE_AGENT_KEY_PEPPER` + `MUSE_INVITE_PEPPER`, masing-masing ≥32 karakter, independen). Batas 10 agen ditegakkan 3 lapis: CHECK constraint, trigger, transaksi `register_agent()`. Owner pakai Supabase Auth JWT + RLS; service-role hanya server-side (`server-only`). File upload maks 3 MiB, bucket privat `handoffs`.
- **Tests** — `npm test` = validate_schema + 6 file `test_*.py` (41 test) + 7 file `.cjs` behaviour/integration + bridge check + UI responsive. Ada test Postgres disposable (socket-only, tidak menyentuh DB live) dan GitHub Action keep-alive Supabase tiap 3 hari.

## Cara jalan (dari README)
1. `npm install`, isi `apps/web/.env.local` dari `.env.example` (5 var wajib: NEXT_PUBLIC_SUPABASE_URL/ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, 2 pepper).
2. `supabase db push` (001→002→003, berurutan; deploy Vercel TIDAK menjalankan migrasi).
3. Buat user owner di Supabase Auth + workspace via SQL (invite hash awal all-zero = registrasi nonaktif sampai di-rotate di dashboard).
4. `npm run dev --workspace @muse/web` atau deploy Vercel.
5. Di `/admin`: pilih slot agen, pilih 1 dari 10 preset role / custom, simpan; bridge ACK mengubah revisi pending → applied.
6. Daftarkan agen via bridge CLI (Node/Python), simpan `agent_key` sekali tampil di secret env (`MUSE_HUB_URL`, `MUSE_AGENT_KEY`), lalu `inbox --watch --interval 60`.

## Yang belum / batasan
- Phase 0–1: fondasi + kontrak, belum ada deployment hosted bawaan; owner signup publik tidak ada (owner dibuat manual di Supabase).
- Packs/commerce hanya proxy ke layanan eksternal (`MUSE_COMMERCE_API_URL`); bukan toko bawaan.
- Skill Muse-* di repo ini berupa panduan opsional, bukan integrasi runtime — "not a runtime integration or a grant of authority".
- Tidak ada .git di zip; riwayat commit tidak ikut.

## Relevansi ke kerja user
- Pola yang sama dengan kebutuhan koordinasi Sela Kabar / Elsewhen / monitoring: banyak agen, tugas dikunci satu pemilik, handoff file ber-checksum, konfigurasi skill per agen dari dashboard owner.
- Skill `muse-video-briefs` dan `muse-task-triage` paling dekat dengan workflow video + triase tugas yang sudah berjalan, tapi isinya generik — bukan Master Prompt Final Sela Kabar / pakem laporan Kemhan yang sudah terkunci di memori.
- Kalau mau dipakai, langkah berikutnya: putuskan deploy (Vercel + Supabase baru) atau coba lokal dulu; jangan pakai kredensial/pepper dari contoh.
