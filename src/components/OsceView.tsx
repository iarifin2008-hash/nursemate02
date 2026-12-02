import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import type { ModuleRow, OsceAttemptRow, OsceItemRow, OsceStationRow } from '../types/nursemate.ts';
import type { DepthMode } from '../lib/preferences.ts';
import { apiFetch, getSupabaseClient } from '../lib/supabaseClient.ts';
import {
  analyzeDelivery,
  evaluateTranscript,
  mergeVerdicts,
  selectForSemanticReview,
} from '../lib/osceMatcher.js';
import { base64ToInt16, downsampleTo16k, floatToPcm16, int16ToBase64, pcm16ToFloat } from '../lib/osceLive.js';
import { enrichOsceItemsWithSpokenSynonyms } from '../lib/osceSynonyms.ts';

interface OsceViewProps {
  session: Session;
  modules: ModuleRow[];
  stations: OsceStationRow[];
  attempts: OsceAttemptRow[];
  depthMode: DepthMode;
  onRefreshOsce: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface LiveChecklistResult {
  id: string;
  status: 'met' | 'partial' | 'negated' | 'incorrect' | 'missed';
  evidence?: string;
  reason?: string;
  correction?: string;
  outOfOrder?: boolean;
  source?: string;
  disputed?: boolean;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function OsceView({
  session,
  modules,
  stations,
  attempts,
  depthMode,
  onRefreshOsce,
  onNotify,
}: OsceViewProps) {
  const [selectedStationId, setSelectedStationId] = useState<string | null>(stations[0]?.id ?? null);
  const [items, setItems] = useState<OsceItemRow[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);

  // Station creation
  const [showCreator, setShowCreator] = useState(stations.length === 0);
  const [sourceModuleId, setSourceModuleId] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [extracting, setExtracting] = useState(false);

  // Editor state
  const [editing, setEditing] = useState(false);
  const [newKeywordByItem, setNewKeywordByItem] = useState<Record<string, string>>({});

  // Practice / Exam session
  const [mode, setMode] = useState<'latihan' | 'ujian'>('latihan');
  const [engine, setEngine] = useState<'standar' | 'live'>('standar');
  const [phase, setPhase] = useState<'idle' | 'running' | 'paused' | 'result'>('idle');
  const [activeSubsetIds, setActiveSubsetIds] = useState<string[] | null>(null);

  const [transcript, setTranscript] = useState('');
  const [interimText, setInterimText] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [longPauseCount, setLongPauseCount] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    results: LiveChecklistResult[];
    score: number;
    mistakes: number;
    criticalMissed: string[];
  }>({ results: [], score: 0, mistakes: 0, criticalMissed: [] });

  const [aiVerdicts, setAiVerdicts] = useState<
    { id: string; status: string; evidence: string; reason?: string; correction?: string }[]
  >([]);
  const [judgedIds, setJudgedIds] = useState<string[]>([]);
  const [evaluatingSemantic, setEvaluatingSemantic] = useState(false);

  const [feedback, setFeedback] = useState<{
    strengths: string[];
    priorities: string[];
    therapeuticCheck: Record<string, boolean>;
    structureCheck: Record<string, boolean>;
    followUpQuestions: string[];
  } | null>(null);
  const [loadingFeedback, setLoadingFeedback] = useState(false);
  const [examinerStatus, setExaminerStatus] = useState('');

  // Refs for audio/speech/timers
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  const lastSpeechAtRef = useRef<number>(Date.now());
  const pauseFlaggedRef = useRef<boolean>(false);
  const semanticDebounceRef = useRef<number | null>(null);
  const judgedIdsRef = useRef<string[]>([]);
  const lastSemanticTextRef = useRef<string>('');
  const interimTextRef = useRef<string>('');
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  judgedIdsRef.current = judgedIds;
  interimTextRef.current = interimText;

  const selectedStation = useMemo(
    () => stations.find((s) => s.id === selectedStationId) ?? stations[0] ?? null,
    [stations, selectedStationId],
  );

  const activeItems = useMemo(() => {
    if (!activeSubsetIds) return items;
    const set = new Set(activeSubsetIds);
    return items.filter((it) => set.has(it.id));
  }, [items, activeSubsetIds]);

  const matcherItems = useMemo(
    () =>
      enrichOsceItemsWithSpokenSynonyms(
        activeItems.map((it) => ({
          id: it.id,
          label: it.label,
          meaning: it.meaning ?? undefined,
          groups: Array.isArray(it.groups) ? it.groups : [],
          critical: it.critical,
          weight: it.weight,
          mustOrder: it.must_order,
          verify: it.verify,
          reference_text: it.reference_text,
        })),
      ),
    [activeItems],
  );

  useEffect(() => {
    if (!selectedStationId && stations[0]?.id) {
      setSelectedStationId(stations[0].id);
    }
  }, [stations, selectedStationId]);

  useEffect(() => {
    if (!selectedStation?.id) {
      setItems([]);
      return;
    }
    loadStationItems(selectedStation.id);
  }, [selectedStation?.id]);

  const loadStationItems = async (stationId: string) => {
    setLoadingItems(true);
    try {
      const supabase = getSupabaseClient();
      if (!supabase) return;
      const { data, error } = await supabase
        .from('osce_items')
        .select('*')
        .eq('station_id', stationId)
        .order('position');
      if (error) throw error;
      setItems((data as OsceItemRow[]) ?? []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat item checklist.', 'error');
    } finally {
      setLoadingItems(false);
    }
  };

  const liveTranscript = useMemo(
    () => `${transcript} ${interimText}`.trim(),
    [transcript, interimText],
  );

  // Re-evaluate local + merged verdicts when transcript (including interim) or aiVerdicts update in standard mode
  useEffect(() => {
    if (engine === 'live' && phase === 'running') return;
    if (!matcherItems.length) return;
    const activeText = phase === 'running' || phase === 'paused' ? liveTranscript : transcript;
    const local = evaluateTranscript(activeText, matcherItems);
    const merged = mergeVerdicts(activeText, matcherItems, local, aiVerdicts);
    setSnapshot(merged as typeof snapshot);
  }, [liveTranscript, transcript, aiVerdicts, matcherItems, engine, phase]);

  // Debounced Stage 2 semantic evaluation (900ms after speech updates)
  useEffect(() => {
    if (phase !== 'running' || engine !== 'standar' || !liveTranscript || !selectedStation) return;
    if (liveTranscript === lastSemanticTextRef.current) return;
    if (semanticDebounceRef.current) {
      window.clearTimeout(semanticDebounceRef.current);
    }

    semanticDebounceRef.current = window.setTimeout(async () => {
      const currentText = liveTranscript;
      const currentJudged = new Set(judgedIdsRef.current);
      const local = evaluateTranscript(currentText, matcherItems);
      const pending = selectForSemanticReview(matcherItems, local.results, currentJudged);
      if (pending.length === 0) return;

      lastSemanticTextRef.current = currentText;
      setEvaluatingSemantic(true);
      try {
        const res = await apiFetch<{
          verdicts: { id: string; status: string; evidence: string; reason?: string; correction?: string }[];
          reviewedIds: string[];
        }>('/api/osce/evaluate-semantic', session, {
          method: 'POST',
          body: JSON.stringify({
            stationTitle: selectedStation.title,
            transcript: currentText,
            items: matcherItems,
            alreadyJudgedIds: Array.from(currentJudged),
          }),
        });
        if (res.verdicts?.length) {
          setAiVerdicts((prev) => {
            const map = new Map(prev.map((v) => [v.id, v]));
            for (const v of res.verdicts) {
              // Pertahankan putusan 'met' yang sudah valid jika putusan baru masih 'missed'
              const existing = map.get(v.id);
              if (existing?.status === 'met' && v.status === 'missed') continue;
              map.set(v.id, v);
            }
            return Array.from(map.values());
          });
        }
        if (res.reviewedIds?.length) {
          setJudgedIds((prev) => Array.from(new Set([...prev, ...res.reviewedIds])));
        }
      } catch {
        setExaminerStatus('Pencocokan makna lokal aktif (AI sedang sibuk sementara)');
      } finally {
        setEvaluatingSemantic(false);
      }
    }, 900);

    return () => {
      if (semanticDebounceRef.current) window.clearTimeout(semanticDebounceRef.current);
    };
  }, [liveTranscript, phase, engine, matcherItems, selectedStation, session]);

  // Session duration & long pause (>3s) tracker
  useEffect(() => {
    if (phase !== 'running') return;
    const interval = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
      const silentMs = Date.now() - lastSpeechAtRef.current;
      if (silentMs > 3000 && !pauseFlaggedRef.current) {
        pauseFlaggedRef.current = true;
        setLongPauseCount((c) => c + 1);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [phase]);

  const speakIndonesian = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'id-ID';
      u.rate = 0.98;
      window.speechSynthesis.speak(u);
    } catch {
      // abaikan
    }
  };

  const handleExtractStation = async (file?: File) => {
    if (!file && !pasteText.trim() && !sourceModuleId) {
      onNotify('Unggah modul OSCE, pilih modul, atau tempel langkah tindakan.', 'error');
      return;
    }
    setExtracting(true);
    try {
      const fd = new FormData();
      if (file) fd.append('file', file);
      if (pasteText.trim()) fd.append('text', pasteText.trim());
      if (sourceModuleId) fd.append('moduleId', sourceModuleId);
      fd.append('depthMode', depthMode);

      const res = await apiFetch<{ station: OsceStationRow; items: OsceItemRow[] }>(
        '/api/osce/extract-station',
        session,
        { method: 'POST', body: fd },
      );
      await onRefreshOsce();
      setSelectedStationId(res.station.id);
      setItems(res.items);
      setShowCreator(false);
      setPasteText('');
      onNotify(`Stasiun "${res.station.title}" siap dengan ${res.items.length} item checklist.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengekstrak stasiun OSCE.', 'error');
    } finally {
      setExtracting(false);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleExtractStation(file);
  };

  // Checklist Editor helpers
  const updateItemField = async (itemId: string, patch: Partial<OsceItemRow>) => {
    setItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it)));
    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase.from('osce_items').update(patch).eq('id', itemId);
  };

  const moveItem = async (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    const reindexed = copy.map((it, i) => ({ ...it, position: i }));
    setItems(reindexed);
    const supabase = getSupabaseClient();
    if (!supabase) return;
    for (const it of reindexed) {
      await supabase.from('osce_items').update({ position: it.position }).eq('id', it.id);
    }
  };

  const addKeywordToItem = async (item: OsceItemRow) => {
    const kw = (newKeywordByItem[item.id] || '').trim().toLowerCase();
    if (!kw) return;
    const groups = Array.isArray(item.groups) && item.groups.length > 0 ? [...item.groups] : [[]];
    groups[0] = Array.from(new Set([...groups[0], kw]));
    setNewKeywordByItem((p) => ({ ...p, [item.id]: '' }));
    await updateItemField(item.id, { groups });
  };

  const removeKeywordFromItem = async (item: OsceItemRow, groupIdx: number, word: string) => {
    const groups = item.groups.map((g, gi) => (gi === groupIdx ? g.filter((w) => w !== word) : g)).filter((g) => g.length > 0);
    await updateItemField(item.id, { groups: groups.length ? groups : [[item.label.toLowerCase().split(' ')[0]]] });
  };

  // Voice Capture: Standard Mode (Web Speech API + MediaRecorder fallback)
  const startStandardVoice = async () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = 'id-ID';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (ev) => {
          let finalDelta = '';
          let interim = '';
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const res = ev.results[i];
            const txt = res[0]?.transcript || '';
            if (res.isFinal) {
              finalDelta += ` ${txt}`;
            } else {
              interim += ` ${txt}`;
            }
          }
          lastSpeechAtRef.current = Date.now();
          pauseFlaggedRef.current = false;
          if (finalDelta.trim()) {
            setTranscript((prev) => `${prev} ${finalDelta}`.trim());
          }
          setInterimText(interim.trim());
        };
        rec.onerror = async (ev) => {
          if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
            onNotify('Izin mikrofon ditolak. Aktifkan izin mikrofon di browser Anda.', 'error');
            return;
          }
          if ((ev.error === 'network' || ev.error === 'audio-capture') && !mediaRecorderRef.current) {
            try {
              rec.stop();
            } catch {
              // abaikan
            }
            recognitionRef.current = null;
            try {
              const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
              micStreamRef.current = stream;
              const mr = new MediaRecorder(stream);
              audioChunksRef.current = [];
              mr.ondataavailable = (chunkEv) => {
                if (chunkEv.data.size > 0) audioChunksRef.current.push(chunkEv.data);
              };
              mr.start(2500);
              mediaRecorderRef.current = mr;
              setExaminerStatus('Mode rekam cadangan aktif (transkripsi otomatis diproses saat Selesai).');
            } catch {
              onNotify('Pengenalan suara browser terganggu. Anda tetap dapat mengetik simulasi ucapan di bawah.', 'error');
            }
          }
        };
        rec.onend = () => {
          if (phaseRef.current === 'running' && recognitionRef.current === rec) {
            try {
              rec.start();
            } catch {
              // abaikan
            }
          }
        };
        rec.start();
        recognitionRef.current = rec;
        return;
      } catch {
        // lanjut ke MediaRecorder fallback
      }
    }

    // Fallback MediaRecorder -> Gemini transcribe
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micStreamRef.current = stream;
    const mr = new MediaRecorder(stream);
    audioChunksRef.current = [];
    mr.ondataavailable = (ev) => {
      if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
    };
    mr.start(2500);
    mediaRecorderRef.current = mr;
    setExaminerStatus('Mode rekam cadangan aktif (transkripsi diproses saat Selesai).');
  };

  // Voice Capture: Gemini Live API WebSocket Relay
  const startLiveVoice = async () => {
    if (!selectedStation) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micStreamRef.current = stream;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/api/osce/live?token=${encodeURIComponent(session.access_token)}&stationId=${encodeURIComponent(selectedStation.id)}&mode=${mode}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    const playCtx = new AudioContext({ sampleRate: 24000 });
    playbackCtxRef.current = playCtx;
    nextPlayTimeRef.current = playCtx.currentTime;

    ws.onopen = () => {
      setExaminerStatus('Menghubungkan ke penguji suara Gemini Live...');
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data) as {
        type: string;
        transcript?: string;
        snapshot?: typeof snapshot;
        data?: string;
        text?: string;
        message?: string;
      };
      if (msg.type === 'ready') {
        setExaminerStatus('Penguji Live aktif dan mendengarkan.');
        const inputCtx = new AudioContext();
        audioCtxRef.current = inputCtx;
        const src = inputCtx.createMediaStreamSource(stream);
        const proc = inputCtx.createScriptProcessor(4096, 1, 1);
        src.connect(proc);
        proc.connect(inputCtx.destination);
        proc.onaudioprocess = (e) => {
          if (ws.readyState !== 1 || phaseRef.current !== 'running') return;
          const down = downsampleTo16k(e.inputBuffer.getChannelData(0), inputCtx.sampleRate);
          const pcm = floatToPcm16(down);
          ws.send(JSON.stringify({ type: 'audio', data: int16ToBase64(pcm) }));
        };
      } else if (msg.type === 'input_transcript') {
        lastSpeechAtRef.current = Date.now();
        pauseFlaggedRef.current = false;
        if (msg.transcript) setTranscript(msg.transcript);
        if (msg.snapshot) setSnapshot(msg.snapshot);
      } else if (msg.type === 'snapshot' && msg.snapshot) {
        setSnapshot(msg.snapshot);
      } else if (msg.type === 'examiner_text' && msg.text) {
        setExaminerStatus(`Penguji: ${msg.text}`);
      } else if (msg.type === 'audio' && msg.data && playbackCtxRef.current) {
        const floatData = pcm16ToFloat(base64ToInt16(msg.data));
        const buf = playbackCtxRef.current.createBuffer(1, floatData.length, 24000);
        buf.copyToChannel(floatData, 0);
        const node = playbackCtxRef.current.createBufferSource();
        node.buffer = buf;
        node.connect(playbackCtxRef.current.destination);
        const startAt = Math.max(playbackCtxRef.current.currentTime, nextPlayTimeRef.current);
        node.start(startAt);
        nextPlayTimeRef.current = startAt + buf.duration;
      } else if (msg.type === 'interrupted' && playbackCtxRef.current) {
        nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
      } else if (msg.type === 'error') {
        onNotify(msg.message || 'Koneksi Live terganggu. Beralih ke Mode Standar disarankan.', 'error');
      }
    };
  };

  const stopAudioCapture = async (): Promise<string> => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // abaikan
    }
    recognitionRef.current = null;

    if (wsRef.current) {
      if (wsRef.current.readyState === 1) {
        wsRef.current.send(JSON.stringify({ type: 'end', text: 'SELESAI' }));
      }
      wsRef.current.close();
      wsRef.current = null;
    }

    if (audioCtxRef.current) {
      await audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (playbackCtxRef.current) {
      await playbackCtxRef.current.close().catch(() => {});
      playbackCtxRef.current = null;
    }

    let finalTranscript = `${transcript} ${interimTextRef.current}`.trim();
    if (finalTranscript !== transcript) {
      setTranscript(finalTranscript);
      setInterimText('');
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      const mr = mediaRecorderRef.current;
      await new Promise<void>((resolve) => {
        mr.onstop = () => resolve();
        mr.stop();
      });
      mediaRecorderRef.current = null;
      if (audioChunksRef.current.length > 0 && !finalTranscript.trim()) {
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const fd = new FormData();
        fd.append('audio', blob, 'osce.webm');
        try {
          const res = await apiFetch<{ transcript: string }>('/api/osce/transcribe', session, {
            method: 'POST',
            body: fd,
          });
          if (res.transcript) {
            finalTranscript = res.transcript;
            setTranscript(res.transcript);
          }
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Transkripsi audio gagal.', 'error');
        }
      }
    }

    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }

    return finalTranscript;
  };

  const handleStartSession = async (subsetIds: string[] | null = null) => {
    if (!selectedStation || items.length === 0) return;
    setActiveSubsetIds(subsetIds);
    setTranscript('');
    setInterimText('');
    lastSemanticTextRef.current = '';
    setElapsedSeconds(0);
    setLongPauseCount(0);
    setAiVerdicts([]);
    setJudgedIds([]);
    setFeedback(null);
    setExaminerStatus('');
    lastSpeechAtRef.current = Date.now();
    pauseFlaggedRef.current = false;

    try {
      setPhase('running');
      if (engine === 'live') {
        await startLiveVoice();
      } else {
        await startStandardVoice();
        if (mode === 'ujian') {
          speakIndonesian('Silakan mulai.');
          setExaminerStatus('Penguji: "Silakan mulai."');
        }
      }
    } catch (err) {
      setPhase('idle');
      onNotify(
        err instanceof Error
          ? `Tidak dapat mengakses mikrofon: ${err.message}`
          : 'Izin mikrofon diperlukan untuk latihan bicara OSCE.',
        'error',
      );
    }
  };

  const handleFinishSession = async () => {
    setPhase('result');
    const finalTranscript = await stopAudioCapture();

    const local = evaluateTranscript(finalTranscript, matcherItems);
    let finalSnapshot = mergeVerdicts(finalTranscript, matcherItems, local, aiVerdicts);

    if (engine === 'standar' && finalTranscript.trim()) {
      try {
        setEvaluatingSemantic(true);
        const alreadyMetIds = finalSnapshot.results
          .filter((r: LiveChecklistResult) => r.status === 'met')
          .map((r: LiveChecklistResult) => r.id);
        const sem = await apiFetch<{
          merged: typeof finalSnapshot;
          verdicts?: { id: string; status: string; evidence: string; reason?: string; correction?: string }[];
        }>('/api/osce/evaluate-semantic', session, {
          method: 'POST',
          body: JSON.stringify({
            stationTitle: selectedStation?.title,
            transcript: finalTranscript,
            items: matcherItems,
            alreadyJudgedIds: alreadyMetIds,
          }),
        });
        if (sem.verdicts?.length) {
          setAiVerdicts((prev) => {
            const map = new Map(prev.map((v) => [v.id, v]));
            for (const v of sem.verdicts!) map.set(v.id, v);
            return Array.from(map.values());
          });
        }
        if (sem.merged) finalSnapshot = sem.merged;
      } catch {
        // pakai snapshot lokal
      } finally {
        setEvaluatingSemantic(false);
      }
    }

    setSnapshot(finalSnapshot as typeof snapshot);

    const delivery = analyzeDelivery(finalTranscript, Math.max(1, elapsedSeconds));

    setLoadingFeedback(true);
    let fb: typeof feedback = null;
    try {
      const fbRes = await apiFetch<{ feedback: NonNullable<typeof feedback> }>('/api/osce/feedback', session, {
        method: 'POST',
        body: JSON.stringify({
          stationTitle: selectedStation?.title,
          mode,
          transcript: finalTranscript,
          criticalMissed: finalSnapshot.criticalMissed,
          resultsSummary: matcherItems.map((it, idx) => ({
            label: it.label,
            status: finalSnapshot.results[idx]?.status ?? 'missed',
          })),
        }),
      });
      fb = fbRes.feedback;
      setFeedback(fb);
      if (mode === 'ujian' && fb.followUpQuestions?.length) {
        speakIndonesian(fb.followUpQuestions[0]);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat umpan balik AI.', 'error');
    } finally {
      setLoadingFeedback(false);
    }

    // Save attempt to Supabase
    const supabase = getSupabaseClient();
    if (supabase && selectedStation) {
      try {
        const { data: attempt } = await supabase
          .from('osce_attempts')
          .insert({
            station_id: selectedStation.id,
            mode,
            transcript: finalTranscript,
            duration_seconds: elapsedSeconds,
            score: finalSnapshot.score,
            mistakes: finalSnapshot.mistakes,
            analysis: {
              delivery,
              longPauseCount,
              feedback: fb,
            },
          })
          .select('*')
          .single();

        if (attempt) {
          await supabase.from('osce_attempt_items').insert(
            finalSnapshot.results.map((r: LiveChecklistResult) => ({
              attempt_id: attempt.id,
              item_id: r.id,
              status: r.status === 'negated' ? 'missed' : r.status,
              evidence: r.evidence || '',
              reason: r.reason || '',
              correction: r.correction || '',
            })),
          );
          await onRefreshOsce();
        }
      } catch {
        // abaikan jika penyimpanan gagal
      }
    }
  };

  const stationAttempts = useMemo(
    () =>
      attempts
        .filter((a) => a.station_id === selectedStation?.id)
        .slice(0, 10)
        .reverse(),
    [attempts, selectedStation?.id],
  );

  const deliveryStats = useMemo(
    () => analyzeDelivery(transcript, Math.max(1, elapsedSeconds)),
    [transcript, elapsedSeconds],
  );

  const incorrectOrMissedIds = useMemo(
    () =>
      snapshot.results
        .filter((r) => r.status !== 'met')
        .map((r) => r.id),
    [snapshot.results],
  );

  return (
    <div className="space-y-6">
      {/* Station Header & Selector */}
      <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display font-semibold text-lg flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-teal-600" aria-hidden="true" />
              Studio Latihan & Ujian OSCE
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Checklist tercentang otomatis dari ucapan Anda, lengkap dengan deteksi negasi, urutan langkah, dan verifikasi dosis.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {stations.length > 0 && (
              <select
                value={selectedStation?.id ?? ''}
                onChange={(e) => {
                  setSelectedStationId(e.target.value);
                  setPhase('idle');
                }}
                aria-label="Pilih stasiun OSCE"
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs max-w-[240px]"
              >
                {stations.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.title}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setShowCreator((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Buat Stasiun Baru
            </button>
          </div>
        </div>

        {showCreator && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
            <div className="grid md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="block text-xs font-medium">Pilih dari Modul yang Sudah Diunggah</label>
                <select
                  value={sourceModuleId}
                  onChange={(e) => setSourceModuleId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                >
                  <option value="">-- Pilih modul (opsional) --</option>
                  {modules
                    .filter((m) => m.status === 'ready')
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                </select>

                <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold cursor-pointer mt-2">
                  <Upload className="w-4 h-4" />
                  <span>Unggah File Modul OSCE (PDF/DOCX/TXT)</span>
                  <input type="file" accept=".pdf,.docx,.pptx,.txt,.md" onChange={handleFileChange} className="sr-only" />
                </label>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">Atau Tempel Daftar Langkah OSCE</label>
                <textarea
                  rows={4}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="Contoh: 1. Beri salam & perkenalkan diri. 2. Cuci tangan 6 langkah. 3. Ukur tekanan darah pasien..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => handleExtractStation()}
                disabled={extracting}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {extracting && <Loader2 className="w-4 h-4 animate-spin" />}
                {extracting ? 'Mengekstrak Checklist...' : 'Ekstrak Checklist OSCE'}
              </button>
            </div>
          </div>
        )}
      </section>

      {selectedStation && (
        <>
          {/* Practice / Exam Controls */}
          {phase !== 'result' && (
            <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="font-display font-bold text-lg">{selectedStation.title}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {activeItems.length} langkah checklist · Mode {mode === 'latihan' ? 'Latihan (checklist terlihat)' : 'Ujian (checklist tersembunyi)'}
                  </p>
                </div>

                {phase === 'idle' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl">
                      <button
                        type="button"
                        onClick={() => setMode('latihan')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          mode === 'latihan' ? 'bg-white dark:bg-slate-800 shadow-xs' : 'text-slate-500'
                        }`}
                      >
                        Mode Latihan
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('ujian')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          mode === 'ujian' ? 'bg-white dark:bg-slate-800 shadow-xs' : 'text-slate-500'
                        }`}
                      >
                        Mode Ujian
                      </button>
                    </div>

                    <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl">
                      <button
                        type="button"
                        onClick={() => setEngine('standar')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          engine === 'standar' ? 'bg-white dark:bg-slate-800 shadow-xs' : 'text-slate-500'
                        }`}
                      >
                        Standar
                      </button>
                      <button
                        type="button"
                        onClick={() => setEngine('live')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer inline-flex items-center gap-1 ${
                          engine === 'live' ? 'bg-white dark:bg-slate-800 shadow-xs text-teal-700 dark:text-teal-300' : 'text-slate-500'
                        }`}
                      >
                        <Radio className="w-3 h-3" />
                        Live Penguji
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setEditing((v) => !v)}
                      className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
                    >
                      {editing ? 'Selesai Edit' : 'Edit Checklist'}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleStartSession(null)}
                      disabled={items.length === 0}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <Mic className="w-4 h-4" />
                      Mulai Bicara
                    </button>
                  </div>
                )}

                {(phase === 'running' || phase === 'paused') && (
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200 text-xs font-mono">
                      {phase === 'running' ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                      <span className="tabular-nums">
                        {Math.floor(elapsedSeconds / 60)}:{String(elapsedSeconds % 60).padStart(2, '0')}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (phase === 'running') {
                          setPhase('paused');
                          try { recognitionRef.current?.stop(); } catch {}
                        } else {
                          setPhase('running');
                          try { recognitionRef.current?.start(); } catch {}
                        }
                      }}
                      className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {phase === 'running' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      {phase === 'running' ? 'Jeda' : 'Lanjut'}
                    </button>

                    <button
                      type="button"
                      onClick={handleFinishSession}
                      className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Selesai
                    </button>
                  </div>
                )}
              </div>

              {/* Live Transcript Box */}
              {(phase === 'running' || phase === 'paused') && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="font-medium flex items-center gap-1.5">
                      <Volume2 className="w-3.5 h-3.5 text-teal-600" />
                      Transkrip Langsung
                    </span>
                    <span>
                      {evaluatingSemantic ? 'Memverifikasi makna dengan AI...' : examinerStatus || 'Siap mendengarkan'}
                    </span>
                  </div>
                  <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-100 min-h-[48px]">
                    {transcript || 'Mulai ucapkan langkah tindakan Anda dengan jelas...'}
                    {interimText && <span className="text-slate-400"> {interimText}</span>}
                  </p>
                  <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800 flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Atau ketik simulasi ucapan lalu tekan Enter (opsional)..."
                      className="flex-1 px-3 py-1.5 rounded-lg bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-700 text-xs"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                          const txt = e.currentTarget.value.trim();
                          e.currentTarget.value = '';
                          lastSpeechAtRef.current = Date.now();
                          setTranscript((prev) => `${prev} ${txt}`.trim());
                        }
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Checklist View / Editor */}
              {mode === 'ujian' && (phase === 'running' || phase === 'paused') ? (
                <div className="py-12 text-center space-y-2 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-sm font-semibold">Mode Ujian Sedang Berlangsung</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Checklist disembunyikan selama ujian. Penilaian lengkap akan dibuka setelah Anda menekan tombol Selesai.
                  </p>
                </div>
              ) : loadingItems ? (
                <div className="py-8 text-center text-xs text-slate-500">Memuat item checklist...</div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeItems.map((it, idx) => {
                    const res = snapshot.results.find((r) => r.id === it.id);
                    const status = phase === 'idle' ? 'idle' : res?.status ?? 'missed';
                    const isIncorrect = status === 'incorrect';
                    const isNegated = status === 'negated';

                    return (
                      <div
                        key={it.id}
                        className={`py-3.5 space-y-2 ${isIncorrect ? 'animate-gentle-shake bg-rose-50/60 dark:bg-rose-950/20 -mx-3 px-3 rounded-xl' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            <div
                              className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                                status === 'met'
                                  ? 'bg-emerald-600 text-white'
                                  : status === 'partial'
                                    ? 'bg-amber-500 text-white'
                                    : status === 'incorrect' || status === 'negated'
                                      ? 'bg-rose-600 text-white'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                              }`}
                            >
                              {status === 'met' ? (
                                <motion.div initial={{ scale: 0.6 }} animate={{ scale: 1 }}>
                                  <Check className="w-3.5 h-3.5" />
                                </motion.div>
                              ) : status === 'incorrect' || status === 'negated' ? (
                                <AlertTriangle className="w-3.5 h-3.5" />
                              ) : (
                                <span className="font-mono text-[11px]">{idx + 1}</span>
                              )}
                            </div>

                            <div className="min-w-0 space-y-0.5">
                              <p className="text-sm font-medium">{it.label}</p>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                {it.section || 'Langkah'} · Bobot {it.weight}
                                {it.critical ? ' · Wajib Kritis' : ''}
                                {it.must_order ? ' · Wajib Berurutan' : ''}
                                {res?.outOfOrder ? ' · Urutan Terbalik' : ''}
                              </p>
                              {(status === 'met' || status === 'partial') && res?.evidence && (
                                <p className="text-xs text-emerald-700 dark:text-emerald-300">
                                  Terdeteksi ({res.source === 'ai' ? 'Cocok makna AI' : 'Kata kunci'}): &ldquo;{res.evidence}&rdquo;
                                  {res.reason ? ` — ${res.reason}` : ''}
                                </p>
                              )}
                              {isNegated && (
                                <p className="text-xs text-rose-700 dark:text-rose-300 font-medium">
                                  Terdeteksi negasi dalam ucapan — tidak dihitung terpenuhi.
                                </p>
                              )}
                              {isIncorrect && (
                                <p className="text-xs text-rose-700 dark:text-rose-300 font-medium">
                                  Tidak sesuai modul: {res?.reason}. Seharusnya: {res?.correction}
                                </p>
                              )}
                            </div>
                          </div>

                          {editing && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => moveItem(idx, -1)}
                                title="Naikkan"
                                className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveItem(idx, 1)}
                                title="Turunkan"
                                className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const supabase = getSupabaseClient();
                                  await supabase?.from('osce_items').delete().eq('id', it.id);
                                  setItems((prev) => prev.filter((x) => x.id !== it.id));
                                }}
                                title="Hapus item"
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        {editing && (
                          <div className="pl-9 space-y-2 pt-1">
                            <div className="flex flex-wrap items-center gap-3 text-xs">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={it.critical}
                                  onChange={(e) => updateItemField(it.id, { critical: e.target.checked })}
                                />
                                Kritis
                              </label>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={it.must_order}
                                  onChange={(e) => updateItemField(it.id, { must_order: e.target.checked })}
                                />
                                Wajib Berurutan
                              </label>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={it.verify}
                                  onChange={(e) => updateItemField(it.id, { verify: e.target.checked })}
                                />
                                Verifikasi Angka/Dosis
                              </label>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {it.groups.map((grp, gi) =>
                                grp.map((word) => (
                                  <span
                                    key={`${gi}-${word}`}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px]"
                                  >
                                    {word}
                                    <button
                                      type="button"
                                      onClick={() => removeKeywordFromItem(it, gi, word)}
                                      aria-label={`Hapus kata kunci ${word}`}
                                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </span>
                                )),
                              )}
                              <input
                                type="text"
                                value={newKeywordByItem[it.id] || ''}
                                onChange={(e) => setNewKeywordByItem((p) => ({ ...p, [it.id]: e.target.value }))}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    addKeywordToItem(it);
                                  }
                                }}
                                placeholder="+ kata kunci, Enter"
                                className="px-2 py-0.5 rounded-md bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] w-32"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Result & Delivery Analysis */}
          {phase === 'result' && (
            <section className="space-y-6">
              <div className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs text-teal-700 dark:text-teal-300 font-medium">
                      Hasil Penilaian OSCE ({mode === 'ujian' ? 'Mode Ujian' : 'Mode Latihan'})
                    </p>
                    <h3 className="text-3xl font-display font-bold tabular-nums mt-1">
                      Skor {snapshot.score} <span className="text-base font-normal text-slate-500">/ 100</span>
                    </h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {incorrectOrMissedIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleStartSession(incorrectOrMissedIds)}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Ulangi Hanya Langkah yang Salah ({incorrectOrMissedIds.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPhase('idle')}
                      className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold cursor-pointer"
                    >
                      Kembali ke Checklist
                    </button>
                  </div>
                </div>

                {/* KPI Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900">
                    <p className="text-xs text-slate-500">Sesuai</p>
                    <p className="text-xl font-bold font-mono tabular-nums text-emerald-600">
                      {snapshot.results.filter((r) => r.status === 'met').length}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900">
                    <p className="text-xs text-slate-500">Sebagian</p>
                    <p className="text-xl font-bold font-mono tabular-nums text-amber-600">
                      {snapshot.results.filter((r) => r.status === 'partial').length}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900">
                    <p className="text-xs text-slate-500">Total Ketidaksesuaian</p>
                    <p className="text-xl font-bold font-mono tabular-nums text-rose-600">
                      {snapshot.mistakes}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900">
                    <p className="text-xs text-slate-500">Kritis Terlewat</p>
                    <p className="text-xl font-bold font-mono tabular-nums text-rose-600">
                      {snapshot.criticalMissed.length}
                    </p>
                  </div>
                </div>

                {/* Delivery Analysis */}
                <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <h4 className="font-display font-semibold text-sm">Analisis Penyampaian</h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                    Kecepatan: {deliveryStats.wpm} kata/menit ({deliveryStats.pace}) · Kata pengisi: {deliveryStats.fillers} · Jeda panjang &gt;3 dtk: {longPauseCount}x · Durasi: {elapsedSeconds} dtk
                  </p>
                </div>

                {/* AI Feedback */}
                {loadingFeedback ? (
                  <div className="py-6 flex items-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
                    Menyusun umpan balik dosen penguji...
                  </div>
                ) : (
                  feedback && (
                    <div className="grid md:grid-cols-2 gap-6 pt-4 border-t border-slate-100 dark:border-slate-800">
                      <div className="space-y-2">
                        <h4 className="font-display font-semibold text-sm text-emerald-700 dark:text-emerald-300">
                          3 Hal yang Sudah Bagus
                        </h4>
                        <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                          {feedback.strengths.map((s, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                              <span>{s}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="space-y-2">
                        <h4 className="font-display font-semibold text-sm text-rose-700 dark:text-rose-300">
                          3 Prioritas Perbaikan
                        </h4>
                        <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                          {feedback.priorities.map((p, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                              <span>{p}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="md:col-span-2 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                        <p>
                          <strong>Komunikasi Terapeutik:</strong>{' '}
                          {Object.entries(feedback.therapeuticCheck)
                            .map(([k, v]) => `${k}: ${v ? 'Ya' : 'Belum'}`)
                            .join(' · ')}
                        </p>
                        <p>
                          <strong>Struktur:</strong>{' '}
                          {Object.entries(feedback.structureCheck)
                            .map(([k, v]) => `${k}: ${v ? 'Ya' : 'Belum'}`)
                            .join(' · ')}
                        </p>
                        {feedback.followUpQuestions?.length > 0 && (
                          <div className="pt-2">
                            <p className="font-semibold">Pertanyaan Lanjutan Penguji:</p>
                            <ul className="list-disc pl-5 mt-1 space-y-1">
                              {feedback.followUpQuestions.map((q, qi) => (
                                <li key={qi}>{q}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                )}
              </div>
            </section>
          )}

          {/* Progress History Chart */}
          {stationAttempts.length > 0 && (
            <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
              <h3 className="font-display font-semibold text-sm">Riwayat & Grafik Progres Stasiun Ini</h3>
              <div className="flex items-end gap-3 h-28 pt-2">
                {stationAttempts.map((att, i) => {
                  const sc = Math.max(4, Number(att.score ?? 0));
                  return (
                    <div key={att.id} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                      <span className="text-[10px] font-mono tabular-nums">{att.score ?? 0}</span>
                      <div
                        className="w-full max-w-[36px] rounded-t-lg bg-teal-600/85"
                        style={{ height: `${sc}%` }}
                        title={`Percobaan ${i + 1}: ${att.score}/100`}
                      />
                      <span className="text-[10px] text-slate-500 font-mono">#{i + 1}</span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
