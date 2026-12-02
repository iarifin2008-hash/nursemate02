import { useState } from 'react';
import { Check, Copy, Database, KeyRound, RefreshCw, ShieldCheck } from 'lucide-react';
import { SUPABASE_SETUP_SQL } from '../lib/supabaseSql.ts';

interface SetupPageProps {
  onRetry: () => Promise<void>;
  schemaOnly?: boolean;
}

export function SetupPage({ onRetry, schemaOnly = false }: SetupPageProps) {
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);

  const handleCopySql = async () => {
    await navigator.clipboard.writeText(SUPABASE_SETUP_SQL);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleRetry = async () => {
    setChecking(true);
    try {
      await onRetry();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6FAF9] dark:bg-[#0B1317] text-slate-900 dark:text-slate-100 px-4 py-10">
      <div className="max-w-3xl mx-auto space-y-8">
        <div className="space-y-2">
          <div className="flex items-center gap-2.5 text-teal-700 dark:text-teal-300">
            <ShieldCheck className="w-6 h-6" aria-hidden="true" />
            <span className="font-display font-bold text-lg">NurseMate</span>
          </div>
          <h1 className="text-3xl font-display font-bold tracking-tight">
            {schemaOnly ? 'Tabel Database Supabase Belum Dibuat' : 'Konfigurasi Supabase Diperlukan'}
          </h1>
          <p className="text-slate-600 dark:text-slate-300 text-base leading-relaxed">
            {schemaOnly
              ? 'Kunci Supabase sudah terhubung, namun tabel aplikasi (seperti profiles, modules, dan osce_stations) belum ditemukan. Jalankan skrip SQL di bawah sekali saja di Supabase SQL Editor.'
              : 'NurseMate menyimpan akun, modul belajar, flashcard, jadwal, dan riwayat OSCE secara aman per pengguna di proyek Supabase Anda. Lengkapi 2 langkah berikut agar aplikasi siap digunakan.'}
          </p>
        </div>

        <div className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6">
          {!schemaOnly && (
            <>
              <div className="flex items-start gap-4">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0 font-mono font-semibold">
              1
            </div>
            <div className="space-y-2">
              <h2 className="font-display font-semibold text-lg flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-teal-600" aria-hidden="true" />
                Isi SUPABASE_URL dan SUPABASE_ANON_KEY di Secrets
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Buka Supabase Dashboard Anda → <strong>Project Settings → API</strong>, salin <strong>Project URL</strong> dan <strong>anon public key</strong>, lalu tambahkan ke <strong>Settings → Secrets</strong> pada panel AI Studio dengan nama:
              </p>
              <div className="grid sm:grid-cols-2 gap-3 pt-1">
                <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 font-mono text-xs">
                  SUPABASE_URL
                </div>
                <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 font-mono text-xs">
                  SUPABASE_ANON_KEY
                </div>
              </div>
              <p className="text-xs text-rose-600 dark:text-rose-400">
                Penting: Jangan pernah memasukkan <code>service_role</code> key. Cukup gunakan anon public key karena semua tabel sudah dilindungi Row Level Security (RLS).
              </p>
            </div>
          </div>

          <hr className="border-slate-100 dark:border-slate-800" />
            </>
          )}

          <div className="flex items-start gap-4">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0 font-mono font-semibold">
              {schemaOnly ? '1' : '2'}
            </div>
            <div className="space-y-3 flex-1 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display font-semibold text-lg flex items-center gap-2">
                  <Database className="w-4 h-4 text-teal-600" aria-hidden="true" />
                  Jalankan Skema SQL di Supabase SQL Editor
                </h2>
                <button
                  type="button"
                  onClick={handleCopySql}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copied ? 'SQL Tersalin' : 'Salin Skrip SQL'}
                </button>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Skrip ini idempoten (aman dijalankan ulang) dan membuat seluruh tabel, indeks, RLS per pengguna, serta bucket Storage privat <code className="font-mono">modules</code>.
              </p>
              <pre className="max-h-56 overflow-auto rounded-xl bg-slate-950 text-slate-100 p-4 text-xs font-mono leading-relaxed border border-slate-800">
                {SUPABASE_SETUP_SQL}
              </pre>
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end">
            <button
              type="button"
              onClick={handleRetry}
              disabled={checking}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
              {checking ? 'Memeriksa...' : 'Periksa Ulang Koneksi'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
