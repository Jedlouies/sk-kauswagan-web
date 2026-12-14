import { useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { getSuperAdminProfileId } from '../lib/superAdminIdentity';
import { getDeviceInfo } from '../lib/deviceInfo';

export interface SidebarUser {
  id: string;
  full_name: string;
  position: string;
  committee: string;
  avatar_url: string | null;
  online: boolean;
  online_since: string | null;
  last_online_at: string | null;
}

type SidebarProfile = Omit<SidebarUser, 'online' | 'online_since'>;

interface PresencePayload {
  user_id: string;
  full_name: string;
  position: string;
  committee: string;
  avatar_url: string | null;
  online_since: string;
  device_id?: string;
  device_label?: string;
  device_type?: string;
}

export function useSidebarPresence(
  user: User | null,
  profile: {
    full_name?: string | null;
    position?: string | null;
    committee?: string | null;
    avatar_url?: string | null;
    last_seen_at?: string | null;
  } | null
) {
  const [profiles, setProfiles] = useState<SidebarProfile[]>([]);
  const [onlineUsers, setOnlineUsers] = useState<PresencePayload[]>([]);
  const [lastSeenById, setLastSeenById] = useState<Record<string, string>>({});
  const previousOnlineRef = useRef<PresencePayload[]>([]);

  useEffect(() => {
    let cancelled = false;
    let excludedSuperAdminId: string | null = null;
    if (!user?.id) {
      setProfiles([]);
      setOnlineUsers([]);
      return;
    }

    const fallbackName = String(
      user.user_metadata?.full_name ?? user.user_metadata?.name ?? user.email ?? 'Signed in user'
    );
    const self: PresencePayload = {
      user_id: user.id,
      full_name: profile?.full_name?.trim() || fallbackName,
      position: profile?.position?.trim() || String(user.user_metadata?.position ?? ''),
      committee: profile?.committee?.trim() || String(user.user_metadata?.committee ?? ''),
      avatar_url:
        profile?.avatar_url ??
        (typeof user.user_metadata?.avatar_url === 'string' ? user.user_metadata.avatar_url : null),
      // Fallback only. The authoritative session start is stored in Supabase
      // (profiles.online_session_started_at) and replaces this value before the
      // presence payload is tracked, so refreshing never restarts the duration.
      online_since: new Date().toISOString(),
      ...getDeviceInfo(),
    };

    setProfiles([{
      id: self.user_id,
      full_name: self.full_name,
      position: self.position,
      committee: self.committee,
      avatar_url: self.avatar_url,
      last_online_at: profile?.last_seen_at ?? null,
    }]);

    void (async () => {
      const { data, error } = await (supabase as any)
        .from('profiles')
        .select('id, full_name, position, committee, avatar_url, last_seen_at')
        .eq('is_active', true);

      let rosterRows: SidebarProfile[] = (data ?? []).map((entry: Record<string, unknown>) => ({
        id: String(entry.id ?? ''),
        full_name: String(entry.full_name ?? ''),
        position: String(entry.position ?? ''),
        committee: String(entry.committee ?? ''),
        avatar_url: typeof entry.avatar_url === 'string' ? entry.avatar_url : null,
        last_online_at: typeof entry.last_seen_at === 'string' ? entry.last_seen_at : null,
      }));

      // Fallback for deployments where direct profile reads are restricted by RLS.
      if (error || rosterRows.length <= 1) {
        const { data: publicProfiles } = await (supabase as any).rpc('skdesk_list_last_seen_profiles');
        if (Array.isArray(publicProfiles)) {
          rosterRows = publicProfiles
            .filter((entry: any) => typeof entry?.full_name === 'string' && entry.full_name.trim())
            .map((entry: any) => ({
              id: typeof entry.id === 'string' ? entry.id : `name:${entry.full_name.trim().toLowerCase()}`,
              full_name: entry.full_name.trim(),
              position: typeof entry.position === 'string' ? entry.position : '',
              committee: typeof entry.committee === 'string' ? entry.committee : '',
              avatar_url: typeof entry.avatar_url === 'string' ? entry.avatar_url : null,
              last_online_at: typeof entry.last_seen_at === 'string' ? entry.last_seen_at : null,
            }));
        }
      }

      if (!cancelled) {
        const roster = new Map(rosterRows.map((entry) => [entry.id, entry]));
        roster.set(self.user_id, {
          id: self.user_id,
          full_name: self.full_name,
          position: self.position,
          committee: self.committee,
          avatar_url: self.avatar_url,
          last_online_at: profile?.last_seen_at ?? null,
        });
        setProfiles(Array.from(roster.values()).filter((entry) => entry.id !== excludedSuperAdminId));
      }
    })();

    const channel = supabase.channel('skdesk-sidebar-presence', {
      config: { presence: { key: user.id } },
    });

    const syncOnlineUsers = () => {
      const byUser = new Map<string, PresencePayload>();
      Object.values(channel.presenceState()).flat().forEach((entry: any) => {
        const item = entry as PresencePayload;
        if (item?.user_id) byUser.set(item.user_id, item);
      });
      const nextOnline = Array.from(byUser.values()).filter((entry) => entry.user_id !== excludedSuperAdminId && !(user.email?.toLowerCase() === 'camara.jedlouies15@gmail.com' && entry.user_id === user.id));
      const nextIds = new Set(nextOnline.map((entry) => entry.user_id));
      const leftAt = new Date().toISOString();
      setLastSeenById((current) => {
        const next = { ...current };
        previousOnlineRef.current.forEach((entry) => {
          if (!nextIds.has(entry.user_id)) next[entry.user_id] = leftAt;
        });
        return next;
      });
      previousOnlineRef.current = nextOnline;
      setOnlineUsers(nextOnline);
    };

    void getSuperAdminProfileId().then((id) => {
      excludedSuperAdminId = id;
      if (!cancelled) syncOnlineUsers();
    });

    const markOwnLastSeen = () => {
      const timestamp = new Date().toISOString();
      // Update the local roster immediately; the RPC persists the timestamp so
      // every other signed-in browser can show "Xm ago" after this user leaves.
      setLastSeenById((current) => ({ ...current, [user.id]: timestamp }));
      void (supabase as any).rpc('skdesk_mark_last_seen').then(({ error }: { error?: unknown }) => {
        if (error) console.warn('Could not persist the last-online timestamp.', error);
      });
    };

    const trackedRef = { current: false };

    // Keeps last_seen_at fresh and returns the persisted session start. The
    // database only creates a new start when the previous session has ended.
    const syncOnlineSession = async () => {
      try {
        const { data, error } = await (supabase as any).rpc('skdesk_touch_online_session');
        if (error) {
          console.warn('Could not persist the online session.', error);
          // Keep the existing last-seen behaviour working if the migration has not been applied yet.
          markOwnLastSeen();
          return;
        }
        if (cancelled) return;
        setLastSeenById((current) => ({ ...current, [user.id]: new Date().toISOString() }));
        if (typeof data === 'string' && data && data !== self.online_since) {
          self.online_since = data;
          if (trackedRef.current) void channel.track(self);
        }
      } catch (rpcError) {
        console.warn('Could not persist the online session.', rpcError);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') markOwnLastSeen();
    };

    window.addEventListener('pagehide', markOwnLastSeen);
    window.addEventListener('beforeunload', markOwnLastSeen);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Keep a durable last-seen heartbeat while online. If the browser closes
    // without completing pagehide, the stored time is still recent and will
    // become "Xm ago" once Realtime presence disappears.
    const lastSeenHeartbeat = window.setInterval(() => {
      void syncOnlineSession();
    }, 30_000);

    const refreshLastSeen = async () => {
      const { data, error } = await (supabase as any)
        .from('profiles')
        .select('id, last_seen_at')
        .eq('is_active', true);

      let latestRows: Array<{ id?: string; last_seen_at?: string | null }> =
        !error && Array.isArray(data) ? data : [];

      // Use the same permission-safe profile lookup as the initial roster.
      // Direct profile SELECT can be restricted by RLS, which previously meant
      // the periodic last-online refresh stopped updating after the first load.
      if (error || latestRows.length <= 1) {
        const { data: publicProfiles, error: rpcError } = await (supabase as any)
          .rpc('skdesk_list_last_seen_profiles');
        if (!rpcError && Array.isArray(publicProfiles)) latestRows = publicProfiles;
      }

      if (!latestRows.length) return;
      const latestById = new Map(
        latestRows
          .filter((row) => typeof row?.id === 'string')
          .map((row) => [row.id as string, row.last_seen_at ?? null])
      );
      setProfiles((current) => current.map((entry) => {
        const latest = latestById.get(entry.id);
        return latest ? { ...entry, last_online_at: latest } : entry;
      }));
    };
    const lastSeenRefresh = window.setInterval(() => {
      void refreshLastSeen();
    }, 30_000);

    channel
      .on('presence', { event: 'sync' }, syncOnlineUsers)
      .on('presence', { event: 'join' }, syncOnlineUsers)
      .on('presence', { event: 'leave' }, syncOnlineUsers)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void (async () => {
            // Resolve the stored session start first so the presence payload
            // never advertises a browser-generated "online since".
            await syncOnlineSession();
            if (cancelled) return;
            trackedRef.current = true;
            void channel.track(self);
          })();
        }
        if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') markOwnLastSeen();
      });

    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', markOwnLastSeen);
      window.removeEventListener('beforeunload', markOwnLastSeen);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.clearInterval(lastSeenHeartbeat);
      window.clearInterval(lastSeenRefresh);
      markOwnLastSeen();
      void supabase.removeChannel(channel);
    };
  }, [user?.id, profile?.full_name, profile?.position, profile?.committee, profile?.avatar_url, profile?.last_seen_at]);

  const onlineById = new Map(onlineUsers.map((entry) => [entry.user_id, entry]));
  const onlineByName = new Map(onlineUsers.map((entry) => [entry.full_name.trim().toLowerCase(), entry]));
  const roster = new Map<string, SidebarUser>();

  profiles.filter((entry) => entry.id !== (user?.email?.toLowerCase() === 'camara.jedlouies15@gmail.com' ? user.id : null)).forEach((entry) => {
    const live = onlineById.get(entry.id) ?? onlineByName.get(entry.full_name.trim().toLowerCase());
    const id = live?.user_id ?? entry.id;
    roster.set(id, {
      ...entry,
      id,
      ...(live ?? {}),
      online: Boolean(live),
      online_since: live?.online_since ?? null,
      last_online_at: live ? null : (() => {
        const localSeen = lastSeenById[id] ?? null;
        const serverSeen = entry.last_online_at ?? null;
        if (!localSeen) return serverSeen;
        if (!serverSeen) return localSeen;
        return new Date(localSeen).getTime() >= new Date(serverSeen).getTime() ? localSeen : serverSeen;
      })(),
    });
  });

  onlineUsers.filter((entry) => entry.user_id !== (user?.email?.toLowerCase() === 'camara.jedlouies15@gmail.com' ? user.id : null)).forEach((entry) => {
    if (!roster.has(entry.user_id)) {
      roster.set(entry.user_id, {
        id: entry.user_id,
        full_name: entry.full_name,
        position: entry.position,
        committee: entry.committee,
        avatar_url: entry.avatar_url,
        online: true,
        online_since: entry.online_since,
        last_online_at: null,
      });
    }
  });

  // Chronological order: people who are online right now come first, with the
  // most recent sign-in on top; everyone else follows by most recent last-online.
  const time = (value: string | null) => {
    const parsed = value ? new Date(value).getTime() : NaN;
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return Array.from(roster.values()).sort((a, b) => {
    if (a.online !== b.online) return Number(b.online) - Number(a.online);
    if (a.online && b.online) {
      return time(b.online_since) - time(a.online_since) || a.full_name.localeCompare(b.full_name);
    }
    return time(b.last_online_at) - time(a.last_online_at) || a.full_name.localeCompare(b.full_name);
  });
}
