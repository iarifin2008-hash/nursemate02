import { useMemo, useState, type FormEvent } from 'react';
import { Eye, EyeOff, HeartPulse, Lock, Mail, User, ArrowRight, CheckCircle2, AlertCircle } from 'lucide-react';
import { getSupabaseClient } from '../lib/supabaseClient.ts';

interface AuthPageProps {
  onSuccessNotice?: string;
}

function getPasswordStrength(pw: string): { score: number; label: string; colorClass: string } {
  if (!pw) return { score: 0, label: 'Belum diisi', colorClass: 'bg-slate-200 dark:bg-slate-800' };
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;

  if (pw.length < 8) return { score: 1, label: 'Terlalu pendek (min. 8 karakter)', colorClass: 'bg-rose-500' };
  if (score <= 2) return { score: 2, label: 'Cukup', colorClass: 'bg-amber-500' };
  if (score === 3) return { score: 3, label: 'Baik', colorClass: 'bg-teal-500' };
  return { score: 4, label: 'Sangat kuat', colorClass: 'bg-emerald-600' };
}

function translateAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'Email atau kata sandi tidak sesuai. Periksa kembali lalu coba lagi.';
  if (m.includes('email not confirmed')) return 'Email Anda belum dikonfirmasi. Buka kotak masuk atau folder spam email Anda untuk mengklik tautan konfirmasi.';
  if (m.includes('user already registered')) return 'Email ini sudah terdaftar. Silakan masuk menggunakan kata sandi Anda.';
  if (m.includes('password should be at least')) return 'Kata sandi minimal 8 karakter.';
  if (m.includes('rate limit')) return 'Terlalu banyak percobaan. Tunggu sebentar sebelum mencoba lagi.';
  return message;
}

