import { useEffect, useState, useCallback } from 'react';

interface UseOnlineStatusOptions {
  /** How often to verify reachability in ms (default: 8000ms). */
  pollIntervalMs?: number;
  /** Lightweight endpoint served by the deployed frontend. */
  probeUrl?: string;
  /** Verify Supabase independently from frontend hosting. */
  checkSupabase?: boolean;
}

export function useOnlineStatus({
  pollIntervalMs = 8000,
  probeUrl = '/sk-logo.png',
  checkSupabase = true,
}: UseOnlineStatusOptions = {}) {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSupabaseReachable, setIsSupabaseReachable] = useState<boolean>(true);
  const [checking, setChecking] = useState(false);

  const checkConnectivity = useCallback(async (): Promise<boolean> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOnline(false);
      if (checkSupabase) setIsSupabaseReachable(false);
      return false;
    }

    setChecking(true);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 4000);
    const cacheBust = `_${Date.now()}`;

    try {
      const appSeparator = probeUrl.includes('?') ? '&' : '?';
      const appRequest = fetch(`${probeUrl}${appSeparator}health_check=${cacheBust}`, {
        method: 'HEAD',
        cache: 'no-store',
        signal: controller.signal,
      });

      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
      const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
      const supabaseRequest = checkSupabase && supabaseUrl && supabaseKey
        ? fetch(`${supabaseUrl}/rest/v1/`, {
            method: 'HEAD',
            headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` },
            cache: 'no-store',
            signal: controller.signal,
          })
        : Promise.resolve(null);

      const [appResponse, supabaseResponse] = await Promise.all([appRequest, supabaseRequest]);
      const appReachable = appResponse.ok;
      // A 401/403/404 still proves the Supabase gateway is reachable; 5xx/network failures do not.
      const supabaseReachable = !checkSupabase || (supabaseResponse !== null && supabaseResponse.status < 500);
      setIsOnline(appReachable);
      setIsSupabaseReachable(supabaseReachable);
      return appReachable && supabaseReachable;
    } catch {
      setIsOnline(false);
      if (checkSupabase) setIsSupabaseReachable(false);
      return false;
    } finally {
      window.clearTimeout(timeoutId);
      setChecking(false);
    }
  }, [probeUrl, checkSupabase]);

  useEffect(() => {
    const handleOffline = () => {
      setIsOnline(false);
      if (checkSupabase) setIsSupabaseReachable(false);
    };
    const handleOnline = () => { void checkConnectivity(); };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    void checkConnectivity();
    const intervalId = window.setInterval(() => { void checkConnectivity(); }, pollIntervalMs);

    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      window.clearInterval(intervalId);
    };
  }, [checkConnectivity, pollIntervalMs, checkSupabase]);

  return {
    isOnline,
    isSupabaseReachable,
    checking,
    checkConnectivity,
    status: !isOnline ? 'app_unreachable' as const
      : !isSupabaseReachable ? 'supabase_unreachable' as const
      : 'online' as const,
  };
}
