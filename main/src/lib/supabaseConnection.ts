import { supabase } from './supabase';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

/**
 * Verifies that Supabase is reachable right now.
 * Never throws an "offline" message; returns false if not yet connected.
 */
export async function checkSupabaseConnected(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }

  try {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 3500);

    const response = await fetch(`${supabaseUrl}/rest/v1/`, {
      method: 'HEAD',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      cache: 'no-store',
      signal: controller.signal,
    });

    window.clearTimeout(timeoutId);
    return response.status >= 200 && response.status < 500;
  } catch {
    return false;
  }
}

/**
 * Ensures Supabase is connected before running a database action.
 * If not connected, calls onConnecting(true) and polls until connected.
 */
export async function ensureSupabaseConnected(
  onConnecting?: (connecting: boolean) => void
): Promise<void> {
  let connected = await checkSupabaseConnected();
  if (connected) {
    onConnecting?.(false);
    return;
  }

  onConnecting?.(true);
  while (!connected) {
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
    connected = await checkSupabaseConnected();
  }
  onConnecting?.(false);
}

export { supabase };