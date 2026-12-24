import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const rawAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

const missingVars: string[] = [];
if (!rawUrl) missingVars.push('VITE_SUPABASE_URL');
if (!rawAnonKey) missingVars.push('VITE_SUPABASE_ANON_KEY');

export const missingSupabaseEnvVars: readonly string[] = missingVars;
export const isSupabaseConfigured = missingVars.length === 0;

export const supabaseConfigError = isSupabaseConfigured
  ? null
  : `Thiếu biến môi trường Supabase: ${missingVars.join(', ')}. Vui lòng tạo file .env dựa trên .env.example.`;

if (supabaseConfigError) {
  console.error(`[Supabase] ${supabaseConfigError}`);
}

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(rawUrl, rawAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export function getSupabaseClient(): SupabaseClient {
  if (!supabase) {
    throw new Error(supabaseConfigError ?? 'Supabase chưa được cấu hình.');
  }
  return supabase;
}
