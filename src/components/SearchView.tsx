import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ExternalLink,
  Globe,
  History,
  Loader2,
  Send,
  ShieldAlert,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import type { ModuleRow, SearchHistoryRow } from '../types/nursemate.ts';
import type { DepthMode } from '../lib/preferences.ts';
import { apiFetch } from '../lib/supabaseClient.ts';

interface SearchViewProps {
  session: Session;
  modules: ModuleRow[];
  history: SearchHistoryRow[];
  depthMode: DepthMode;
  onRefreshHistory: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface StructuredAnswer {
  shortAnswer: string;
  explanation: string;
  clinicalPoints: string[];
  redFlags: string[];
  comparisonTable: { headers: string[]; rows: string[][] } | null;
  confidence: string;
  citations: { index: number; title: string; sourceType: string; url: string }[];
}

interface ChatTurn {
  role: 'user' | 'assistant';
  query?: string;
  mode?: 'web' | 'modul';
  answer?: StructuredAnswer;
  error?: string;
  disclaimer?: string;
}

export function SearchView({
  session,
  modules,
  history,
  depthMode,
  onRefreshHistory,
  onNotify,
}: SearchViewProps) {
  const [mode, setMode] = useState<'modul' | 'web'>('web');
  const [selectedModIds, setSelectedModIds] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [turns, setTurns] = useState<ChatTurn[]>([]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;

    const historyContext = turns.slice(-4).map((t) => ({
      role: t.role,
      text: t.role === 'user' ? t.query || '' : t.answer?.shortAnswer || '',
    }));

    setTurns((prev) => [...prev, { role: 'user', query: q, mode }]);
    setQuery('');
    setLoading(true);

    try {
      const res = await apiFetch<{ result: StructuredAnswer; disclaimer: string }>('/api/search', session, {
        method: 'POST',
        body: JSON.stringify({
          query: q,
          mode,
          moduleIds: selectedModIds,
          history: historyContext,
          depthMode,
        }),
      });
      setTurns((prev) => [
        ...prev,
        { role: 'assistant', answer: res.result, disclaimer: res.disclaimer, mode },
      ]);
      await onRefreshHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mencari jawaban.';
      setTurns((prev) => [...prev, { role: 'assistant', error: msg, mode }]);
      onNotify(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const loadFromHistory = (h: SearchHistoryRow) => {
    try {
      const parsed = h.answer ? (JSON.parse(h.answer) as StructuredAnswer) : null;
      if (!parsed) return;
      setTurns([
        { role: 'user', query: h.query, mode: h.mode },
        {
          role: 'assistant',
          answer: parsed,
          mode: h.mode,
          disclaimer: 'Catatan: Informasi ini untuk belajar mahasiswa keperawatan dan bukan pengganti keputusan klinis.',
        },
      ]);
    } catch {
      // abaikan
    }
  };

  return (
    <div className="grid lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-8 space-y-5">
        {/* Mode & Module Selector */}
        <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl">
              <button
                type="button"
                onClick={() => setMode('web')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                  mode === 'web' ? 'bg-white dark:bg-slate-800 shadow-xs text-teal-700 dark:text-teal-300' : 'text-slate-500'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                Dari Web + PubMed
              </button>
              <button
                type="button"
                onClick={() => setMode('modul')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                  mode === 'modul' ? 'bg-white dark:bg-slate-800 shadow-xs text-teal-700 dark:text-teal-300' : 'text-slate-500'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                Dari Modul Saya
              </button>
            </div>

            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Untuk belajar, bukan pengganti keputusan klinis.
            </span>
          </div>

          {mode === 'modul' && (
            <div className="flex flex-wrap gap-2 pt-1">
              {modules
                .filter((m) => m.status === 'ready')
                .map((m) => {
                  const active = selectedModIds.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        setSelectedModIds((prev) =>
                          active ? prev.filter((id) => id !== m.id) : [...prev, m.id],
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs border cursor-pointer ${
                        active
                          ? 'bg-teal-600 text-white border-teal-600'
                          : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {m.title}
                    </button>
                  );
                })}
              {modules.filter((m) => m.status === 'ready').length === 0 && (
                <p className="text-xs text-slate-500">Belum ada modul siap pakai.</p>
              )}
            </div>
          )}
        </section>

        {/* Chat Thread */}
        <section className="space-y-4">
          {turns.length === 0 && (
            <div className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-4">
              <div className="space-y-2">
                <p className="font-display font-semibold text-base">Tanya Agen Pencari Keperawatan</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                  Gunakan mode <strong>Dari Modul Saya</strong> untuk jawaban ketat sesuai bahan ajar Anda, atau mode <strong>Dari Web + PubMed</strong> untuk pedoman klinis Kemenkes, WHO, PPNI, CDC, NICE, dan jurnal medis bersitasi.
                </p>
              </div>
              {mode === 'web' && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {[
                    'Asuhan keperawatan hipertensi dan tanda bahayanya',
                    'Protokol pencegahan infeksi luka operasi',
                    'Penatalaksanaan awal syok hipovolemik',
                  ].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => setQuery(sample)}
                      className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:border-teal-500 cursor-pointer"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {turns.map((turn, idx) =>
            turn.role === 'user' ? (
              <div key={idx} className="flex justify-end">
                <div className="max-w-xl bg-teal-600 text-white rounded-2xl rounded-br-sm px-4 py-3 text-sm">
                  <p>{turn.query}</p>
                  <p className="text-[10px] text-teal-100 mt-1 font-mono">
                    Mode: {turn.mode === 'modul' ? 'Dari Modul Saya' : 'Dari Web + PubMed'}
                  </p>
                </div>
              </div>
            ) : turn.error ? (
              <div
                key={idx}
                className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-2xl p-4 sm:p-5 flex items-start gap-3 text-rose-900 dark:text-rose-100 text-xs"
                role="alert"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">Jawaban belum dapat dimuat</p>
                  <p className="leading-relaxed">{turn.error}</p>
                </div>
              </div>
            ) : (
              turn.answer && (
                <div
                  key={idx}
                  className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 font-mono">
                    <span>Tingkat keyakinan: {turn.answer.confidence}</span>
                  </div>

                  <div className="space-y-2">
                    <p className="font-display font-semibold text-base">{turn.answer.shortAnswer}</p>
                    <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                      {turn.answer.explanation}
                    </p>
                  </div>

                  {turn.answer.clinicalPoints?.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">Poin Klinis Penting</p>
                      <ul className="list-disc pl-5 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                        {turn.answer.clinicalPoints.map((cp, ci) => (
                          <li key={ci}>{cp}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {turn.answer.redFlags?.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 space-y-1.5">
                      <p className="text-xs font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                        <ShieldAlert className="w-4 h-4" />
                        Tanda Bahaya (Red Flags)
                      </p>
                      <ul className="list-disc pl-5 text-xs text-rose-800 dark:text-rose-200 space-y-1">
                        {turn.answer.redFlags.map((rf, ri) => (
                          <li key={ri}>{rf}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {turn.answer.comparisonTable && turn.answer.comparisonTable.headers?.length > 0 && (
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-900">
                          <tr>
                            {turn.answer.comparisonTable.headers.map((h, hi) => (
                              <th key={hi} className="px-3 py-2 font-semibold">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {turn.answer.comparisonTable.rows.map((row, ri) => (
                            <tr key={ri}>
                              {row.map((cell, ci) => (
                                <td key={ci} className="px-3 py-2">
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {turn.answer.citations?.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                      <p className="text-xs font-semibold">Sumber & Sitasi</p>
                      <ol className="space-y-1 text-xs">
                        {turn.answer.citations.map((c) => (
                          <li key={c.index} className="flex items-start gap-2">
                            <span className="font-mono text-slate-500">[{c.index}]</span>
                            <div className="min-w-0">
                              <span className="font-medium">{c.title}</span>{' '}
                              <span className="text-slate-500">({c.sourceType})</span>
                              {c.url && /^https?:\/\//i.test(c.url) && (
                                <a
                                  href={c.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 ml-2 text-teal-700 dark:text-teal-300 hover:underline"
                                >
                                  Buka tautan <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                  <p className="text-[11px] text-slate-500 flex items-center gap-1.5 pt-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    {turn.disclaimer || 'Untuk belajar, bukan pengganti keputusan klinis.'}
                  </p>
                </div>
              )
            ),
          )}

          {loading && (
            <div className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex items-center gap-3 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
              Mencari dan menyusun jawaban klinis...
            </div>
          )}
        </section>

        {/* Prompt Form */}
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              mode === 'modul'
                ? 'Tanyakan isi modul Anda (mis. Berapa dosis pada kasus ini?)'
                : 'Tanyakan pedoman klinis, patofisiologi, atau SDKI/SIKI...'
            }
            className="flex-1 px-4 py-3 rounded-2xl bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <button
            type="submit"
            disabled={loading || !query.trim()}
            aria-label="Kirim pertanyaan"
            className="px-5 py-3 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Tanya</span>
          </button>
        </form>
      </div>

      {/* History Sidebar */}
      <aside className="lg:col-span-4 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
        <h3 className="font-display font-semibold text-base flex items-center gap-2">
          <History className="w-4 h-4 text-teal-600" />
          Riwayat Pencarian
        </h3>
        {history.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">Belum ada riwayat pertanyaan.</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {history.slice(0, 12).map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => loadFromHistory(h)}
                className="w-full py-2.5 text-left cursor-pointer hover:text-teal-700 dark:hover:text-teal-300"
              >
                <p className="text-xs font-medium line-clamp-2">{h.query}</p>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                  {h.mode === 'modul' ? 'Modul' : 'Web'} · {new Date(h.created_at).toLocaleDateString('id-ID')}
                </p>
              </button>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
