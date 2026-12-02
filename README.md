# NurseMate — Asisten Belajar Keperawatan

NurseMate adalah aplikasi web belajar keperawatan lengkap berbahasa Indonesia untuk membantu mahasiswa keperawatan memahami modul kuliah, melatih soal UKMPPN/NCLEX, mengulang materi lemah dengan flashcard SM-2, berlatih OSCE secara lisan, serta mengatur jadwal kuliah, KRS, dan sesi fokus Pomodoro.

## Fitur Utama

- **Autentikasi & Privasi Data (Supabase Auth + RLS)**: Daftar, masuk, atur ulang kata sandi, dan penyimpanan data terisolasi per pengguna.
- **Modul & Ringkasan Berlapis**: Unggah banyak file (`PDF`, `DOCX`, `PPTX`, `TXT`, `MD`, maks. 20 MB/file) dengan pemecahan bab otomatis, menghasilkan inti 1 menit, ringkasan lengkap berpenanda (`dari modul` / `tambahan AI`), peta konsep interaktif, tabel perbandingan, mnemonik, kaitan klinis, dan daftar istilah.
- **Animasi & Ilustrasi Klinis**: Pemutar adegan SVG animasi CSS/SMIL berlabel Bahasa Indonesia (disanitasi dengan DOMPurify) serta generator ilustrasi gambar AI.
- **Latihan Soal & Flashcard SM-2**: Pilihan ganda UKMPPN/NCLEX, kasus klinis, SATA, benar-salah, isian singkat, analisis topik lemah, soal remedial otomatis, dan penjadwalan pengulangan berjarak SM-2.
- **Simulasi OSCE Suara (Dua Tahap + Mode Live)**:
  - Ekstraksi checklist dari modul/teks beserta editor kata kunci sinonim, urutan wajib, dan penanda kritis.
  - Penilaian instan lokal (`src/lib/osceMatcher.js`) dengan stemmer Bahasa Indonesia, toleransi salah ketik, dan deteksi negasi, dilanjutkan verifikasi makna oleh Gemini (`osceEvaluator.ts`) maupun mode Live API (`gemini-3.8-live` via relay WebSocket server).
  - Mode Latihan & Mode Ujian, analisis kecepatan bicara (WPM), kata pengisi, jeda panjang, umpan balik suportif, serta riwayat progres.
- **Jadwal, Pengingat & KRS**: Tampilan minggu/bulan/agenda, pengingat ganda, ekspor `.ics`, ekstraksi KRS dari PDF/foto, analisis topik mata kuliah, serta generator rencana belajar.
- **Pomodoro Berbasis Waktu Nyata**: Perhitungan delta `Date.now()` agar akurat di tab latar belakang, mode fokus penuh, dan grafik statistik mingguan.
- **Agen Pencari Klinis (Tanya AI)**: Mode "Dari Modul Saya" dan mode "Dari Web + PubMed" dengan sitasi bernomor dan tanda bahaya klinis.

## Variabel Lingkungan / Secrets

Konfigurasikan variabel berikut pada panel **Settings → Secrets** (atau `.env` lokal untuk pengembangan):

- `GEMINI_API_KEY`: Kunci API Gemini (hanya diakses di server Node/Express, tidak pernah dikirim ke browser).
- `SUPABASE_URL`: Project URL dari Supabase Dashboard (`Project Settings → API`).
- `SUPABASE_ANON_KEY`: `anon public` key dari Supabase Dashboard (aman untuk klien karena dilindungi RLS). Jangan pernah memasukkan `service_role` key.

## Cara Setup Supabase

1. Buat proyek baru di [Supabase](https://supabase.com).
2. Buka **SQL Editor** dan jalankan skrip SQL yang tersedia di halaman **Setup** aplikasi (atau pada panduan skema NurseMate). Skrip bersifat idempoten dan akan membuat seluruh tabel, indeks, trigger profil, kebijakan RLS, serta bucket Storage privat `modules`.
3. Isi `SUPABASE_URL` dan `SUPABASE_ANON_KEY` pada Secrets.

## Arsitektur

- **Klien**: React 19, TypeScript, Tailwind CSS v4, Framer Motion (`motion/react`), Lucide Icons, DOMPurify.
- **Server**: Node.js + Express (`server.ts`), Multer, Mammoth (DOCX), JSZip (PPTX), WebSocket (`ws`) untuk relay Gemini Live API, serta `express-rate-limit` per pengguna.
- **Konfigurasi Model AI**: Dipusatkan di `server/config/models.ts` (`gemini-4-hydrogen` sebagai default, `gemini-3.1-pro-preview` untuk Mode Teliti, `gemini-3.1-flash-lite-image` untuk ilustrasi, `gemini-3.8-live` untuk OSCE Live, dan `gemini-3.5-transcribe` untuk transkripsi cadangan).

## Menjalankan Pengujian & Build

```bash
# Jalankan seluruh unit test (OSCE matcher/live + Vitest)
npm test

# Jalankan pemeriksaan tipe TypeScript
npm run lint

# Build produksi
npm run build
```

## Batasan yang Diketahui

1. **Pengenalan Suara Browser**: Web Speech API (`id-ID`) bekerja optimal di Chrome/Edge desktop maupun Android. Pada browser yang tidak mendukung, sistem beralih ke perekaman `MediaRecorder` + transkripsi server saat selesai.
2. **Pengingat Jadwal**: Pengingat toast dan Notification API berbunyi selama tab aplikasi NurseMate terbuka di browser.
3. **Akurasi Medis**: Konten ringkasan, jawaban AI, dan penilaian OSCE ditujukan untuk membantu belajar mahasiswa keperawatan dan **bukan pengganti keputusan klinis** maupun penilaian dosen penguji sesungguhnya.
