import { useCallback, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase, supabaseConfigError } from '../lib/supabase';
import { translateSupabaseError } from '../lib/errorMessages';
import type { Profile } from '../types/schedule';

interface AuthActionResult {
  ok: boolean;
  error?: string;
  needsEmailConfirmation?: boolean;
}

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [profileLoading, setProfileLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(supabaseConfigError);

  const fetchProfile = useCallback(async (userId: string) => {
    if (!supabase) return null;
    setProfileLoading(true);
    try {
      const { data, error: fetchError } = await supabase
        .from('profiles')
        .select('id, display_name, avatar_url, color_hex, timezone, created_at')
        .eq('id', userId)
        .maybeSingle();

      if (fetchError) {
        console.warn('[useAuth] Không thể tải profile:', fetchError.message);
        return null;
      }

      const nextProfile: Profile | null = data ?? null;
      setProfile(nextProfile);
      return nextProfile;
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let active = true;

    supabase.auth
      .getSession()
      .then(({ data, error: sessionError }) => {
        if (!active) return;
        if (sessionError) {
          setError(translateSupabaseError(sessionError));
        }
        const initialSession = data.session ?? null;
        setSession(initialSession);
        setLoading(false);
        if (initialSession?.user) {
          void fetchProfile(initialSession.user.id);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(translateSupabaseError(err));
        setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      setLoading(false);
      if (nextSession?.user) {
        void fetchProfile(nextSession.user.id);
      } else {
        setProfile(null);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [fetchProfile]);

  const signIn = useCallback(async (email: string, password: string): Promise<AuthActionResult> => {
    if (!supabase) {
      return { ok: false, error: supabaseConfigError ?? 'Supabase chưa được cấu hình.' };
    }
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (signInError) {
      const msg = translateSupabaseError(signInError, 'Đăng nhập thất bại.');
      setError(msg);
      return { ok: false, error: msg };
    }
    return { ok: true };
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, fullName: string): Promise<AuthActionResult> => {
      if (!supabase) {
        return { ok: false, error: supabaseConfigError ?? 'Supabase chưa được cấu hình.' };
      }
      setError(null);
      const trimmedName = fullName.trim();
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            display_name: trimmedName,
          },
        },
      });
      if (signUpError) {
        const msg = translateSupabaseError(signUpError, 'Đăng ký thất bại.');
        setError(msg);
        return { ok: false, error: msg };
      }

      if (data.session?.user && trimmedName) {
        // Cập nhật tên hiển thị nếu trigger Step 1 chưa tự copy metadata
        await supabase
          .from('profiles')
          .upsert(
            { id: data.session.user.id, display_name: trimmedName },
            { onConflict: 'id' }
          );
        await fetchProfile(data.session.user.id);
      }

      return {
        ok: true,
        needsEmailConfirmation: !data.session,
      };
    },
    [fetchProfile]
  );

  const signOut = useCallback(async (): Promise<AuthActionResult> => {
    if (!supabase) {
      return { ok: false, error: supabaseConfigError ?? 'Supabase chưa được cấu hình.' };
    }
    setError(null);
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      const msg = translateSupabaseError(signOutError, 'Đăng xuất thất bại.');
      setError(msg);
      return { ok: false, error: msg };
    }
    setProfile(null);
    return { ok: true };
  }, []);

  const refreshProfile = useCallback(async () => {
    const userId = session?.user?.id;
    if (!userId) return null;
    return fetchProfile(userId);
  }, [fetchProfile, session?.user?.id]);

  const user: User | null = session?.user ?? null;

  return {
    isConfigured: isSupabaseConfigured,
    session,
    user,
    profile,
    loading,
    profileLoading,
    error,
    clearError: () => setError(null),
    signIn,
    signUp,
    signOut,
    refreshProfile,
  };
}
