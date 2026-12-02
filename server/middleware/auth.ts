import type { NextFunction, Request, Response } from 'express';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

export interface AuthenticatedRequest extends Request {
  user?: User;
  supabase?: SupabaseClient;
  accessToken?: string;
}

export function normalizeSupabaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withProto).origin;
  } catch {
    return trimmed.replace(/\/+(rest|auth|storage)\/v1.*$/i, '').replace(/\/+$/, '');
  }
}

export function getSupabaseEnv(): { url: string; anonKey: string; configured: boolean } {
  const rawUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const url = normalizeSupabaseUrl(rawUrl);
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  return {
    url,
    anonKey,
    configured: Boolean(url && anonKey),
  };
}

export function createUserSupabaseClient(accessToken: string): SupabaseClient | null {
  const { url, anonKey, configured } = getSupabaseEnv();
  if (!configured) return null;
  return createClient(url, anonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export async function verifySupabaseToken(accessToken: string): Promise<{ user: User; supabase: SupabaseClient } | null> {
  const supabase = createUserSupabaseClient(accessToken);
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getUser(accessToken);
  if (error || !data?.user) return null;
  return { user: data.user, supabase };
}

export async function requireSupabaseUser(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { configured } = getSupabaseEnv();
    if (!configured) {
      res.status(503).json({
        error: 'Supabase belum dikonfigurasi. Isi SUPABASE_URL dan SUPABASE_ANON_KEY di Secrets.',
      });
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Sesi login tidak ditemukan. Silakan masuk terlebih dahulu.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Token autentikasi kosong.' });
      return;
    }

    const verified = await verifySupabaseToken(token);
    if (!verified) {
      res.status(401).json({ error: 'Sesi Anda telah berakhir atau tidak valid. Silakan masuk ulang.' });
      return;
    }

    req.user = verified.user;
    req.supabase = verified.supabase;
    req.accessToken = token;
    next();
  } catch {
    res.status(401).json({ error: 'Gagal memverifikasi sesi pengguna.' });
  }
}

export const aiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: AuthenticatedRequest) => {
    if (req.user?.id) return `user:${req.user.id}`;
    return ipKeyGenerator(req.ip ?? '127.0.0.1');
  },
  message: {
    error: 'Terlalu banyak permintaan AI dalam 15 menit terakhir. Tunggu sebentar lalu coba lagi.',
  },
});
