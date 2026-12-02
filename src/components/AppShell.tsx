import { useState, type ReactNode } from 'react';
import {
  BookOpen,
  Calendar,
  ClipboardCheck,
  Clock,
  FileQuestion,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PlaySquare,
  Search,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import type { NavSection } from '../types/nursemate.ts';
import type { DepthMode, ThemeMode } from '../lib/preferences.ts';

interface AppShellProps {
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  userName: string;
  userEmail: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
  depthMode: DepthMode;
  onToggleDepthMode: () => void;
  onSignOut: () => void;
  focusMode: boolean;
  pomodoroBadge?: string | null;
  children: ReactNode;
}

const NAV_ITEMS: { id: NavSection; label: string; shortLabel: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Beranda', shortLabel: 'Beranda', icon: LayoutDashboard },
  { id: 'modules', label: 'Modul & Ringkasan', shortLabel: 'Modul', icon: BookOpen },
  { id: 'animations', label: 'Animasi & Gambar', shortLabel: 'Animasi', icon: PlaySquare },
  { id: 'quizzes', label: 'Soal & Flashcard', shortLabel: 'Latihan', icon: FileQuestion },
  { id: 'osce', label: 'Latihan OSCE', shortLabel: 'OSCE', icon: ClipboardCheck },
  { id: 'schedule', label: 'Jadwal & KRS', shortLabel: 'Jadwal', icon: Calendar },
  { id: 'pomodoro', label: 'Timer Pomodoro', shortLabel: 'Fokus', icon: Clock },
  { id: 'search', label: 'Tanya AI Klinis', shortLabel: 'Tanya AI', icon: Search },
];

export function AppShell({
  activeNav,
  onSelectNav,
  userName,
  userEmail,
  theme,
  onToggleTheme,
  depthMode,
  onToggleDepthMode,
  onSignOut,
  focusMode,
  pomodoroBadge,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const currentTitle = NAV_ITEMS.find((n) => n.id === activeNav)?.label ?? 'NurseMate';

  if (focusMode) {
    return (
      <div className="min-h-screen bg-[#F6FAF9] dark:bg-[#0B1317] text-slate-900 dark:text-slate-100">
        <main className="max-w-4xl mx-auto px-4 py-8">{children}</main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6FAF9] dark:bg-[#0B1317] text-slate-900 dark:text-slate-100 flex">
      {/* Sidebar Desktop */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white dark:bg-[#111C22] border-r border-slate-200 dark:border-slate-800 z-30">
        <div className="px-6 py-5 flex items-center gap-2.5 border-b border-slate-100 dark:border-slate-800">
          <div className="w-9 h-9 rounded-xl bg-teal-600 text-white flex items-center justify-center shrink-0">
            <HeartPulse className="w-5 h-5" aria-hidden="true" />
          </div>
          <span className="font-display font-bold text-lg tracking-tight whitespace-nowrap">NurseMate</span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Navigasi utama">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectNav(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal-600 dark:text-teal-400' : ''}`} aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'pomodoro' && pomodoroBadge && (
                  <span className="font-mono text-xs text-teal-700 dark:text-teal-300 tabular-nums">
                    {pomodoroBadge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <button
            type="button"
            onClick={onToggleDepthMode}
            className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-teal-400 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 whitespace-nowrap">
              <Sparkles className="w-3.5 h-3.5 text-teal-600" aria-hidden="true" />
              Mode Teliti
            </span>
            <span className={`font-mono ${depthMode === 'thorough' ? 'text-teal-600 dark:text-teal-400 font-semibold' : 'text-slate-400'}`}>
              {depthMode === 'thorough' ? 'Aktif' : 'Standar'}
            </span>
          </button>

          <div className="flex items-center justify-between gap-2 px-1">
            <div className="min-w-0">
              <p className="text-sm font-medium truncate">{userName || 'Mahasiswa'}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{userEmail}</p>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              title="Keluar"
              aria-label="Keluar dari akun"
              className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0 pb-20 lg:pb-8">
        <header className="sticky top-0 z-20 bg-[#F6FAF9]/90 dark:bg-[#0B1317]/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80 px-4 sm:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden font-display font-bold text-base text-teal-700 dark:text-teal-300 whitespace-nowrap">
              NurseMate
            </span>
            <span className="lg:hidden text-slate-300 dark:text-slate-700" aria-hidden="true">/</span>
            <h1 className="font-display font-semibold text-base sm:text-lg truncate">
              {currentTitle}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
              className="p-2 rounded-xl bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-teal-400 transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu lengkap"
              className="lg:hidden p-2 rounded-xl bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-8 py-6 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Nav (max 5 items, <= 15% height) */}
      <nav
        aria-label="Navigasi cepat seluler"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#111C22]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-2 py-1.5 grid grid-cols-5 gap-1"
      >
        {(['dashboard', 'modules', 'quizzes', 'osce', 'search'] as NavSection[]).map((id) => {
          const item = NAV_ITEMS.find((n) => n.id === id)!;
          const Icon = item.icon;
          const active = activeNav === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectNav(id)}
              className={`flex flex-col items-center justify-center py-1.5 rounded-xl text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4 mb-0.5" aria-hidden="true" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Mobile Full Menu Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-black/50 flex justify-end">
          <div className="w-72 bg-white dark:bg-[#111C22] h-full p-5 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="font-display font-bold text-lg">Menu NurseMate</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Tutup menu"
                  className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeNav === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectNav(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium cursor-pointer ${
                        active
                          ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <button
                type="button"
                onClick={onToggleDepthMode}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium cursor-pointer"
              >
                <span>Mode Teliti AI</span>
                <span className="font-mono text-teal-600">{depthMode === 'thorough' ? 'Aktif' : 'Standar'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSignOut();
                }}
                className="w-full py-2.5 px-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Keluar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
