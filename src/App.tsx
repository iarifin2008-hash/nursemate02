import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import { getSupabaseClient, loadPublicConfig } from './lib/supabaseClient.ts';
import {
  applyTheme,
  dismissOnboarding,
  getStoredDepthMode,
  getStoredTheme,
  isOnboardingDismissed,
  setStoredDepthMode,
  type DepthMode,
  type ThemeMode,
} from './lib/preferences.ts';
import {
  computeRemainingSeconds,
  DEFAULT_POMODORO_SETTINGS,
  formatTimerSeconds,
  getNextPomodoroPhase,
  getPhaseDurationSeconds,
  type PomodoroPhase,
  type PomodoroSettings,
} from './lib/pomodoro.ts';
import { findDueReminders, type ScheduleItem } from './lib/scheduleUtils.ts';
import type {
  AnimationRow,
  Course,
  FlashcardRow,
  ModuleRow,
  NavSection,
  OsceAttemptRow,
  OsceStationRow,
  PomodoroSessionRow,
  Profile,
  ScheduleRow,
  SearchHistoryRow,
} from './types/nursemate.ts';
import { SetupPage } from './components/SetupPage.tsx';
import { AuthPage } from './components/AuthPage.tsx';
import { AppShell } from './components/AppShell.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { ModulesView } from './components/ModulesView.tsx';
import { AnimationsView } from './components/AnimationsView.tsx';
import { QuizzesView } from './components/QuizzesView.tsx';
import { OsceView } from './components/OsceView.tsx';
import { ScheduleKrsView } from './components/ScheduleKrsView.tsx';
import { PomodoroView } from './components/PomodoroView.tsx';
import { SearchView } from './components/SearchView.tsx';

interface ToastItem {
  id: string;
  message: string;
  type: 'success' | 'error';
}

function playGentleChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(528, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.35);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.7);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.75);
  } catch {
    // abaikan
  }
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');

  // UI Preferences (localStorage only)
  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme());
  const [depthMode, setDepthMode] = useState<DepthMode>(() => getStoredDepthMode());
  const [onboardingDone, setOnboardingDone] = useState(() => isOnboardingDismissed());

  // User data from Supabase
  const [profile, setProfile] = useState<Profile | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [modules, setModules] = useState<ModuleRow[]>([]);
  const [animations, setAnimations] = useState<AnimationRow[]>([]);
  const [flashcards, setFlashcards] = useState<FlashcardRow[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [pomodoroSessions, setPomodoroSessions] = useState<PomodoroSessionRow[]>([]);
  const [osceStations, setOsceStations] = useState<OsceStationRow[]>([]);
  const [osceAttempts, setOsceAttempts] = useState<OsceAttemptRow[]>([]);
  const [searchHistory, setSearchHistory] = useState<SearchHistoryRow[]>([]);

  // Cross-view context
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);
  const [animSeed, setAnimSeed] = useState<{ topic: string; moduleId: string | null }>({
    topic: '',
    moduleId: null,
  });
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const notifiedReminderKeysRef = useRef<Set<string>>(new Set());

  // Global Pomodoro state (Date.now delta)
  const [pomoSettings, setPomoSettings] = useState<PomodoroSettings>(DEFAULT_POMODORO_SETTINGS);
  const [pomoPhase, setPomoPhase] = useState<PomodoroPhase>('focus');
  const [pomoRunning, setPomoRunning] = useState(false);
  const [pomoTargetEndMs, setPomoTargetEndMs] = useState<number | null>(null);
  const [pomoPausedRemaining, setPomoPausedRemaining] = useState<number>(() =>
    getPhaseDurationSeconds('focus', DEFAULT_POMODORO_SETTINGS),
  );
  const [pomoRemaining, setPomoRemaining] = useState<number>(() =>
    getPhaseDurationSeconds('focus', DEFAULT_POMODORO_SETTINGS),
  );
  const [pomoCompletedCount, setPomoCompletedCount] = useState(0);
  const [pomoCourseId, setPomoCourseId] = useState('');
  const [pomoFocusMode, setPomoFocusMode] = useState(false);
  const pomoStartedAtRef = useRef<string | null>(null);

  const notify = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const loadAllUserData = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const [profRes, courseRes, modRes, animRes, cardRes, schedRes, pomoRes, stRes, attRes, histRes] =
      await Promise.all([
        supabase.from('profiles').select('*').maybeSingle(),
        supabase.from('courses').select('*').order('created_at', { ascending: false }),
        supabase.from('modules').select('*').order('created_at', { ascending: false }),
        supabase.from('animations').select('*').order('created_at', { ascending: false }),
        supabase.from('flashcards').select('*').order('due_at', { ascending: true }),
        supabase.from('schedules').select('*').order('starts_at', { ascending: true }),
        supabase.from('pomodoro_sessions').select('*').order('started_at', { ascending: false }).limit(60),
        supabase.from('osce_stations').select('*').order('created_at', { ascending: false }),
        supabase.from('osce_attempts').select('*').order('created_at', { ascending: false }).limit(30),
        supabase.from('search_history').select('*').order('created_at', { ascending: false }).limit(25),
      ]);

    const firstErr = [profRes.error, courseRes.error, modRes.error].find(Boolean);
    if (firstErr && (firstErr.code === 'PGRST205' || /could not find the table|does not exist/i.test(firstErr.message))) {
      setSchemaMissing(true);
      return;
    }
    setSchemaMissing(false);

    if (profRes.data) setProfile(profRes.data as Profile);
    if (courseRes.data) setCourses(courseRes.data as Course[]);
    if (modRes.data) setModules(modRes.data as ModuleRow[]);
    if (animRes.data) setAnimations(animRes.data as AnimationRow[]);
    if (cardRes.data) setFlashcards(cardRes.data as FlashcardRow[]);
    if (schedRes.data) setSchedules(schedRes.data as ScheduleRow[]);
    if (pomoRes.data) setPomodoroSessions(pomoRes.data as PomodoroSessionRow[]);
    if (stRes.data) setOsceStations(stRes.data as OsceStationRow[]);
    if (attRes.data) setOsceAttempts(attRes.data as OsceAttemptRow[]);
    if (histRes.data) setSearchHistory(histRes.data as SearchHistoryRow[]);
  }, []);

  const initApp = useCallback(async () => {
    setBooting(true);
    try {
      const cfg = await loadPublicConfig(true);
      setConfigured(cfg.configured);
      if (!cfg.configured) {
        setBooting(false);
        return;
      }

      const supabase = getSupabaseClient();
      if (!supabase) {
        setBooting(false);
        return;
      }

      const { data } = await supabase.auth.getSession();
      setSession(data.session ?? null);
      if (data.session) {
        await loadAllUserData();
      }
    } catch {
      setConfigured(false);
    } finally {
      setBooting(false);
    }
  }, [loadAllUserData]);

  useEffect(() => {
    initApp();
  }, [initApp]);

  useEffect(() => {
    if (!configured) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const { data: sub } = supabase.auth.onAuthStateChange(async (_event, newSession) => {
      setSession(newSession);
      if (newSession) {
        await loadAllUserData();
      } else {
        setCourses([]);
        setModules([]);
        setAnimations([]);
        setFlashcards([]);
        setSchedules([]);
        setPomodoroSessions([]);
        setOsceStations([]);
        setOsceAttempts([]);
        setSearchHistory([]);
      }
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, [configured, loadAllUserData]);

  // Schedule reminder poller while app is open
  useEffect(() => {
    if (!session || schedules.length === 0) return;
    const checkReminders = () => {
      const due = findDueReminders(
        schedules as unknown as ScheduleItem[],
        Date.now(),
        notifiedReminderKeysRef.current,
      );
      for (const rem of due) {
        notifiedReminderKeysRef.current.add(rem.key);
        const msg =
          rem.minutesBefore === 0
            ? `Sekarang: ${rem.title}`
            : `Pengingat (${rem.minutesBefore} menit lagi): ${rem.title}`;
        notify(msg, 'success');
        playGentleChime();
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification('NurseMate — Pengingat Jadwal', { body: msg });
          } catch {
            // abaikan
          }
        }
      }
    };

    checkReminders();
    const timer = window.setInterval(checkReminders, 20000);
    return () => window.clearInterval(timer);
  }, [session, schedules, notify]);

  // Pomodoro real-time Date.now() ticker
  const completePomodoroPhase = useCallback(async () => {
    setPomoRunning(false);
    setPomoTargetEndMs(null);
    playGentleChime();

    const plannedMins =
      pomoPhase === 'focus'
        ? pomoSettings.focusMinutes
        : pomoPhase === 'short_break'
          ? pomoSettings.shortBreakMinutes
          : pomoSettings.longBreakMinutes;

    const supabase = getSupabaseClient();
    if (supabase && session) {
      await supabase.from('pomodoro_sessions').insert({
        course_id: pomoCourseId || null,
        phase: pomoPhase,
        planned_minutes: plannedMins,
        actual_minutes: plannedMins,
        completed: true,
        started_at: pomoStartedAtRef.current || new Date(Date.now() - plannedMins * 60000).toISOString(),
        ended_at: new Date().toISOString(),
      });
      loadAllUserData();
    }

    const nextCount = pomoPhase === 'focus' ? pomoCompletedCount + 1 : pomoCompletedCount;
    if (pomoPhase === 'focus') setPomoCompletedCount(nextCount);
    const nextPhase = getNextPomodoroPhase(pomoPhase, pomoCompletedCount, pomoSettings.sessionsBeforeLongBreak);
    setPomoPhase(nextPhase);
    const nextSec = getPhaseDurationSeconds(nextPhase, pomoSettings);
    setPomoPausedRemaining(nextSec);
    setPomoRemaining(nextSec);

    const notice =
      pomoPhase === 'focus'
        ? 'Sesi fokus selesai! Saatnya istirahat sejenak.'
        : 'Istirahat selesai! Siap lanjut sesi fokus berikutnya.';
    notify(notice, 'success');
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification('NurseMate Pomodoro', { body: notice });
      } catch {
        // abaikan
      }
    }
  }, [pomoPhase, pomoSettings, pomoCourseId, pomoCompletedCount, session, loadAllUserData, notify]);

  useEffect(() => {
    if (!pomoRunning || pomoTargetEndMs === null) {
      document.title = 'NurseMate — Asisten Belajar Keperawatan';
      return;
    }

    const tick = () => {
      const rem = computeRemainingSeconds(pomoTargetEndMs, pomoPausedRemaining, Date.now());
      setPomoRemaining(rem);
      document.title = `${formatTimerSeconds(rem)} · NurseMate`;
      if (rem <= 0) {
        completePomodoroPhase();
      }
    };

    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [pomoRunning, pomoTargetEndMs, pomoPausedRemaining, completePomodoroPhase]);

  const handleTogglePomo = () => {
    if (pomoRunning) {
      const rem = computeRemainingSeconds(pomoTargetEndMs, pomoPausedRemaining, Date.now());
      setPomoRunning(false);
      setPomoTargetEndMs(null);
      setPomoPausedRemaining(rem);
      setPomoRemaining(rem);
    } else {
      if (!pomoStartedAtRef.current) {
        pomoStartedAtRef.current = new Date().toISOString();
      }
      const target = Date.now() + pomoPausedRemaining * 1000;
      setPomoTargetEndMs(target);
      setPomoRunning(true);
    }
  };

  const handleResetPomo = () => {
    setPomoRunning(false);
    setPomoTargetEndMs(null);
    pomoStartedAtRef.current = null;
    const sec = getPhaseDurationSeconds(pomoPhase, pomoSettings);
    setPomoPausedRemaining(sec);
    setPomoRemaining(sec);
  };

  const handleChangePomoPhase = (next: PomodoroPhase) => {
    setPomoRunning(false);
    setPomoTargetEndMs(null);
    pomoStartedAtRef.current = null;
    setPomoPhase(next);
    const sec = getPhaseDurationSeconds(next, pomoSettings);
    setPomoPausedRemaining(sec);
    setPomoRemaining(sec);
  };

  const handleSignOut = async () => {
    const supabase = getSupabaseClient();
    await supabase?.auth.signOut();
    setSession(null);
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-[#F6FAF9] dark:bg-[#0B1317] flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
          <span>Menyiapkan NurseMate...</span>
        </div>
      </div>
    );
  }

  if (!configured) {
    return <SetupPage onRetry={initApp} />;
  }

  if (!session) {
    return <AuthPage />;
  }

  if (schemaMissing) {
    return <SetupPage schemaOnly onRetry={initApp} />;
  }

  const displayName =
    profile?.full_name ||
    String(session.user.user_metadata?.full_name || '') ||
    session.user.email?.split('@')[0] ||
    'Mahasiswa';

  return (
    <>
      <AppShell
        activeNav={activeNav}
        onSelectNav={setActiveNav}
        userName={displayName}
        userEmail={session.user.email || ''}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        depthMode={depthMode}
        onToggleDepthMode={() => {
          const next = depthMode === 'standard' ? 'thorough' : 'standard';
          setDepthMode(next);
          setStoredDepthMode(next);
          notify(
            next === 'thorough'
              ? 'Mode Teliti diaktifkan (analisis AI lebih mendalam).'
              : 'Mode Standar diaktifkan (lebih cepat).',
            'success',
          );
        }}
        onSignOut={handleSignOut}
        focusMode={pomoFocusMode && activeNav === 'pomodoro'}
        pomodoroBadge={pomoRunning ? formatTimerSeconds(pomoRemaining) : null}
      >
        {activeNav === 'dashboard' && (
          <DashboardView
            userName={displayName}
            modules={modules}
            schedules={schedules}
            flashcards={flashcards}
            pomodoroSessions={pomodoroSessions}
            osceAttempts={osceAttempts}
            pomodoroDisplay={formatTimerSeconds(pomoRemaining)}
            pomodoroRunning={pomoRunning}
            showOnboarding={!onboardingDone && modules.length === 0}
            onDismissOnboarding={() => {
              dismissOnboarding();
              setOnboardingDone(true);
            }}
            onNavigate={setActiveNav}
            onOpenModule={(modId) => {
              setSelectedModuleId(modId);
              setActiveNav('modules');
            }}
          />
        )}

        {activeNav === 'modules' && (
          <ModulesView
            session={session}
            modules={modules}
            courses={courses}
            selectedModuleId={selectedModuleId}
            depthMode={depthMode}
            onSelectModule={setSelectedModuleId}
            onRefreshModules={loadAllUserData}
            onCreateAnimationForTopic={(topic, moduleId) => {
              setAnimSeed({ topic, moduleId });
              setActiveNav('animations');
            }}
            onNotify={notify}
          />
        )}

        {activeNav === 'animations' && (
          <AnimationsView
            session={session}
            modules={modules}
            animations={animations}
            initialTopic={animSeed.topic}
            initialModuleId={animSeed.moduleId}
            depthMode={depthMode}
            onRefreshAnimations={loadAllUserData}
            onNotify={notify}
          />
        )}

        {activeNav === 'quizzes' && (
          <QuizzesView
            session={session}
            modules={modules}
            flashcards={flashcards}
            depthMode={depthMode}
            onRefreshFlashcards={loadAllUserData}
            onNotify={notify}
          />
        )}

        {activeNav === 'osce' && (
          <OsceView
            session={session}
            modules={modules}
            stations={osceStations}
            attempts={osceAttempts}
            depthMode={depthMode}
            onRefreshOsce={loadAllUserData}
            onNotify={notify}
          />
        )}

        {activeNav === 'schedule' && (
          <ScheduleKrsView
            session={session}
            schedules={schedules}
            courses={courses}
            depthMode={depthMode}
            onRefreshAll={loadAllUserData}
            onNavigate={setActiveNav}
            onNotify={notify}
          />
        )}

        {activeNav === 'pomodoro' && (
          <PomodoroView
            phase={pomoPhase}
            remainingSeconds={pomoRemaining}
            running={pomoRunning}
            settings={pomoSettings}
            selectedCourseId={pomoCourseId}
            courses={courses}
            sessions={pomodoroSessions}
            focusMode={pomoFocusMode}
            onStartPause={handleTogglePomo}
            onReset={handleResetPomo}
            onSkipPhase={completePomodoroPhase}
            onChangePhase={handleChangePomoPhase}
            onChangeCourse={setPomoCourseId}
            onUpdateSettings={(next) => {
              setPomoSettings(next);
              if (!pomoRunning) {
                const sec = getPhaseDurationSeconds(pomoPhase, next);
                setPomoPausedRemaining(sec);
                setPomoRemaining(sec);
              }
            }}
            onToggleFocusMode={() => setPomoFocusMode((v) => !v)}
          />
        )}

        {activeNav === 'search' && (
          <SearchView
            session={session}
            modules={modules}
            history={searchHistory}
            depthMode={depthMode}
            onRefreshHistory={loadAllUserData}
            onNotify={notify}
          />
        )}
      </AppShell>

      {/* Global Toasts */}
      {toasts.length > 0 && (
        <div className="fixed bottom-20 lg:bottom-6 right-4 z-50 space-y-2 max-w-sm w-full pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              role="status"
              className={`pointer-events-auto p-3.5 rounded-2xl border shadow-lg text-xs font-medium flex items-start gap-2.5 ${
                t.type === 'error'
                  ? 'bg-rose-50 dark:bg-rose-950 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100'
                  : 'bg-white dark:bg-[#111C22] border-teal-200 dark:border-teal-800 text-slate-900 dark:text-slate-100'
              }`}
            >
              {t.type === 'error' ? (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
              )}
              <span className="flex-1 leading-relaxed">{t.message}</span>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                aria-label="Tutup notifikasi"
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