export function AuthPage({ onSuccessNotice }: AuthPageProps) {
  const [tab, setTab] = useState<'login' | 'register' | 'reset'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState(onSuccessNotice || '');

  const strength = useMemo(() => getPasswordStrength(password), [password]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    const supabase = getSupabaseClient();
    if (!supabase) {
      setErrorMsg('Koneksi Supabase belum siap. Muat ulang halaman.');
      return;
    }

    if (tab === 'reset') {
      if (!email.trim()) {
        setErrorMsg('Masukkan alamat email akun Anda.');
        return;
      }
      setLoading(true);
      try {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin,
        });
        if (error) throw error;
        setInfoMsg('Tautan atur ulang kata sandi telah dikirim ke email Anda. Periksa kotak masuk atau spam.');
      } catch (err) {
        setErrorMsg(translateAuthError(err instanceof Error ? err.message : 'Gagal mengirim email reset.'));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (tab === 'register') {
      if (!fullName.trim()) {
        setErrorMsg('Nama lengkap wajib diisi.');
        return;
      }
      if (password.length < 8) {
        setErrorMsg('Kata sandi minimal 8 karakter.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Konfirmasi kata sandi tidak sama.');
        return;
      }
      setLoading(true);
      try {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: fullName.trim() },
            emailRedirectTo: window.location.origin,
          },
        });
        if (error) throw error;
        if (!data.session) {
          setInfoMsg(
            'Akun berhasil dibuat! Cek email Anda untuk mengklik tautan konfirmasi. Jika tautan membuka halaman localhost yang gagal dimuat, cukup tutup tab tersebut lalu kembali ke halaman ini untuk Masuk—akun Anda tetap terkonfirmasi.',
          );
          setTab('login');
        }
      } catch (err) {
        setErrorMsg(translateAuthError(err instanceof Error ? err.message : 'Pendaftaran gagal.'));
      } finally {
        setLoading(false);
      }
      return;
    }

    // Login
    if (!email.trim() || !password) {
      setErrorMsg('Email dan kata sandi wajib diisi.');
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
    } catch (err) {
      setErrorMsg(translateAuthError(err instanceof Error ? err.message : 'Gagal masuk.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6FAF9] dark:bg-[#0B1317] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-4xl grid lg:grid-cols-12 gap-8 items-stretch">
        {/* Panel Pengenalan */}
        <div className="lg:col-span-5 bg-teal-700 dark:bg-teal-900/80 text-white rounded-3xl p-8 flex flex-col justify-between space-y-8">
          <div className="space-y-5">
            <div className="inline-flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center">
                <HeartPulse className="w-5 h-5 text-teal-100" aria-hidden="true" />
              </div>
              <span className="font-display font-bold text-xl tracking-tight">NurseMate</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-display font-bold leading-snug">
              Belajar keperawatan lebih tenang, terarah, dan siap OSCE.
            </h1>
            <p className="text-teal-50/90 text-sm leading-relaxed">
              Unggah modul kuliah, buat ringkasan berlapis, latih soal UKMPPN/NCLEX, ulangi materi lemah dengan flashcard SM-2, dan praktik bicara OSCE dengan penguji AI.
            </p>
          </div>

          <div className="space-y-3 pt-4 border-t border-white/15 text-xs text-teal-50/90">
            <p>Ringkasan jujur berbasis modul dengan penanda klaim jelas</p>
            <p>Latihan OSCE suara dengan deteksi negasi dan koreksi dosis</p>
            <p>Jadwal kuliah, analisis KRS, Pomodoro, dan pengingat otomatis</p>
          </div>
        </div>

        {/* Form Auth */}
        <div className="lg:col-span-7 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-3xl p-7 sm:p-9 flex flex-col justify-center">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl mb-6">
            <button
              type="button"
              onClick={() => { setTab('login'); setErrorMsg(''); setInfoMsg(''); }}
              className={`flex-1 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'login'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Masuk
            </button>
            <button
              type="button"
              onClick={() => { setTab('register'); setErrorMsg(''); setInfoMsg(''); }}
              className={`flex-1 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'register'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Daftar Akun Baru
            </button>
          </div>

          {errorMsg && (
            <div className="mb-4 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-sm flex items-start gap-2.5" role="alert">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {infoMsg && (
            <div className="mb-4 p-3.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-teal-900 dark:text-teal-200 text-sm flex items-start gap-2.5" role="status">
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{infoMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {tab === 'register' && (
              <div>
                <label className="block text-sm font-medium mb-1.5 text-slate-700 dark:text-slate-300" htmlFor="auth-name">
                  Nama Lengkap
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    id="auth-name"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Contoh: Rina Kartika, S.Kep"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                    required
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium mb-1.5 text-slate-700 dark:text-slate-300" htmlFor="auth-email">
                Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  id="auth-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nama@kampus.ac.id"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  required
                />
              </div>
            </div>

            {tab !== 'reset' && (
              <div>
                <label className="block text-sm font-medium mb-1.5 text-slate-700 dark:text-slate-300" htmlFor="auth-pw">
                  Kata Sandi
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    id="auth-pw"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 8 karakter"
                    className="w-full pl-10 pr-11 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {tab === 'register' && password.length > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="grid grid-cols-4 gap-1.5">
                      {[1, 2, 3, 4].map((lvl) => (
                        <div
                          key={lvl}
                          className={`h-1.5 rounded-full transition-colors ${
                            strength.score >= lvl ? strength.colorClass : 'bg-slate-200 dark:bg-slate-800'
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Kekuatan sandi: <span className="font-medium text-slate-700 dark:text-slate-200">{strength.label}</span>
                    </p>
                  </div>
                )}
              </div>
            )}

            {tab === 'register' && (
              <div>
                <label className="block text-sm font-medium mb-1.5 text-slate-700 dark:text-slate-300" htmlFor="auth-pw2">
                  Konfirmasi Kata Sandi
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    id="auth-pw2"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ulangi kata sandi"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                    required
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              {tab === 'login' ? (
                <button
                  type="button"
                  onClick={() => { setTab('reset'); setErrorMsg(''); setInfoMsg(''); }}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Lupa kata sandi?
                </button>
              ) : tab === 'reset' ? (
                <button
                  type="button"
                  onClick={() => { setTab('login'); setErrorMsg(''); setInfoMsg(''); }}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Kembali ke halaman masuk
                </button>
              ) : (
                <span className="text-xs text-slate-500 dark:text-slate-400">Minimal 8 karakter</span>
              )}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-medium text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <span>
                {loading
                  ? 'Memproses...'
                  : tab === 'login'
                    ? 'Masuk ke NurseMate'
                    : tab === 'register'
                      ? 'Buat Akun Sekarang'
                      : 'Kirim Tautan Reset'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
