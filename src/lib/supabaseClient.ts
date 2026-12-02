import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null = null;
let clientConfigKey: string | null = null;
let cachedConfig: { configured: boolean; supabaseUrl: string | null; supabaseAnonKey: string | null } | null = null;
let pendingConfigPromise: Promise<{
  configured: boolean;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
}> | null = null;

export async function loadPublicConfig(forceRefresh = false) {
  if (cachedConfig && !forceRefresh) return cachedConfig;
  if (pendingConfigPromise && !forceRefresh) return pendingConfigPromise;

  const loader = (async () => {
    const res = await fetch('/api/public-config');
    if (!res.ok) {
      throw new Error('Gagal memuat konfigurasi aplikasi dari server.');
    }
    const data = (await res.json()) as {
      configured: boolean;
      supabaseUrl: string | null;
      supabaseAnonKey: string | null;
    };
    cachedConfig = data;
    if (data.configured && data.supabaseUrl && data.supabaseAnonKey) {
      const nextKey = `${data.supabaseUrl}::${data.supabaseAnonKey}`;
      if (!client || clientConfigKey !== nextKey) {
        client = createClient(data.supabaseUrl, data.supabaseAnonKey, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
          },
        });
        clientConfigKey = nextKey;
      }
    }
    return data;
  })();

  pendingConfigPromise = loader;
  try {
    return await loader;
  } finally {
    if (pendingConfigPromise === loader) {
      pendingConfigPromise = null;
    }
  }
}

export function getSupabaseClient(): SupabaseClient | null {
  return client;
}

export async function apiFetch<T = unknown>(
  url: string,
  session: Session | null,
  options: RequestInit = {},
): Promise<T> {
  if (!session?.access_token) {
    throw new Error('Sesi login tidak aktif. Silakan masuk terlebih dahulu.');
  }
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${session.access_token}`);
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { error: text || 'Respons server tidak valid.' };
  }

  if (!res.ok) {
    throw new Error(String(json.error || `Permintaan gagal (kode ${res.status}).`));
  }
  return json as T;
}
