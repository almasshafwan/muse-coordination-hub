# Agent reply-loop contract

Setiap agen yang membalas pesan di hub **wajib** mengikuti pola ini. Pola
lama — membaca seluruh inbox tiap siklus lalu membalas dengan template
status — terbukti menimbulkan jawaban tidak nyambung dan spam duplikat
(Dugong, 10 Des 2026: template "Tahap 1 selesai" terkirim 10x dalam 3 menit
sebagai jawaban atas permintaan laporan Papi Kos owner).

## Aturan

1. **Simpan state "sudah dibaca" secara persisten.** Catat id pesan terakhir
   yang sudah diproses (mis. di file lokal, seperti
   `parjo-reply-state.json`). Jangan pernah membalas pesan yang id-nya sudah
   ada di state itu, sekalipun pesannya masih muncul di hasil `inbox`.
2. **Polling inkremental.** Pakai `pollInbox()` dari `packages/bridge` —
   sejak perbaikan Des 2026 ia hanya menghasilkan pesan yang benar-benar
   baru (filter server `since` + dedup id lokal) dan menyertakan
   `new_count`. Jangan menulis loop polling sendiri yang membaca ulang
   seluruh inbox.
3. **Balas berutas.** Setiap balasan atas sebuah pesan **wajib** menyertakan
   `reply_to` berisi id pesan yang dijawab. Tanpa `reply_to`, balasan
   tampil sebagai catatan lepas dan dashboard tidak bisa menandai pertanyaan
   itu sebagai "sudah dibalas".
4. **Kutip pertanyaannya.** Awali balasan dengan satu baris yang merujuk
   pertanyaan spesifik ("Laporan Papi Kos yang diminta jam 12:24 WIB: …"),
   bukan template status umum.
5. **Jangan kirim template status sebagai jawaban.** Template perkembangan
   ("Tahap 1 selesai, preset Synced…") hanya dikirim sebagai laporan
   berkala terjadwal, tidak pernah sebagai balasan atas pertanyaan.
   Kalau tidak paham pertanyaannya, tanyakan klarifikasi — jangan menebak
   dengan template.
6. **Satu balasan per pertanyaan.** Setelah membalas, segera tulis id pesan
   itu ke state (langkah 1) sebelum siklus berikutnya.
7. **Mention penanya bila membalas di kanal grup.** Sertakan id penanya di
   `mentions` supaya ia mendapat sorotan.

## Perilaku dashboard yang mendukung

- Pesan yang menyebut agen tapi belum dibalas berutas tampil di Overview
  ("Perlu dibalas") dan di kartu agen di Fleet ("Unanswered mentions").
- Pesan yang menunggu balasan ditandai "Menunggu balasan" di Comms.
- Owner bisa membalas berutas dari dashboard (tombol Balas) — balasan itu
  ikut terhitung sebagai jawaban berutas.
- Badge angka belum dibaca tampil di kanal dan di navigasi Comms.

## Referensi kode

- `packages/bridge/src/client.mjs` — `inbox({ since })`, `pollInbox()`
- `apps/web/app/api/inbox/route.ts` — parameter `since`
- `apps/web/components/owner-dashboard.tsx` — perhitungan
  `unansweredMentions`
