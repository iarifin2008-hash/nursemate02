import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import type { FlashcardRow, ModuleRow, QuestionRow, QuizRow } from '../types/nursemate.ts';
import type { DepthMode } from '../lib/preferences.ts';
import { apiFetch, getSupabaseClient } from '../lib/supabaseClient.ts';
import { calculateSm2, isCardDue } from '../lib/sm2.ts';

interface QuizzesViewProps {
  session: Session;
  modules: ModuleRow[];
  flashcards: FlashcardRow[];
  depthMode: DepthMode;
  onRefreshFlashcards: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function QuizzesView({
  session,
  modules,
  flashcards,
  depthMode,
  onRefreshFlashcards,
  onNotify,
}: QuizzesViewProps) {
  const [tab, setTab] = useState<'quiz' | 'flashcard'>('quiz');

  // Quiz Generator Config
  const [selectedModIds, setSelectedModIds] = useState<string[]>([]);
  const [questionType, setQuestionType] = useState<'mcq' | 'sata' | 'case' | 'truefalse' | 'short'>('mcq');
  const [count, setCount] = useState(5);
  const [bloom, setBloom] = useState<'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6'>('C3');
  const [focusTopic, setFocusTopic] = useState('');
  const [sampleQuestions, setSampleQuestions] = useState('');
  const [useTimer, setUseTimer] = useState(false);
  const [generating, setGenerating] = useState(false);

  // Active Quiz Session
  const [activeQuiz, setActiveQuiz] = useState<QuizRow | null>(null);
  const [questions, setQuestions] = useState<QuestionRow[]>([]);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [submitted, setSubmitted] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  // Flashcard state
  const [flipped, setFlipped] = useState(false);
  const [manualFront, setManualFront] = useState('');
  const [manualBack, setManualBack] = useState('');

  const dueCards = useMemo(() => flashcards.filter((c) => isCardDue(c.due_at)), [flashcards]);
  const currentCard = dueCards[0] ?? null;

  useEffect(() => {
    if (!useTimer || !activeQuiz || submitted || secondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [useTimer, activeQuiz, submitted, secondsLeft]);

  const handleGenerateQuiz = async () => {
    if (selectedModIds.length === 0 && !sampleQuestions.trim()) {
      onNotify('Pilih minimal 1 modul atau tempel contoh soal.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const res = await apiFetch<{ quiz: QuizRow; questions: QuestionRow[] }>('/api/quizzes/generate', session, {
        method: 'POST',
        body: JSON.stringify({
          moduleIds: selectedModIds,
          questionType,
          count,
          bloom,
          focusTopic,
          sampleQuestions,
          depthMode,
        }),
      });
      setActiveQuiz(res.quiz);
      setQuestions(res.questions);
      setAnswers({});
      setSubmitted(false);
      setSecondsLeft(res.questions.length * 60);
      onNotify(`Berhasil membuat ${res.questions.length} soal latihan.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat soal.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const isAnswerCorrect = (q: QuestionRow, userAns: string | string[] | undefined): boolean => {
    const correct = q.answer?.correct;
    if (!userAns) return false;
    if (Array.isArray(correct)) {
      const userArr = Array.isArray(userAns) ? userAns : [userAns];
      return (
        correct.length === userArr.length &&
        correct.every((c) => userArr.some((u) => u.trim().toLowerCase() === String(c).trim().toLowerCase()))
      );
    }
    const uStr = Array.isArray(userAns) ? userAns.join(', ') : userAns;
    return uStr.trim().toLowerCase() === String(correct ?? '').trim().toLowerCase();
  };

  const handleSubmitQuiz = async () => {
    if (!activeQuiz || questions.length === 0) return;
    setSubmitted(true);
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const wrongQuestions = questions.filter((q) => !isAnswerCorrect(q, answers[q.id]));
    const correctCount = questions.length - wrongQuestions.length;
    const score = Math.round((correctCount / questions.length) * 100);

    try {
      await supabase.from('quiz_attempts').insert({
        quiz_id: activeQuiz.id,
        score,
        total: questions.length,
        answers: questions.map((q) => ({
          questionId: q.id,
          userAnswer: answers[q.id] ?? null,
          correct: isAnswerCorrect(q, answers[q.id]),
        })),
        finished_at: new Date().toISOString(),
      });

      if (wrongQuestions.length > 0) {
        const cardsToInsert = wrongQuestions.map((wq) => ({
          question_id: wq.id,
          front: wq.stem,
          back: `Jawaban benar: ${Array.isArray(wq.answer?.correct) ? wq.answer.correct.join(', ') : wq.answer?.correct}\n\n${wq.explanation || ''}`,
          ease: 2.5,
          interval_days: 0,
          reps: 0,
          due_at: new Date().toISOString(),
        }));
        await supabase.from('flashcards').insert(cardsToInsert);
        await onRefreshFlashcards();
        onNotify(`${wrongQuestions.length} soal salah otomatis masuk ke Flashcard SM-2.`, 'success');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan hasil kuis.', 'error');
    }
  };

  const handleGenerateRemedial = async () => {
    const wrong = questions.filter((q) => !isAnswerCorrect(q, answers[q.id]));
    if (!wrong.length) return;
    setGenerating(true);
    try {
      const weakTopics = Array.from(new Set(wrong.map((w) => w.topic || 'Umum')));
      const res = await apiFetch<{ quiz: QuizRow; questions: QuestionRow[] }>('/api/quizzes/remedial', session, {
        method: 'POST',
        body: JSON.stringify({
          weakTopics,
          wrongStems: wrong.map((w) => w.stem),
          moduleIds: activeQuiz?.module_ids ?? selectedModIds,
        }),
      });
      setActiveQuiz(res.quiz);
      setQuestions(res.questions);
      setAnswers({});
      setSubmitted(false);
      onNotify('Soal remedial siap dikerjakan.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat soal remedial.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleReviewFlashcard = async (quality: number) => {
    if (!currentCard) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const next = calculateSm2(
      { ease: currentCard.ease, intervalDays: currentCard.interval_days, reps: currentCard.reps },
      quality,
    );
    try {
      const { error } = await supabase
        .from('flashcards')
        .update({
          ease: next.ease,
          interval_days: next.intervalDays,
          reps: next.reps,
          due_at: next.dueAt,
        })
        .eq('id', currentCard.id);
      if (error) throw error;
      setFlipped(false);
      await onRefreshFlashcards();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui flashcard.', 'error');
    }
  };

  const handleAddManualFlashcard = async () => {
    if (!manualFront.trim() || !manualBack.trim()) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    try {
      const { error } = await supabase.from('flashcards').insert({
        front: manualFront.trim(),
        back: manualBack.trim(),
        ease: 2.5,
        interval_days: 0,
        reps: 0,
        due_at: new Date().toISOString(),
      });
      if (error) throw error;
      setManualFront('');
      setManualBack('');
      await onRefreshFlashcards();
      onNotify('Kartu flashcard ditambahkan.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah flashcard.', 'error');
    }
  };

  const wrongQuestions = questions.filter((q) => !isAnswerCorrect(q, answers[q.id]));
  const weakTopicCounts = wrongQuestions.reduce<Record<string, number>>((acc, q) => {
    const t = q.topic || 'Umum';
    acc[t] = (acc[t] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setTab('quiz')}
          className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            tab === 'quiz'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Latihan Soal UKMPPN / NCLEX
        </button>
        <button
          type="button"
          onClick={() => setTab('flashcard')}
          className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            tab === 'flashcard'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Flashcard SM-2 ({dueCards.length} jatuh tempo)
        </button>
      </div>

      {tab === 'quiz' ? (
        <div className="space-y-6">
          {/* Config Panel */}
          {!activeQuiz && (
            <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
              <div className="space-y-1">
                <h2 className="font-display font-semibold text-lg">Buat Sesi Latihan Soal</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pilih modul sebagai sumber materi, atau tempel contoh soal Anda untuk dibuatkan variasi baru.
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Pilih Modul Sumber</p>
                {modules.filter((m) => m.status === 'ready').length === 0 ? (
                  <p className="text-xs text-slate-500">Belum ada modul siap. Anda tetap bisa menempel contoh soal di bawah.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {modules
                      .filter((m) => m.status === 'ready')
                      .map((m) => {
                        const checked = selectedModIds.includes(m.id);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() =>
                              setSelectedModIds((prev) =>
                                checked ? prev.filter((id) => id !== m.id) : [...prev, m.id],
                              )
                            }
                            className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                              checked
                                ? 'bg-teal-600 text-white border-teal-600'
                                : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {m.title}
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Jenis Soal</label>
                  <select
                    value={questionType}
                    onChange={(e) => setQuestionType(e.target.value as typeof questionType)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    <option value="mcq">Pilihan Ganda (UKMPPN)</option>
                    <option value="case">Kasus Klinis (Vignette)</option>
                    <option value="sata">Pilih Semua Benar (SATA)</option>
                    <option value="truefalse">Benar / Salah</option>
                    <option value="short">Isian Singkat</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">Jumlah Soal</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={count}
                    onChange={(e) => setCount(Math.min(20, Math.max(1, Number(e.target.value) || 5)))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">Level Bloom</label>
                  <select
                    value={bloom}
                    onChange={(e) => setBloom(e.target.value as typeof bloom)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    <option value="C1">C1 · Mengingat</option>
                    <option value="C2">C2 · Memahami</option>
                    <option value="C3">C3 · Menerapkan</option>
                    <option value="C4">C4 · Menganalisis</option>
                    <option value="C5">C5 · Mengevaluasi</option>
                    <option value="C6">C6 · Mencipta</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">Topik Fokus (Opsional)</label>
                  <input
                    type="text"
                    value={focusTopic}
                    onChange={(e) => setFocusTopic(e.target.value)}
                    placeholder="Mis. Keseimbangan cairan"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  Atau Tempel Contoh Soal Sendiri (AI membuat variasi serupa)
                </label>
                <textarea
                  rows={3}
                  value={sampleQuestions}
                  onChange={(e) => setSampleQuestions(e.target.value)}
                  placeholder="Tempel 1-2 soal latihan kampus Anda di sini..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4">
                <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useTimer}
                    onChange={(e) => setUseTimer(e.target.checked)}
                    className="rounded border-slate-300 text-teal-600"
                  />
                  Aktifkan mode timer (1 menit per soal)
                </label>

                <button
                  type="button"
                  onClick={handleGenerateQuiz}
                  disabled={generating}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  {generating ? 'Menyusun Soal...' : 'Mulai Buat Soal'}
                </button>
              </div>
            </section>
          )}

          {/* Quiz Runner */}
          {activeQuiz && (
            <section className="space-y-6">
              <div className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display font-bold text-lg">{activeQuiz.title}</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {questions.length} soal · Terjawab {Object.keys(answers).length}/{questions.length}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {useTimer && !submitted && (
                    <span className="inline-flex items-center gap-1.5 font-mono text-sm font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
                      <Clock className="w-4 h-4" />
                      {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveQuiz(null);
                      setQuestions([]);
                      setSubmitted(false);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
                  >
                    Buat Kuis Baru
                  </button>
                </div>
              </div>

              {submitted && (
                <div className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="text-xs text-slate-500">Skor Akhir</p>
                      <p className="text-3xl font-display font-bold tabular-nums text-teal-700 dark:text-teal-300">
                        {Math.round(((questions.length - wrongQuestions.length) / questions.length) * 100)}/100
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                        Benar {questions.length - wrongQuestions.length} dari {questions.length} soal
                      </p>
                    </div>
                    {wrongQuestions.length > 0 && (
                      <button
                        type="button"
                        onClick={handleGenerateRemedial}
                        disabled={generating}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        <RotateCcw className="w-4 h-4" />
                        {generating ? 'Menyusun...' : 'Buat Soal Remedial dari yang Salah'}
                      </button>
                    )}
                  </div>

                  {Object.keys(weakTopicCounts).length > 0 && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs space-y-1">
                      <p className="font-semibold">Analisis Topik Lemah:</p>
                      <p className="text-slate-600 dark:text-slate-300">
                        {Object.entries(weakTopicCounts)
                          .map(([t, n]) => `${t} (${n} salah)`)
                          .join(' · ')}
                      </p>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-4">
                {questions.map((q, idx) => {
                  const userAns = answers[q.id];
                  const correct = submitted && isAnswerCorrect(q, userAns);
                  return (
                    <div
                      key={q.id}
                      className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-xs font-mono text-slate-500">
                          Soal {idx + 1} · {q.bloom || 'C3'} · {q.topic || 'Keperawatan'}
                        </p>
                        {submitted && (
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-semibold ${
                              correct ? 'text-emerald-600' : 'text-rose-600'
                            }`}
                          >
                            {correct ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                            {correct ? 'Benar' : 'Perlu Ulasan'}
                          </span>
                        )}
                      </div>

                      <p className="text-sm font-medium leading-relaxed">{q.stem}</p>

                      {q.type === 'short' ? (
                        <input
                          type="text"
                          disabled={submitted}
                          value={typeof userAns === 'string' ? userAns : ''}
                          onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                          placeholder="Ketik jawaban singkat Anda..."
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm"
                        />
                      ) : (
                        <div className="space-y-2">
                          {(q.options ?? []).map((opt, oi) => {
                            const selected = Array.isArray(userAns)
                              ? userAns.includes(opt)
                              : userAns === opt;
                            return (
                              <button
                                key={oi}
                                type="button"
                                disabled={submitted}
                                onClick={() => {
                                  if (q.type === 'sata') {
                                    const currentArr = Array.isArray(userAns) ? userAns : [];
                                    const nextArr = currentArr.includes(opt)
                                      ? currentArr.filter((x) => x !== opt)
                                      : [...currentArr, opt];
                                    setAnswers((prev) => ({ ...prev, [q.id]: nextArr }));
                                  } else {
                                    setAnswers((prev) => ({ ...prev, [q.id]: opt }));
                                  }
                                }}
                                className={`w-full text-left px-4 py-2.5 rounded-xl border text-sm transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-teal-50 dark:bg-teal-950/50 border-teal-500 text-teal-900 dark:text-teal-100 font-medium'
                                    : 'bg-slate-50/60 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 hover:border-teal-400'
                                }`}
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {submitted && (
                        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
                          <p className="font-semibold text-teal-700 dark:text-teal-300">
                            Kunci Jawaban:{' '}
                            {Array.isArray(q.answer?.correct)
                              ? q.answer.correct.join(', ')
                              : String(q.answer?.correct ?? '')}
                          </p>
                          <p className="text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                            {q.explanation}
                          </p>
                          {q.source_ref && (
                            <p className="text-slate-500 font-mono">Rujukan modul: {q.source_ref}</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {!submitted && questions.length > 0 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSubmitQuiz}
                    className="px-6 py-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold cursor-pointer"
                  >
                    Selesai & Periksa Jawaban
                  </button>
                </div>
              )}
            </section>
          )}
        </div>
      ) : (
        /* Flashcard SM-2 */
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-8 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6">
            {!currentCard ? (
              <div className="py-12 text-center space-y-2">
                <Layers className="w-8 h-8 text-teal-600 mx-auto" aria-hidden="true" />
                <h3 className="font-display font-semibold text-base">Semua Flashcard Sudah Terulas</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Total koleksi: {flashcards.length} kartu. Soal yang salah saat kuis otomatis masuk ke sini.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="flex items-center justify-between text-xs text-slate-500 font-mono">
                  <span>Jatuh tempo: {dueCards.length} kartu</span>
                  <span>Interval saat ini: {currentCard.interval_days} hari · Ease {currentCard.ease}</span>
                </div>

                <div
                  onClick={() => setFlipped((f) => !f)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setFlipped((f) => !f);
                  }}
                  className="min-h-[220px] p-6 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex flex-col justify-center items-center text-center cursor-pointer"
                >
                  <p className="text-[11px] font-mono text-teal-700 dark:text-teal-300 mb-3">
                    {flipped ? 'JAWABAN & PEMBAHASAN' : 'PERTANYAAN (KLIK UNTUK BALIK)'}
                  </p>
                  <p className="text-sm sm:text-base leading-relaxed whitespace-pre-line max-w-xl">
                    {flipped ? currentCard.back : currentCard.front}
                  </p>
                </div>

                {flipped ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      { q: 1, label: 'Lupa (Ulang)', cls: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200 border-rose-200 dark:border-rose-800' },
                      { q: 3, label: 'Sulit', cls: 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800' },
                      { q: 4, label: 'Baik', cls: 'bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200 border-teal-200 dark:border-teal-800' },
                      { q: 5, label: 'Mudah', cls: 'bg-emerald-600 text-white border-emerald-600' },
                    ].map((btn) => (
                      <button
                        key={btn.q}
                        type="button"
                        onClick={() => handleReviewFlashcard(btn.q)}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-semibold cursor-pointer ${btn.cls}`}
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setFlipped(true)}
                    className="w-full py-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold cursor-pointer"
                  >
                    Tampilkan Jawaban
                  </button>
                )}
              </div>
            )}
          </section>

          <aside className="lg:col-span-4 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="font-display font-semibold text-base">Tambah Kartu Manual</h3>
            <input
              type="text"
              value={manualFront}
              onChange={(e) => setManualFront(e.target.value)}
              placeholder="Sisi depan (pertanyaan/istilah)"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
            />
            <textarea
              rows={3}
              value={manualBack}
              onChange={(e) => setManualBack(e.target.value)}
              placeholder="Sisi belakang (jawaban/penjelasan)"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
            />
            <button
              type="button"
              onClick={handleAddManualFlashcard}
              className="w-full py-2 px-3 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Simpan Kartu
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}
