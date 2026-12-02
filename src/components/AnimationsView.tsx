import { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  Sparkles,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import type { AnimationRow, ModuleRow } from '../types/nursemate.ts';
import type { DepthMode } from '../lib/preferences.ts';
import { apiFetch } from '../lib/supabaseClient.ts';

interface AnimationsViewProps {
  session: Session;
  modules: ModuleRow[];
  animations: AnimationRow[];
  initialTopic?: string;
  initialModuleId?: string | null;
  depthMode: DepthMode;
  onRefreshAnimations: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const CATEGORIES = [
  { id: 'patofisiologi', label: 'Alur Patofisiologi' },
  { id: 'anatomi', label: 'Anatomi & Fisiologi' },
  { id: 'prosedur', label: 'Langkah Prosedur' },
  { id: 'perbandingan', label: 'Perbandingan' },
  { id: 'mnemonik', label: 'Kartu Mnemonik' },
] as const;

export function AnimationsView({
  session,
  modules,
  animations,
  initialTopic,
  initialModuleId,
  depthMode,
  onRefreshAnimations,
  onNotify,
}: AnimationsViewProps) {
  const [topic, setTopic] = useState(initialTopic || '');
  const [moduleId, setModuleId] = useState<string>(initialModuleId || '');
  const [category, setCategory] = useState<string>('prosedur');
  const [generating, setGenerating] = useState(false);

  const [selectedAnimId, setSelectedAnimId] = useState<string | null>(animations[0]?.id ?? null);
  const [sceneIdx, setSceneIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);

  const [generatingImg, setGeneratingImg] = useState(false);
  const [aiImage, setAiImage] = useState<{ url: string; label: string } | null>(null);

  useEffect(() => {
    if (initialTopic) setTopic(initialTopic);
    if (initialModuleId) setModuleId(initialModuleId);
  }, [initialTopic, initialModuleId]);

  useEffect(() => {
    if (!selectedAnimId && animations[0]?.id) {
      setSelectedAnimId(animations[0].id);
    }
  }, [animations, selectedAnimId]);

  const activeAnim = useMemo(
    () => animations.find((a) => a.id === selectedAnimId) ?? animations[0] ?? null,
    [animations, selectedAnimId],
  );

  const scenes = activeAnim?.scenes ?? [];
  const currentScene = scenes[sceneIdx] ?? scenes[0] ?? null;

  useEffect(() => {
    if (!playing || scenes.length <= 1) return;
    const intervalMs = Math.round(4500 / speed);
    const timer = window.setInterval(() => {
      setSceneIdx((prev) => (prev + 1) % scenes.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [playing, speed, scenes.length]);

  const sanitizedSvg = useMemo(() => {
    if (!currentScene?.svgMarkup) return '';
    return DOMPurify.sanitize(currentScene.svgMarkup, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed'],
      FORBID_ATTR: ['onload', 'onclick', 'onerror', 'onmouseover', 'href', 'xlink:href'],
      ADD_TAGS: ['style', 'animate', 'animateTransform', 'animateMotion'],
    });
  }, [currentScene?.svgMarkup]);

  const handleGenerateAnimation = async () => {
    if (!topic.trim()) {
      onNotify('Masukkan topik keperawatan yang ingin dianimasikan.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const res = await apiFetch<{ animation: AnimationRow }>('/api/animations/generate', session, {
        method: 'POST',
        body: JSON.stringify({
          topic: topic.trim(),
          moduleId: moduleId || null,
          category,
          depthMode,
        }),
      });
      await onRefreshAnimations();
      setSelectedAnimId(res.animation.id);
      setSceneIdx(0);
      setPlaying(true);
      onNotify('Animasi adegan berhasil dibuat.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat animasi.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerateIllustration = async () => {
    const targetTopic = topic.trim() || activeAnim?.topic || '';
    if (!targetTopic) {
      onNotify('Masukkan topik untuk ilustrasi gambar.', 'error');
      return;
    }
    setGeneratingImg(true);
    try {
      const res = await apiFetch<{ imageUrl: string; label: string }>('/api/animations/image', session, {
        method: 'POST',
        body: JSON.stringify({ topic: targetTopic }),
      });
      setAiImage({ url: res.imageUrl, label: res.label });
      onNotify('Ilustrasi gambar berhasil dibuat.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat ilustrasi gambar.', 'error');
    } finally {
      setGeneratingImg(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Generator Controls */}
      <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="font-display font-semibold text-lg">Studio Animasi & Ilustrasi Klinis</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Visualisasikan patofisiologi, anatomi, atau langkah prosedur keperawatan dalam adegan SVG berurutan berlabel Bahasa Indonesia.
          </p>
        </div>

        <div className="grid md:grid-cols-12 gap-3">
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="Contoh: Mekanisme Gagal Jantung Kongestif atau Pemasangan Infus"
            className="md:col-span-5 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
          />

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Jenis animasi"
            className="md:col-span-3 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
          >
            {CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>

          <select
            value={moduleId}
            onChange={(e) => setModuleId(e.target.value)}
            aria-label="Acuan modul opsional"
            className="md:col-span-4 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
          >
            <option value="">Tanpa acuan modul spesifik</option>
            {modules
              .filter((m) => m.status === 'ready')
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleGenerateAnimation}
            disabled={generating}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {generating ? 'Menyusun Adegan...' : 'Buat Animasi Adegan'}
          </button>

          <button
            type="button"
            onClick={handleGenerateIllustration}
            disabled={generatingImg}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {generatingImg ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
            {generatingImg ? 'Membuat Gambar...' : 'Buat Ilustrasi Gambar AI'}
          </button>
        </div>
      </section>

      {aiImage && (
        <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-semibold text-sm">Ilustrasi Gambar</h3>
            <span className="text-xs font-mono text-amber-700 dark:text-amber-300">{aiImage.label}</span>
          </div>
          <img
            src={aiImage.url}
            alt={`Ilustrasi keperawatan: ${topic}`}
            className="w-full max-h-[380px] object-contain rounded-xl bg-slate-50 dark:bg-slate-900"
          />
        </section>
      )}

      {/* Stage & Saved Deck */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-8 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
          {!currentScene ? (
            <div className="py-16 text-center space-y-2">
              <p className="text-sm font-medium">Belum ada adegan animasi dipilih</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ketik topik keperawatan di atas lalu tekan "Buat Animasi Adegan".
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs text-teal-700 dark:text-teal-300 font-mono">
                    Adegan {sceneIdx + 1} / {scenes.length} · {currentScene.category}
                  </p>
                  <h3 className="font-display font-bold text-lg">{currentScene.title}</h3>
                </div>
                <div className="flex items-center gap-1.5">
                  {[0.75, 1, 1.5].map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => setSpeed(sp)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-mono cursor-pointer ${
                        speed === sp
                          ? 'bg-teal-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {sp}x
                    </button>
                  ))}
                </div>
              </div>

              {/* Sanitized SVG Container */}
              <div
                className="w-full aspect-video rounded-2xl bg-[#F8FAFC] border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center p-2 [&>svg]:w-full [&>svg]:h-full [&>svg]:max-h-full"
                dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
              />

              <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed bg-slate-50 dark:bg-slate-900 p-4 rounded-xl">
                {currentScene.narration}
              </p>

              {/* Playback Controls */}
              <div className="flex items-center justify-between gap-4 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setSceneIdx((prev) => (prev - 1 + scenes.length) % scenes.length);
                    }}
                    aria-label="Adegan sebelumnya"
                    className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlaying((p) => !p)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    {playing ? 'Jeda' : 'Putar'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setSceneIdx((prev) => (prev + 1) % scenes.length);
                    }}
                    aria-label="Adegan berikutnya"
                    className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5 flex-1 max-w-xs">
                  {scenes.map((sc, idx) => (
                    <button
                      key={sc.id || idx}
                      type="button"
                      onClick={() => {
                        setPlaying(false);
                        setSceneIdx(idx);
                      }}
                      aria-label={`Pilih adegan ${idx + 1}`}
                      className={`h-2 flex-1 rounded-full transition-colors cursor-pointer ${
                        idx === sceneIdx ? 'bg-teal-600' : 'bg-slate-200 dark:bg-slate-700'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </>
          )}
        </section>

        <aside className="lg:col-span-4 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <h3 className="font-display font-semibold text-base">Animasi Tersimpan</h3>
          {animations.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
              Belum ada animasi tersimpan.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {animations.map((anim) => (
                <button
                  key={anim.id}
                  type="button"
                  onClick={() => {
                    setSelectedAnimId(anim.id);
                    setSceneIdx(0);
                    setPlaying(false);
                  }}
                  className={`w-full py-3 text-left cursor-pointer ${
                    activeAnim?.id === anim.id ? 'text-teal-700 dark:text-teal-300 font-semibold' : ''
                  }`}
                >
                  <p className="text-sm truncate">{anim.topic}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                    {anim.scenes.length} adegan · {new Date(anim.created_at).toLocaleDateString('id-ID')}
                  </p>
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
