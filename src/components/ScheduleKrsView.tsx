import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Bell,
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  Download,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import type { Course, NavSection, ScheduleRow } from '../types/nursemate.ts';
import type { DepthMode } from '../lib/preferences.ts';
import { apiFetch, getSupabaseClient } from '../lib/supabaseClient.ts';
import {
  expandScheduleOccurrences,
  generateIcsCalendar,
  parseReminderMinutes,
  type ScheduleItem,
  type ScheduleKind,
} from '../lib/scheduleUtils.ts';

interface ScheduleKrsViewProps {
  session: Session;
  schedules: ScheduleRow[];
  courses: Course[];
  depthMode: DepthMode;
  onRefreshAll: () => Promise<void>;
  onNavigate: (nav: NavSection) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

export function ScheduleKrsView({
  session,
  schedules,
  courses,
  depthMode,
  onRefreshAll,
  onNavigate,
  onNotify,
}: ScheduleKrsViewProps) {
  const [tab, setTab] = useState<'schedule' | 'krs'>('schedule');
  const [viewMode, setViewMode] = useState<'week' | 'month' | 'agenda'>('agenda');

  // Schedule form
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<ScheduleKind>('kuliah');
  const [courseId, setCourseId] = useState('');
  const [startsAt, setStartsAt] = useState(() => {
    const d = new Date(Date.now() + 3600000);
    return d.toISOString().slice(0, 16);
  });
  const [repeatWeekly, setRepeatWeekly] = useState(false);
  const [remindersInput, setRemindersInput] = useState('1440, 60, 15');
  const [notes, setNotes] = useState('');
  const [planningAi, setPlanningAi] = useState(false);

  // KRS state
  const [courseName, setCourseName] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [courseSks, setCourseSks] = useState(2);
  const [courseDay, setCourseDay] = useState(1);
  const [courseLecturer, setCourseLecturer] = useState('');
  const [extractingKrs, setExtractingKrs] = useState(false);
  const [krsDrafts, setKrsDrafts] = useState<
    { name: string; code: string; sks: number; lecturer: string; day_of_week: number | null; start_time: string; end_time: string; room: string }[]
  >([]);
  const [analyzingCourseId, setAnalyzingCourseId] = useState<string | null>(null);

  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(
    typeof Notification !== 'undefined' ? Notification.permission : 'default',
  );

  const requestNotifPermission = async () => {
    if (typeof Notification === 'undefined') {
      onNotify('Browser ini tidak mendukung Notification API. Pengingat tetap tampil di dalam aplikasi.', 'error');
      return;
    }
    const perm = await Notification.requestPermission();
    setNotifPerm(perm);
    if (perm === 'granted') {
      onNotify('Izin notifikasi aktif! Pengingat berbunyi selama tab aplikasi terbuka.', 'success');
    }
  };

  const handleAddSchedule = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const startDate = new Date(startsAt);
    const remindArr = parseReminderMinutes(remindersInput);

    try {
      const { error } = await supabase.from('schedules').insert({
        title: title.trim(),
        kind,
        course_id: courseId || null,
        starts_at: startDate.toISOString(),
        ends_at: new Date(startDate.getTime() + 60 * 60000).toISOString(),
        repeat_weekly: repeatWeekly,
        remind_minutes: remindArr.length ? remindArr : [30],
        notes: notes.trim() || null,
      });
      if (error) throw error;
      setTitle('');
      setNotes('');
      await onRefreshAll();
      onNotify('Jadwal disimpan.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan jadwal.', 'error');
    }
  };

  const handleToggleDone = async (s: ScheduleRow) => {
    const supabase = getSupabaseClient();
    await supabase?.from('schedules').update({ done: !s.done }).eq('id', s.id);
    await onRefreshAll();
  };

  const handleDeleteSchedule = async (id: string) => {
    const supabase = getSupabaseClient();
    await supabase?.from('schedules').delete().eq('id', id);
    await onRefreshAll();
  };

