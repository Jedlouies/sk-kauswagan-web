import { createClient } from '@supabase/supabase-js';
import type { Database } from '../types/database.types';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in .env.local');
}

// Record request metadata only (method, endpoint, status and duration). Never log
// request bodies, query-string values, access tokens, or passwords.
const monitoredFetch: typeof fetch = async (input, init) => {
  const startedAt = Date.now();
  const request = input instanceof Request ? input : null;
  const requestUrl = typeof input === 'string' ? input : request?.url ?? String(input);
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  let response: Response;
  try {
    response = await fetch(input, init);
  } catch (error) {
    void writeRequestMetric(requestUrl, method, 0, Date.now() - startedAt, init?.headers ?? request?.headers);
    throw error;
  }
  void writeRequestMetric(requestUrl, method, response.status, Date.now() - startedAt, init?.headers ?? request?.headers);
  return response;
};

async function writeRequestMetric(url: string, method: string, status: number, durationMs: number, headers?: HeadersInit) {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== new URL(supabaseUrl).origin || parsed.pathname.includes('/skdesk_request_logs')) return;
    const headerBag = new Headers(headers);
    const authorization = headerBag.get('Authorization') ?? headerBag.get('authorization') ?? `Bearer ${supabaseAnonKey}`;
    let userId: string | null = null;
    const token = authorization.replace(/^Bearer\s+/i, '');
    try {
      const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      userId = typeof payload.sub === 'string' ? payload.sub : null;
    } catch { /* anonymous or opaque token */ }
    // Use native fetch so writing telemetry does not recursively log itself.
    await fetch(`${supabaseUrl}/rest/v1/skdesk_request_logs`, {
      method: 'POST',
      headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ user_id: userId, method, path: parsed.pathname, status_code: status, duration_ms: Math.max(0, Math.round(durationMs)) }),
      keepalive: true,
    });
  } catch { /* Monitoring must never break the actual application request. */ }
}

export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  global: { fetch: monitoredFetch },
});

export async function isInternetAvailable(): Promise<boolean> {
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
      },
      cache: 'no-store',
      signal: controller.signal,
    });

    window.clearTimeout(timeoutId);
    // Any HTTP response from the Supabase endpoint (even 401/404) proves reachability
    return response.status > 0;
  } catch {
    return false;
  }
}

export async function assertOnline(): Promise<void> {
  const online = await isInternetAvailable();
  if (!online) {
    window.dispatchEvent(new CustomEvent('sk:no-internet'));
    throw new Error('No Internet');
  }
}