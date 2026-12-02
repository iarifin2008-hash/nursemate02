import { useMemo, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Combine,
  FileText,
  HelpCircle,
  Lightbulb,
  Loader2,
  PlaySquare,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import type { Course, ModuleRow, SummaryRow } from '../types/nursemate.ts';
import type { DepthMode } from '../lib/preferences.ts';
import { apiFetch, getSupabaseClient } from '../lib/supabaseClient.ts';

interface ModulesViewProps {
  session: Session;
  modules: ModuleRow[];
  courses: Course[];
  selectedModuleId: string | null;
  depthMode: DepthMode;
  onSelectModule: (id: string | null) => void;
  onRefreshModules: () => Promise<void>;
  onCreateAnimationForTopic: (topic: string, moduleId: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface UploadProgressItem {
  name: string;
  progress: number;
  status: 'uploading' | 'processing' | 'done' | 'error';
  error?: string;
}

export function ModulesView({
  session,
  modules,
  courses,
  selectedModuleId,
  depthMode,
  onSelectModule,
  onRefreshModules,
  onCreateAnimationForTopic,
  onNotify,
}: ModulesViewProps) {
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [uploadCourseId, setUploadCourseId] = useState<string>('');
  const [uploads, setUploads] = useState<UploadProgressItem[]>([]);
  const [selectedForMerge, setSelectedForMerge] = useState<string[]>([]);
  const [merging, setMerging] = useState(false);

  const [summary, setSummary] = useState<SummaryRow | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);
  const [sectionAssistLoading, setSectionAssistLoading] = useState<string | null>(null);
  const [sectionAssistOutput, setSectionAssistOutput] = useState<Record<string, { kind: string; text: string }>>({});

  const selectedModule = useMemo(
    () => modules.find((m) => m.id === selectedModuleId) ?? null,
    [modules, selectedModuleId],
  );

  const filteredModules = useMemo(() => {
    if (courseFilter === 'all') return modules;
    if (courseFilter === 'none') return modules.filter((m) => !m.course_id);
    return modules.filter((m) => m.course_id === courseFilter);
  }, [modules, courseFilter]);

  const loadSummaryForModule = async (modId: string) => {
    onSelectModule(modId);
    setLoadingSummary(true);
    setSummary(null);
    setSectionAssistOutput({});
    try {
      const supabase = getSupabaseClient();
      if (!supabase) return;
      const { data, error } = await supabase
        .from('summaries')
        .select('*')
        .eq('module_id', modId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      setSummary((data as SummaryRow) ?? null);
      if (data?.content?.conceptMap?.[0]?.id) {
        setActiveNodeId(data.content.conceptMap[0].id);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat ringkasan.', 'error');
    } finally {
      setLoadingSummary(false);
    }
  };

  const handleFilesUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!fileList.length) return;

    const supabase = getSupabaseClient();
    if (!supabase) return;

    for (const file of fileList) {
      if (file.size > 20 * 1024 * 1024) {
        onNotify(`File "${file.name}" melebihi batas 20 MB.`, 'error');
        continue;
      }

      setUploads((prev) => [...prev, { name: file.name, progress: 15, status: 'uploading' }]);

      try {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const storagePath = `${session.user.id}/${crypto.randomUUID()}-${safeName}`;

        const { error: upErr } = await supabase.storage.from('modules').upload(storagePath, file, {
          upsert: false,
        });
        if (upErr) throw new Error(`Gagal unggah ke penyimpanan: ${upErr.message}`);

        setUploads((prev) =>
          prev.map((u) => (u.name === file.name ? { ...u, progress: 50, status: 'processing' } : u)),
        );

        const title = file.name.replace(/\.[^.]+$/, '');
        const { data: inserted, error: insErr } = await supabase
          .from('modules')
          .insert({
            course_id: uploadCourseId || null,
            title,
            file_path: storagePath,
            file_type: file.type || file.name.split('.').pop() || 'unknown',
            size_bytes: file.size,
            status: 'uploaded',
          })
          .select('*')
          .single();

        if (insErr || !inserted) throw new Error(insErr?.message || 'Gagal mencatat modul.');

        const fd = new FormData();
        fd.append('moduleId', inserted.id);
        fd.append('depthMode', depthMode);
        fd.append('file', file);

        await apiFetch('/api/modules/process', session, {
          method: 'POST',
          body: fd,
        });

        setUploads((prev) =>
          prev.map((u) => (u.name === file.name ? { ...u, progress: 100, status: 'done' } : u)),
        );

        await onRefreshModules();
        await loadSummaryForModule(inserted.id);
        onNotify(`Modul "${title}" siap dipelajari.`, 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memproses modul.';
        setUploads((prev) =>
          prev.map((u) => (u.name === file.name ? { ...u, progress: 100, status: 'error', error: msg } : u)),
        );
        onNotify(msg, 'error');
        await onRefreshModules();
      }
    }
  };

  const handleRetryProcess = async (mod: ModuleRow) => {
    try {
      await apiFetch('/api/modules/process', session, {
        method: 'POST',
        body: JSON.stringify({ moduleId: mod.id, depthMode }),
      });
      await onRefreshModules();
      await loadSummaryForModule(mod.id);
      onNotify('Modul berhasil diringkas ulang.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memproses ulang.', 'error');
    }
  };

  const handleDeleteModule = async (mod: ModuleRow) => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    try {
      if (mod.file_path) {
        await supabase.storage.from('modules').remove([mod.file_path]);
      }
      const { error } = await supabase.from('modules').delete().eq('id', mod.id);
      if (error) throw error;
      if (selectedModuleId === mod.id) {
        onSelectModule(null);
        setSummary(null);
      }
      await onRefreshModules();
      onNotify('Modul dihapus.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus modul.', 'error');
    }
  };

  const handleMergeSelected = async () => {
    if (selectedForMerge.length < 2) {
      onNotify('Pilih minimal 2 modul yang berstatus Siap untuk digabung.', 'error');
      return;
    }
    setMerging(true);
    try {
      const res = await apiFetch<{ title: string; summary: SummaryRow }>('/api/modules/merge-summary', session, {
        method: 'POST',
        body: JSON.stringify({ moduleIds: selectedForMerge, depthMode }),
      });
      setSummary(res.summary);
      onSelectModule(res.summary.module_id);
      setSelectedForMerge([]);
      onNotify('Ringkasan gabungan berhasil dibuat.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menggabungkan modul.', 'error');
    } finally {
      setMerging(false);
    }
  };

  const handleSectionAssist = async (
    sectionId: string,
    heading: string,
    content: string,
    action: 'simplify' | 'example',
  ) => {
    setSectionAssistLoading(`${sectionId}:${action}`);
    try {
      const res = await apiFetch<{ text: string }>('/api/modules/section-assist', session, {
        method: 'POST',
        body: JSON.stringify({ heading, content, action, depthMode }),
      });
      setSectionAssistOutput((prev) => ({
        ...prev,
        [sectionId]: {
          kind: action === 'simplify' ? 'Penjelasan Lebih Sederhana' : 'Contoh Kasus Singkat',
          text: res.text,
        },
      }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat bantuan bagian.', 'error');
    } finally {
      setSectionAssistLoading(null);
    }
  };

  const activeNode = summary?.content.conceptMap.find((n) => n.id === activeNodeId) ?? null;

  return (
    <div className="space-y-6">
      {/* Upload & Filter Bar */}
      <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display font-semibold text-lg">Unggah Modul Kuliah</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Mendukung PDF, DOCX, PPTX, TXT, atau MD (maks. 20 MB per file). Bisa pilih beberapa file sekaligus.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={uploadCourseId}
              onChange={(e) => setUploadCourseId(e.target.value)}
              aria-label="Pilih mata kuliah untuk modul yang diunggah"
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
            >
              <option value="">Tanpa mata kuliah</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0">
              <Upload className="w-4 h-4" />
              <span>Pilih File Modul</span>
              <input
                type="file"
                multiple
                accept=".pdf,.docx,.pptx,.txt,.md"
                onChange={handleFilesUpload}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {uploads.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            {uploads.map((u, idx) => (
              <div key={`${u.name}-${idx}`} className="text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-medium truncate">{u.name}</span>
                  <span className="font-mono text-slate-500">
                    {u.status === 'uploading'
                      ? 'Mengunggah...'
                      : u.status === 'processing'
                        ? 'Meringkas dengan AI...'
                        : u.status === 'done'
                          ? 'Selesai'
                          : 'Gagal'}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      u.status === 'error' ? 'bg-rose-500' : 'bg-teal-600'
                    }`}
                    style={{ width: `${u.progress}%` }}
                  />
                </div>
                {u.error && <p className="text-rose-600 dark:text-rose-400">{u.error}</p>}
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Daftar Modul */}
        <aside className="lg:col-span-4 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-semibold text-base">Daftar Modul</h3>
            <select
              value={courseFilter}
              onChange={(e) => setCourseFilter(e.target.value)}
              aria-label="Filter modul per mata kuliah"
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs max-w-[160px]"
            >
              <option value="all">Semua Mata Kuliah</option>
              <option value="none">Umum</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {selectedForMerge.length >= 2 && (
            <button
              type="button"
              onClick={handleMergeSelected}
              disabled={merging}
              className="w-full py-2 px-3 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <Combine className="w-3.5 h-3.5" />
              {merging ? 'Menggabungkan...' : `Gabung ${selectedForMerge.length} Modul Jadi 1 Ringkasan`}
            </button>
          )}

          {filteredModules.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
              Belum ada modul pada kategori ini. Unggah modul pertama Anda di atas.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredModules.map((mod) => {
                const isSelected = mod.id === selectedModuleId;
                const courseName = courses.find((c) => c.id === mod.course_id)?.name;
                const isMergeChecked = selectedForMerge.includes(mod.id);
                return (
                  <div
                    key={mod.id}
                    className={`py-3 flex items-start gap-2.5 ${isSelected ? 'bg-teal-50/50 dark:bg-teal-950/20 -mx-2 px-2 rounded-xl' : ''}`}
                  >
                    {mod.status === 'ready' && (
                      <input
                        type="checkbox"
                        checked={isMergeChecked}
                        onChange={(e) => {
                          setSelectedForMerge((prev) =>
                            e.target.checked ? [...prev, mod.id] : prev.filter((id) => id !== mod.id),
                          );
                        }}
                        aria-label={`Pilih ${mod.title} untuk digabung`}
                        className="mt-1 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => loadSummaryForModule(mod.id)}
                      className="flex-1 text-left min-w-0 cursor-pointer"
                    >
                      <p className="text-sm font-semibold truncate">{mod.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {courseName ? `${courseName} · ` : ''}
                        {mod.status === 'ready'
                          ? 'Siap'
                          : mod.status === 'processing'
                            ? 'Diproses...'
                            : mod.status === 'failed'
                              ? 'Gagal'
                              : 'Terunggah'}
                      </p>
                      {mod.error && <p className="text-[11px] text-rose-600 mt-0.5 line-clamp-2">{mod.error}</p>}
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      {mod.status === 'failed' && (
                        <button
                          type="button"
                          onClick={() => handleRetryProcess(mod)}
                          title="Coba ringkas ulang"
                          className="p-1.5 rounded-lg text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/40 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteModule(mod)}
                        title="Hapus modul"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Tampilan Ringkasan Berlapis */}
        <section className="lg:col-span-8 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6">
          {loadingSummary ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-teal-600" />
              <p className="text-sm">Memuat ringkasan modul...</p>
            </div>
          ) : !summary ? (
            <div className="py-16 text-center space-y-2 max-w-md mx-auto">
              <FileText className="w-8 h-8 text-teal-600 mx-auto" aria-hidden="true" />
              <h3 className="font-display font-semibold text-base">Pilih atau Unggah Modul</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Setiap modul menghasilkan inti 1 menit, ringkasan per bab, peta konsep interaktif, tabel perbandingan, mnemonik, kaitan klinis, dan daftar istilah.
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <p className="text-xs text-teal-700 dark:text-teal-300 font-medium">
                    {summary.kind === 'merged' ? 'Ringkasan Gabungan' : 'Ringkasan Modul'}
                  </p>
                  <h2 className="font-display font-bold text-xl mt-0.5">
                    {selectedModule?.title ?? 'Ringkasan Belajar'}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onCreateAnimationForTopic(selectedModule?.title ?? 'Konsep Keperawatan', summary.module_id)
                  }
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200 text-xs font-semibold hover:bg-teal-100 dark:hover:bg-teal-900/60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <PlaySquare className="w-4 h-4" />
                  Buat Animasi Topik Ini
                </button>
              </div>

              {summary.content.missingInfoNote && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{summary.content.missingInfoNote}</span>
                </div>
              )}

              {/* (a) Inti 1 Menit */}
              <div className="space-y-3">
                <h3 className="font-display font-semibold text-base flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-teal-600" aria-hidden="true" />
                  Inti 1 Menit
                </h3>
                <ul className="space-y-2.5">
                  {summary.content.oneMinuteCore.map((item, i) => (
                    <li key={i} className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                      <span>{item.text}</span>{' '}
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        [{item.source}]
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <hr className="border-slate-100 dark:border-slate-800" />

              {/* (b) Ringkasan Lengkap Bersusun Heading */}
              <div className="space-y-6">
                <h3 className="font-display font-semibold text-base flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-teal-600" aria-hidden="true" />
                  Ringkasan Lengkap
                </h3>
                {summary.content.sections.map((sec) => {
                  const fullSectionText = sec.claims.map((c) => c.text).join(' ');
                  const assist = sectionAssistOutput[sec.id];
                  return (
                    <div key={sec.id} className="space-y-3 pb-5 border-b border-slate-100 dark:border-slate-800 last:border-b-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-display font-semibold text-sm sm:text-base">{sec.heading}</h4>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSectionAssist(sec.id, sec.heading, fullSectionText, 'simplify')}
                            disabled={sectionAssistLoading === `${sec.id}:simplify`}
                            className="text-xs px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 dark:hover:bg-teal-950/50 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                          >
                            {sectionAssistLoading === `${sec.id}:simplify` ? 'Memuat...' : 'Jelaskan lebih sederhana'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSectionAssist(sec.id, sec.heading, fullSectionText, 'example')}
                            disabled={sectionAssistLoading === `${sec.id}:example`}
                            className="text-xs px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 dark:hover:bg-teal-950/50 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                          >
                            {sectionAssistLoading === `${sec.id}:example` ? 'Memuat...' : 'Beri contoh'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onCreateAnimationForTopic(sec.heading, summary.module_id)}
                            className="text-xs px-2.5 py-1 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 transition-colors cursor-pointer"
                          >
                            Buat animasi
                          </button>
                        </div>
                      </div>

                      <ul className="space-y-2">
                        {sec.claims.map((claim, ci) => (
                          <li key={ci} className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                            <span>• {claim.text}</span>{' '}
                            <span
                              className={`text-[11px] font-mono ${
                                claim.source === 'dari modul'
                                  ? 'text-teal-700 dark:text-teal-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              ({claim.source})
                            </span>
                          </li>
                        ))}
                      </ul>

                      {assist && (
                        <div className="mt-2 p-3.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 text-xs text-slate-800 dark:text-slate-200 space-y-1">
                          <p className="font-semibold text-teal-800 dark:text-teal-200">{assist.kind}</p>
                          <p className="whitespace-pre-line leading-relaxed">{assist.text}</p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* (c) Peta Konsep Interaktif */}
              {summary.content.conceptMap.length > 0 && (
                <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <h3 className="font-display font-semibold text-base">Peta Konsep Interaktif</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Klik simpul konsep untuk melihat penjelasan dan keterhubungannya.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {summary.content.conceptMap.map((node) => {
                      const active = node.id === activeNodeId;
                      return (
                        <button
                          key={node.id}
                          type="button"
                          onClick={() => setActiveNodeId(node.id)}
                          className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                            active
                              ? 'bg-teal-600 text-white border-teal-600'
                              : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-teal-400'
                          }`}
                        >
                          {node.label}
                        </button>
                      );
                    })}
                  </div>
                  {activeNode && (
                    <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm space-y-1">
                      <p className="font-semibold">{activeNode.label}</p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {activeNode.detail || 'Konsep utama dari modul.'}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* (d) Tabel Perbandingan */}
              {summary.content.comparisonTable && summary.content.comparisonTable.headers.length > 0 && (
                <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <h3 className="font-display font-semibold text-base">
                    {summary.content.comparisonTable.title || 'Tabel Perbandingan'}
                  </h3>
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-900">
                        <tr>
                          {summary.content.comparisonTable.headers.map((h, i) => (
                            <th key={i} className="px-3.5 py-2.5 font-semibold">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {summary.content.comparisonTable.rows.map((row, ri) => (
                          <tr key={ri}>
                            {row.map((cell, ci) => (
                              <td key={ci} className="px-3.5 py-2.5 text-slate-700 dark:text-slate-300">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* (e) Mnemonik */}
              {summary.content.mnemonics.length > 0 && (
                <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <h3 className="font-display font-semibold text-base flex items-center gap-2">
                    <Lightbulb className="w-4 h-4 text-amber-500" aria-hidden="true" />
                    Jembatan Keledai (Mnemonik)
                  </h3>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {summary.content.mnemonics.map((m, i) => (
                      <div key={i} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                        <p className="font-display font-bold text-sm text-teal-700 dark:text-teal-300">{m.acronym}</p>
                        <p className="text-xs font-medium">{m.meaning}</p>
                        <p className="text-xs text-slate-600 dark:text-slate-400">{m.explanation}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* (f) Kaitan Klinis */}
              <div className="space-y-2 pt-4 border-t border-slate-100 dark:border-slate-800">
                <h3 className="font-display font-semibold text-base">
                  Kaitan Klinis & Kasus Singkat{' '}
                  <span className="text-xs font-mono font-normal text-slate-500">
                    ({summary.content.clinicalLink.source})
                  </span>
                </h3>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  <strong>Relevansi:</strong> {summary.content.clinicalLink.relevance}
                </p>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  <strong>Contoh Kasus:</strong> {summary.content.clinicalLink.miniCase}
                </p>
                <p className="text-sm text-teal-800 dark:text-teal-200 leading-relaxed">
                  <strong>Peran Perawat:</strong> {summary.content.clinicalLink.nursingTakeaway}
                </p>
              </div>

              {/* (g) Daftar Istilah */}
              {summary.content.glossary.length > 0 && (
                <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <h3 className="font-display font-semibold text-base flex items-center gap-2">
                    <HelpCircle className="w-4 h-4 text-teal-600" aria-hidden="true" />
                    Daftar Istilah Penting
                  </h3>
                  <dl className="grid sm:grid-cols-2 gap-3">
                    {summary.content.glossary.map((g, i) => (
                      <div key={i} className="text-xs space-y-0.5">
                        <dt className="font-semibold text-slate-900 dark:text-slate-100">
                          {g.term}{' '}
                          <span className="font-mono font-normal text-[11px] text-slate-500">({g.source})</span>
                        </dt>
                        <dd className="text-slate-600 dark:text-slate-400 leading-relaxed">{g.definition}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
