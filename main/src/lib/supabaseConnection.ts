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

  if (!supabaseUrl || !supabaseAnonKey) return false;

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 6000);
  try {
    // Use GET instead of HEAD: some gateways/CDN configurations reject HEAD
    // even while the Supabase REST service is healthy. A 4xx response still
    // confirms that the gateway answered; only network errors and 5xx mean
    // the service is unreachable.
    const response = await fetch(`${supabaseUrl.replace(/\/$/, '')}/rest/v1/`, {
      method: 'GET',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
        Accept: 'application/openapi+json, application/json',
      },
      cache: 'no-store',
      signal: controller.signal,
    });
    return response.status < 500;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timeoutId);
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