  const handleExportIcs = () => {
    const ics = generateIcsCalendar(schedules as unknown as ScheduleItem[]);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'jadwal-nursemate.ics';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBuildStudyPlan = async () => {
    setPlanningAi(true);
    try {
      const res = await apiFetch<{ created: ScheduleRow[] }>('/api/schedules/study-plan', session, {
        method: 'POST',
      });
      await onRefreshAll();
      onNotify(`Rencana belajar otomatis menambahkan ${res.created?.length ?? 0} sesi belajar.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat rencana belajar.', 'error');
    } finally {
      setPlanningAi(false);
    }
  };

  const handleUploadKrs = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setExtractingKrs(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch<{ courses: typeof krsDrafts }>('/api/courses/extract-krs', session, {
        method: 'POST',
        body: fd,
      });
      setKrsDrafts(res.courses ?? []);
      onNotify(`Ditemukan ${res.courses?.length ?? 0} mata kuliah. Periksa lalu konfirmasi simpan.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengekstrak KRS.', 'error');
    } finally {
      setExtractingKrs(false);
    }
  };

  const handleConfirmKrsDrafts = async () => {
    const supabase = getSupabaseClient();
    if (!supabase || krsDrafts.length === 0) return;
    try {
      const { error } = await supabase.from('courses').insert(
        krsDrafts.map((c) => ({
          name: c.name,
          code: c.code || null,
          sks: c.sks || 2,
          lecturer: c.lecturer || null,
          day_of_week: c.day_of_week,
          start_time: c.start_time || null,
          end_time: c.end_time || null,
          room: c.room || null,
        })),
      );
      if (error) throw error;
      setKrsDrafts([]);
      await onRefreshAll();
      onNotify('Daftar mata kuliah KRS disimpan.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan KRS.', 'error');
    }
  };

  const handleAddCourseManual = async (e: FormEvent) => {
    e.preventDefault();
    if (!courseName.trim()) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    try {
      const { error } = await supabase.from('courses').insert({
        name: courseName.trim(),
        code: courseCode.trim() || null,
        sks: courseSks,
        day_of_week: courseDay,
        lecturer: courseLecturer.trim() || null,
      });
      if (error) throw error;
      setCourseName('');
      setCourseCode('');
      setCourseLecturer('');
      await onRefreshAll();
      onNotify('Mata kuliah ditambahkan.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah mata kuliah.', 'error');
    }
  };

  const handleAnalyzeCourse = async (cId: string) => {
    setAnalyzingCourseId(cId);
    try {
      await apiFetch('/api/courses/analyze', session, {
        method: 'POST',
        body: JSON.stringify({ courseId: cId, depthMode }),
      });
      await onRefreshAll();
      onNotify('Analisis topik mata kuliah selesai.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menganalisis mata kuliah.', 'error');
    } finally {
      setAnalyzingCourseId(null);
    }
  };

  const expandedOccurrences = useMemo(() => {
    const now = Date.now();
    const horizon = viewMode === 'week' ? 7 : 30;
    const end = now + horizon * 86400000;
    return schedules
      .flatMap((s) => expandScheduleOccurrences(s as unknown as ScheduleItem, now - 86400000, end))
      .sort((a, b) => a.startMs - b.startMs);
  }, [schedules, viewMode]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setTab('schedule')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'schedule' ? 'bg-white dark:bg-slate-800 shadow-xs' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Jadwal & Pengingat
          </button>
          <button
            type="button"
            onClick={() => setTab('krs')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'krs' ? 'bg-white dark:bg-slate-800 shadow-xs' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            KRS & Mata Kuliah ({courses.length})
          </button>
        </div>

        {tab === 'schedule' && (
          <div className="flex flex-wrap items-center gap-2">
            {notifPerm !== 'granted' && (
              <button
                type="button"
                onClick={requestNotifPermission}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 text-xs font-medium cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" />
                Aktifkan Notifikasi Browser
              </button>
            )}
            <button
              type="button"
              onClick={handleExportIcs}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 text-xs font-medium cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor .ics
            </button>
            <button
              type="button"
              onClick={handleBuildStudyPlan}
              disabled={planningAi}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {planningAi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              Buat Rencana Belajar
            </button>
          </div>
        )}
      </div>

      {tab === 'schedule' ? (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Form Jadwal */}
          <form
            onSubmit={handleAddSchedule}
            className="lg:col-span-4 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5"
          >
            <h3 className="font-display font-semibold text-base">Tambah Jadwal Baru</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Pengingat berupa toast dan notifikasi berbunyi selama halaman web NurseMate terbuka.
            </p>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: OSCE Keperawatan Medikal Bedah"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as ScheduleKind)}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
              >
                <option value="kuliah">Kuliah</option>
                <option value="praktikum">Praktikum</option>
                <option value="ujian">Ujian</option>
                <option value="osce">OSCE</option>
                <option value="tugas">Tugas</option>
                <option value="belajar">Belajar</option>
              </select>
              <select
                value={courseId}
                onChange={(e) => setCourseId(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
              >
                <option value="">Umum</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Tanggal & Jam Mulai</label>
              <input
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Pengingat (menit sebelum acara, pisahkan koma)</label>
              <input
                type="text"
                value={remindersInput}
                onChange={(e) => setRemindersInput(e.target.value)}
                placeholder="1440, 60, 15"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={repeatWeekly}
                onChange={(e) => setRepeatWeekly(e.target.checked)}
              />
              Ulang setiap minggu
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan tambahan (ruangan/topik)"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Simpan Jadwal
            </button>
          </form>

          {/* View Selector & Agenda List */}
          <section className="lg:col-span-8 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-semibold text-base flex items-center gap-2">
                <CalendarIcon className="w-4 h-4 text-teal-600" />
                Daftar Jadwal
              </h3>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg text-xs">
                {(['agenda', 'week', 'month'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setViewMode(m)}
                    className={`px-2.5 py-1 rounded-md capitalize cursor-pointer ${
                      viewMode === m ? 'bg-white dark:bg-slate-800 font-semibold shadow-xs' : 'text-slate-500'
                    }`}
                  >
                    {m === 'week' ? 'Minggu' : m === 'month' ? 'Bulan' : 'Agenda'}
                  </button>
                ))}
              </div>
            </div>

            {expandedOccurrences.length === 0 ? (
              <p className="text-xs text-slate-500 py-10 text-center">
                Belum ada jadwal pada rentang waktu ini.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {expandedOccurrences.map(({ schedule, startMs }) => (
                  <div key={`${schedule.id}-${startMs}`} className="py-3 flex items-center justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => handleToggleDone(schedule as unknown as ScheduleRow)}
                        aria-label="Tandai selesai"
                        className={`w-5 h-5 rounded-md border flex items-center justify-center mt-0.5 shrink-0 cursor-pointer ${
                          schedule.done ? 'bg-teal-600 border-teal-600 text-white' : 'border-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {schedule.done && <Check className="w-3 h-3" />}
                      </button>
                      <div className="min-w-0">
                        <p className={`text-sm font-medium ${schedule.done ? 'line-through text-slate-400' : ''}`}>
                          {schedule.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                          {new Date(startMs).toLocaleString('id-ID', {
                            weekday: 'short',
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          · {schedule.kind}
                          {schedule.repeat_weekly ? ' · Mingguan' : ''}
                          {schedule.remind_minutes?.length ? ` · Pengingat ${schedule.remind_minutes.join(',')}m` : ''}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteSchedule(schedule.id)}
                      aria-label="Hapus jadwal"
                      className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : (
        /* KRS & Mata Kuliah */
        <div className="space-y-6">
          <div className="grid lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-5">
              <div className="space-y-2">
                <h3 className="font-display font-semibold text-base">Unggah KRS (PDF / Foto)</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  AI mengekstrak nama mata kuliah, kode, SKS, dan jadwal untuk Anda konfirmasi.
                </p>
                <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer">
                  {extractingKrs ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  {extractingKrs ? 'Mengekstrak KRS...' : 'Pilih File / Foto KRS'}
                  <input type="file" accept=".pdf,image/*" onChange={handleUploadKrs} className="sr-only" />
                </label>
              </div>

              <hr className="border-slate-100 dark:border-slate-800" />

              <form onSubmit={handleAddCourseManual} className="space-y-3">
                <h4 className="font-display font-semibold text-sm">Tambah Mata Kuliah Manual</h4>
                <input
                  type="text"
                  required
                  value={courseName}
                  onChange={(e) => setCourseName(e.target.value)}
                  placeholder="Nama mata kuliah (mis. KMB I)"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                />
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={courseCode}
                    onChange={(e) => setCourseCode(e.target.value)}
                    placeholder="Kode"
                    className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                  />
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={courseSks}
                    onChange={(e) => setCourseSks(Number(e.target.value) || 2)}
                    className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                  <select
                    value={courseDay}
                    onChange={(e) => setCourseDay(Number(e.target.value))}
                    className="px-2 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {DAY_NAMES.map((d, i) => (
                      <option key={i} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  value={courseLecturer}
                  onChange={(e) => setCourseLecturer(e.target.value)}
                  placeholder="Dosen pengampu (opsional)"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                />
                <button
                  type="submit"
                  className="w-full py-2 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Simpan Mata Kuliah
                </button>
              </form>
            </div>

            <div className="lg:col-span-7 space-y-4">
              {krsDrafts.length > 0 && (
                <div className="bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="font-display font-semibold text-sm">Konfirmasi Hasil Ekstrak KRS</h4>
                    <button
                      type="button"
                      onClick={handleConfirmKrsDrafts}
                      className="px-3.5 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      Simpan Semua ({krsDrafts.length})
                    </button>
                  </div>
                  <div className="space-y-2">
                    {krsDrafts.map((d, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          value={d.name}
                          onChange={(e) =>
                            setKrsDrafts((prev) =>
                              prev.map((x, xi) => (xi === idx ? { ...x, name: e.target.value } : x)),
                            )
                          }
                          className="col-span-6 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                        />
                        <input
                          value={d.code}
                          onChange={(e) =>
                            setKrsDrafts((prev) =>
                              prev.map((x, xi) => (xi === idx ? { ...x, code: e.target.value } : x)),
                            )
                          }
                          className="col-span-3 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                        />
                        <span className="col-span-2 text-xs font-mono text-center">{d.sks} SKS</span>
                        <button
                          type="button"
                          onClick={() => setKrsDrafts((prev) => prev.filter((_, xi) => xi !== idx))}
                          className="col-span-1 text-rose-600 text-xs cursor-pointer"
                        >
                          Hapus
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
                <h3 className="font-display font-semibold text-base">Daftar Mata Kuliah Anda</h3>
                {courses.length === 0 ? (
                  <p className="text-xs text-slate-500 py-8 text-center">
                    Belum ada mata kuliah. Unggah KRS atau tambahkan manual di sebelah kiri.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {courses.map((c) => (
                      <div key={c.id} className="py-4 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold text-sm">{c.name}</p>
                            <p className="text-xs text-slate-500 font-mono">
                              {c.code ? `${c.code} · ` : ''}
                              {c.sks ?? 2} SKS
                              {c.day_of_week !== null ? ` · ${DAY_NAMES[c.day_of_week]}` : ''}
                              {c.lecturer ? ` · ${c.lecturer}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleAnalyzeCourse(c.id)}
                              disabled={analyzingCourseId === c.id}
                              className="px-3 py-1.5 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200 text-xs font-semibold cursor-pointer disabled:opacity-60"
                            >
                              {analyzingCourseId === c.id ? 'Menganalisis...' : 'Analisis Topik'}
                            </button>
                            <button
                              type="button"
                              onClick={() => onNavigate('modules')}
                              className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                            >
                              <BookOpen className="w-3.5 h-3.5" />
                              Tautkan Modul
                            </button>
                          </div>
                        </div>

                        {c.analysis && (
                          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs space-y-2">
                            <p className="font-semibold text-teal-700 dark:text-teal-300">
                              Perkiraan Topik (Estimasi — cocokan dengan RPS kampus)
                            </p>
                            <ul className="space-y-1">
                              {(c.analysis.estimatedTopics ?? []).slice(0, 5).map((t, ti) => (
                                <li key={ti}>
                                  Minggu {t.week}: <strong>{t.topic}</strong> ({t.priority})
                                </li>
                              ))}
                            </ul>
                            {c.analysis.weeklyPlan && (
                              <p className="text-slate-600 dark:text-slate-300">
                                <strong>Rencana Mingguan:</strong> {c.analysis.weeklyPlan}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
