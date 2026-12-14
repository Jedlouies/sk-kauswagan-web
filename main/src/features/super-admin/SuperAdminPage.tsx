import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Database, RefreshCw, LogOut, Wrench, CheckCircle2, XCircle, Users, ShieldAlert, Clock3, Server, FileText, Radio, Power, Download, Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { checkSupabaseConnected } from '../../lib/supabaseConnection';
import { getSuperAdminProfileId } from '../../lib/superAdminIdentity';

const MONITORED_TABLES = [
  'profiles', 'audit_log', 'minutes_of_meeting', 'resolutions', 'request_letters',
  'program_design', 'budget_registries', 'budget_summaries', 'purchase_request',
  'request_for_quotation', 'abstract_of_quotation', 'purchase_order',
  'inspection_and_acceptance', 'disbursement_voucher', 'certification',
  'liquidation_reports', 'reimbursement_expense_receipts', 'cash_registers',
  'check_logbook_entries', 'bank_reconciliation_statements', 'stock_cards',
  'property_equipment_cards', 'inventory_supplies_reports', 'inventory_ppe_reports',
  'skdesk_notifications',
];
const SETUP_MIGRATION = 'supabase/migrations/20261214000000_super_admin_monitoring.sql';
const ONLINE_WINDOW_MS = 90_000;
const isMissingObject = (message: string) => /does not exist|could not find|schema cache|relation .* not|permission denied|row-level security/i.test(message);
const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;

type TableStatus = { name: string; count: number | null; error?: string };
type AnyRow = Record<string, any>;
const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString() : '—';
const duration = (start?: string | null, end?: string | null) => {
  if (!start) return '—';
  const seconds = Math.max(0, Math.floor(((end ? new Date(end).getTime() : Date.now()) - new Date(start).getTime()) / 1000));
  const hours = Math.floor(seconds / 3600); const minutes = Math.floor((seconds % 3600) / 60); const secs = seconds % 60;
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${secs}s` : `${secs}s`;
};

export function SuperAdminPage({ onSignOut }: { onSignOut: () => Promise<void> }) {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [tables, setTables] = useState<TableStatus[]>([]);
  const [checking, setChecking] = useState(false);
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<AnyRow[]>([]);
  const [audit, setAudit] = useState<AnyRow[]>([]);
  const [logins, setLogins] = useState<AnyRow[]>([]);
  const [requests, setRequests] = useState<AnyRow[]>([]);
  const [maintenance, setMaintenance] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState('SK Desk is temporarily under maintenance. Please try again later.');
  const [maintenanceSaving, setMaintenanceSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [userQuery, setUserQuery] = useState('');
  const [logQuery, setLogQuery] = useState('');
  const [highlightedRows, setHighlightedRows] = useState<Set<string>>(new Set());
  const previousMonitoringIds = useRef<{ audit: Set<string>; logins: Set<string>; requests: Set<string> } | null>(null);
  const highlightTimer = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    setChecking(true); setErrors([]);
    const isConnected = await checkSupabaseConnected(); setConnected(isConnected);
    if (!isConnected) { setTables([]); setErrors(['Supabase is not reachable.']); setLastChecked(new Date().toISOString()); setChecking(false); return; }
    const failures: string[] = [];
    const [tableResults, profileResult, auditResult, loginResult, requestResult, maintenanceResult] = await Promise.all([
      Promise.all(MONITORED_TABLES.map(async (name) => {
        try { const { count, error } = await (supabase as any).from(name).select('*', { count: 'exact', head: true });
          if (error) return { name, count: null, error: error.message };
          return { name, count: count ?? 0 };
        } catch (error) { return { name, count: null, error: error instanceof Error ? error.message : 'Query failed' }; }
      })),
      (supabase as any).from('profiles').select('id, full_name, position, is_active, last_seen_at, online_session_started_at').order('full_name'),
      (supabase as any).from('audit_log').select('id, actor_id, actor_name, actor_position, action, table_name, record_id, record_ref, metadata, created_at').order('created_at', { ascending: false }).limit(100),
      (supabase as any).from('skdesk_login_events').select('id, email, success, failure_reason, created_at, user_id').order('created_at', { ascending: false }).limit(100),
      (supabase as any).from('skdesk_request_logs').select('id, method, path, status_code, duration_ms, user_id, created_at').order('created_at', { ascending: false }).limit(150),
      (supabase as any).from('skdesk_system_control').select('maintenance_mode, maintenance_message').eq('id', 1).maybeSingle(),
    ]);
    setTables(tableResults);
    const adminId = await getSuperAdminProfileId();
    let profileRows: AnyRow[] | null = profileResult.data ?? null;
    let profileError = profileResult.error;
    if (profileError) {
      // Presence columns may not exist yet; still list the users so the page works.
      const fallback = await (supabase as any).from('profiles').select('id, full_name, position, is_active').order('full_name');
      if (!fallback.error) { profileRows = fallback.data ?? []; profileError = null; failures.push('Presence columns are missing on profiles.'); }
    }
    if (profileError) failures.push(`Profiles: ${profileError.message}`);
    else setProfiles((profileRows ?? []).filter((profile: AnyRow) => profile.id !== adminId && String(profile.email ?? '').toLowerCase() !== 'camara.jedlouies15@gmail.com'));

    const nextAudit = auditResult.data ?? [];
    const nextLogins = loginResult.data ?? [];
    const nextRequests = requestResult.data ?? [];
    const previous = previousMonitoringIds.current;
    const nextHighlights = new Set<string>();
    const addNew = (panel: 'audit' | 'logins' | 'requests', rows: AnyRow[]) => {
      const currentIds = new Set(rows.map((row) => String(row.id ?? `${row.created_at}:${row.email ?? row.path ?? ''}`)));
      const freshRows = rows.filter((row) => !previous || !previous[panel].has(String(row.id ?? `${row.created_at}:${row.email ?? row.path ?? ''}`))).slice(0, 10);
      freshRows.forEach((row) => nextHighlights.add(`${panel}:${String(row.id ?? `${row.created_at}:${row.email ?? row.path ?? ''}`)}`));
      return currentIds;
    };
    const nextIds = {
      audit: addNew('audit', nextAudit),
      logins: addNew('logins', nextLogins),
      requests: addNew('requests', nextRequests),
    };
    previousMonitoringIds.current = nextIds;
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
    setHighlightedRows(nextHighlights);
    if (nextHighlights.size) highlightTimer.current = window.setTimeout(() => setHighlightedRows(new Set()), 8000);
    if (auditResult.error) failures.push(`Audit trail: ${auditResult.error.message}`); else setAudit(nextAudit);
    if (loginResult.error) failures.push(`Login monitoring: ${loginResult.error.message}`); else setLogins(nextLogins);
    if (requestResult.error) failures.push(`Request monitoring: ${requestResult.error.message}`); else setRequests(nextRequests);
    if (maintenanceResult.error) failures.push(`Maintenance control: ${maintenanceResult.error.message}`); else if (maintenanceResult.data) {
      setMaintenance(Boolean(maintenanceResult.data.maintenance_mode));
      setMaintenanceMessage(maintenanceResult.data.maintenance_message || 'SK Desk is temporarily under maintenance. Please try again later.');
    }
    setSetupNeeded(failures.some(isMissingObject) || tableResults.some((t) => t.error && isMissingObject(t.error)));
    setErrors(failures); setLastChecked(new Date().toISOString()); setChecking(false);
  }, []);

  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), 30000); return () => { window.clearInterval(timer); if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current); }; }, [refresh]);

  const setMaintenanceMode = async (enabled: boolean) => {
    if (enabled && !window.confirm('Enable maintenance mode? All regular users will be blocked until you disable it.')) return;
    setMaintenanceSaving(true);
    const { error } = await (supabase as any).from('skdesk_system_control').upsert({ id: 1, maintenance_mode: enabled, maintenance_message: maintenanceMessage, updated_at: new Date().toISOString() });
    if (error) window.alert(`Could not update maintenance mode: ${error.message}`); else setMaintenance(enabled);
    setMaintenanceSaving(false);
  };
  const saveMaintenanceMessage = async () => {
    setMaintenanceSaving(true);
    const { error } = await (supabase as any).from('skdesk_system_control').upsert({ id: 1, maintenance_mode: maintenance, maintenance_message: maintenanceMessage, updated_at: new Date().toISOString() });
    if (error) window.alert(`Could not save message: ${error.message}`);
    setMaintenanceSaving(false);
  };

  const isProfileOnline = (p: AnyRow) => Boolean(p.online_session_started_at && Date.now() - new Date(p.last_seen_at || 0).getTime() < ONLINE_WINDOW_MS);
  const onlineUsers = useMemo(() => profiles.filter(isProfileOnline), [profiles]);
  const visibleProfiles = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    const stamp = (value?: string | null) => (value ? new Date(value).getTime() || 0 : 0);
    return profiles
      .filter((p) => !q || `${p.full_name ?? ''} ${p.position ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => {
        const aOn = isProfileOnline(a); const bOn = isProfileOnline(b);
        if (aOn !== bOn) return Number(bOn) - Number(aOn);
        if (aOn && bOn) return stamp(b.online_session_started_at) - stamp(a.online_session_started_at);
        return stamp(b.last_seen_at) - stamp(a.last_seen_at) || String(a.full_name ?? '').localeCompare(String(b.full_name ?? ''));
      });
  }, [profiles, userQuery]);
  const matchesLog = (...values: unknown[]) => { const q = logQuery.trim().toLowerCase(); return !q || values.map((v) => String(v ?? '')).join(' ').toLowerCase().includes(q); };
  const shownAudit = audit.filter((r) => matchesLog(r.actor_name, r.actor_position, r.action, r.table_name, r.record_ref, r.record_id));
  const shownLogins = logins.filter((r) => matchesLog(r.email, r.failure_reason, r.success ? 'success' : 'failed'));
  const shownRequests = requests.filter((r) => matchesLog(r.method, r.path, r.status_code, r.user_id));
  const exportAuditCsv = () => {
    const header = ['When', 'Who', 'Position', 'Action', 'Table', 'Record', 'Details'];
    const lines = shownAudit.map((r) => [r.created_at, r.actor_name || r.actor_id || 'System', r.actor_position || '', r.action, r.table_name, r.record_ref || r.record_id, JSON.stringify(r.metadata ?? {})].map(csvCell).join(','));
    const blob = new Blob([[header.map(csvCell).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `skdesk-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  };
  const failedLogins = logins.filter((row) => !row.success);
  const recentFailureCount = failedLogins.filter((row) => Date.now() - new Date(row.created_at).getTime() < 15 * 60 * 1000).length;
  const failureGroups = Array.from(
    failedLogins
      .filter((row) => Date.now() - new Date(row.created_at).getTime() < 15 * 60 * 1000)
      .reduce<Map<string, { count: number; latest: string }>>((map, row) => {
        const key = String(row.email || 'Unknown');
        const current = map.get(key) || { count: 0, latest: row.created_at };
        current.count += 1;
        if (new Date(row.created_at) > new Date(current.latest)) current.latest = row.created_at;
        map.set(key, current);
        return map;
      }, new Map<string, { count: number; latest: string }>())
      .entries()
  );
  const errorRequests = requests.filter((row) => Number(row.status_code) >= 400);
  const totalRecords = tables.reduce((sum, row) => sum + (row.count ?? 0), 0);
  const healthyTables = tables.filter((row) => row.count !== null).length;

  return (
    <main className="min-h-screen bg-slate-100 p-3 text-slate-900 sm:p-5">
      <div className="mx-auto max-w-[1800px] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 pb-3">
          <div><h1 className="text-lg font-bold">SK Desk / System Control</h1><p className="text-xs text-slate-500">Super Admin · Last refresh: {dateTime(lastChecked)}</p></div>
          <div className="flex gap-2"><button onClick={exportAuditCsv} disabled={!shownAudit.length} className="rounded border border-slate-300 bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50"><Download className="mr-1 inline h-3.5 w-3.5" />Export audit CSV</button><button onClick={() => void refresh()} disabled={checking} className="rounded border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"><RefreshCw className={`mr-1 inline h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />Refresh</button><button onClick={() => void onSignOut()} className="rounded bg-slate-800 px-3 py-2 text-xs font-semibold text-white"><LogOut className="mr-1 inline h-3.5 w-3.5" />Sign out</button></div>
        </div>

        <section className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
          <Metric label="Supabase" value={connected === null ? 'Checking' : connected ? 'Connected' : 'Unreachable'} icon={<Activity />} danger={connected === false} />
          <Metric label="Maintenance" value={maintenance ? 'Enabled' : 'Disabled'} icon={<Wrench />} danger={maintenance} />
          <Metric label="Online now" value={String(onlineUsers.length)} icon={<Users />} />
          <Metric label="Active tables" value={`${healthyTables}/${tables.length}`} icon={<Database />} />
          <Metric label="Total records" value={totalRecords.toLocaleString()} icon={<FileText />} />
          <Metric label="Failed logins / 15m" value={String(recentFailureCount)} icon={<ShieldAlert />} danger={recentFailureCount > 0} />
          <Metric label="Request errors" value={String(errorRequests.length)} icon={<Radio />} danger={errorRequests.length > 0} />
          <Metric label="Audit events loaded" value={String(audit.length)} icon={<Clock3 />} />
        </section>

        {errors.length > 0 && <div className="rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"><b>Monitoring warnings</b>{errors.map((e) => <p key={e}>{e}</p>)}<p className="mt-1">{setupNeeded ? <>Some monitoring tables, columns or functions are missing or not readable. Run <code className="rounded bg-amber-100 px-1">{SETUP_MIGRATION}</code> in the Supabase SQL editor, then press Refresh.</> : 'If a monitoring table is missing, apply the included SQL migration.'}</p></div>}

        <section className="grid gap-3 xl:grid-cols-[1.1fr_1.9fr]">
          <div className="rounded border border-slate-300 bg-white p-3">
            <h2 className="mb-2 text-sm font-bold">Maintenance control</h2>
            <div className="flex flex-wrap items-center justify-between gap-2"><div className="text-xs text-slate-600">When enabled, regular users see the maintenance screen across the application. Super Admin remains accessible.</div><button disabled={maintenanceSaving || !connected} onClick={() => void setMaintenanceMode(!maintenance)} className={`rounded px-3 py-2 text-xs font-bold text-white disabled:opacity-50 ${maintenance ? 'bg-emerald-700' : 'bg-rose-700'}`}><Power className="mr-1 inline h-3.5 w-3.5" />{maintenance ? 'Disable maintenance' : 'Enable maintenance'}</button></div>
            <textarea value={maintenanceMessage} onChange={(e) => setMaintenanceMessage(e.target.value)} rows={2} className="mt-3 w-full rounded border border-slate-300 p-2 text-xs" />
            <button disabled={maintenanceSaving || !connected} onClick={() => void saveMaintenanceMessage()} className="mt-2 rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50">Save maintenance message</button>
          </div>
          <div className="rounded border border-slate-300 bg-white p-3">
            <h2 className="mb-2 text-sm font-bold">Database status · {healthyTables} accessible / {tables.length} checked</h2>
            <div className="max-h-52 overflow-auto"><table className="w-full text-left text-xs"><thead className="sticky top-0 bg-slate-100"><tr><th className="p-2">Table</th><th className="p-2">Records</th><th className="p-2">Status</th></tr></thead><tbody>{tables.map((t) => <tr key={t.name} className="border-t border-slate-100"><td className="p-2 font-mono">{t.name}</td><td className="p-2 tabular-nums">{t.count?.toLocaleString() ?? '—'}</td><td className="p-2">{t.count === null ? <span className="text-rose-700" title={t.error}>Error</span> : <span className="text-emerald-700">OK</span>}</td></tr>)}</tbody></table></div>
          </div>
        </section>

        <section className="rounded border border-slate-300 bg-white p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-bold">User presence · {onlineUsers.length} online</h2><label className="relative"><Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={userQuery} onChange={(e) => setUserQuery(e.target.value)} placeholder="Search user or position" className="w-56 rounded border border-slate-300 bg-white py-1.5 pl-7 pr-2 text-xs text-slate-900" /></label></div>
          <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs"><thead className="bg-slate-100"><tr>{['User','Position','Status','Online since','Current duration','Last online'].map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{visibleProfiles.map((p) => { const isOnline = isProfileOnline(p); return <tr key={p.id} className="border-t border-slate-100"><td className="p-2 font-semibold">{p.full_name || p.id}</td><td className="p-2">{p.position || '—'}</td><td className="p-2"><span className={isOnline ? 'text-emerald-700' : 'text-slate-500'}>{isOnline ? 'Online' : 'Offline'}</span></td><td className="p-2">{isOnline ? dateTime(p.online_session_started_at) : '—'}</td><td className="p-2 tabular-nums">{isOnline ? duration(p.online_session_started_at) : '—'}</td><td className="p-2">{dateTime(p.last_seen_at)}</td></tr>; })}</tbody></table></div>
        </section>

        <div className="flex justify-end"><label className="relative"><Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={logQuery} onChange={(e) => setLogQuery(e.target.value)} placeholder="Filter audit, login and request logs" className="w-72 rounded border border-slate-300 bg-white py-1.5 pl-7 pr-2 text-xs text-slate-900" /></label></div>
        <section className="grid gap-3 xl:grid-cols-2">
          <DataTable title="Audit trail · latest 100" headers={['When','Who','Position','Action','Table','Record reference','Change details']} rows={shownAudit.map((r) => [dateTime(r.created_at), r.actor_name || r.actor_id || 'System', r.actor_position || '—', r.action, r.table_name, r.record_ref || r.record_id, JSON.stringify(r.metadata ?? {}).slice(0, 240)])} rowIds={shownAudit.map((r) => `audit:${String(r.id ?? `${r.created_at}:${r.record_id ?? ''}`)}`)} highlightedRows={highlightedRows} />
          <DataTable title="Login monitoring · latest 100" headers={['When','Account','Result','Reason']} rows={shownLogins.map((r) => [dateTime(r.created_at), r.email || '—', r.success ? 'Success' : 'Failed', r.failure_reason || '—'])} rowIds={shownLogins.map((r) => `logins:${String(r.id ?? `${r.created_at}:${r.email ?? ''}`)}`)} highlightedRows={highlightedRows} />
          <DataTable title="Request monitoring · latest 150" headers={['When','Method','Endpoint','HTTP','Duration','User ID']} rows={shownRequests.map((r) => [dateTime(r.created_at), r.method, r.path, String(r.status_code), `${r.duration_ms ?? '—'} ms`, r.user_id || 'Anonymous'])} rowIds={shownRequests.map((r) => `requests:${String(r.id ?? `${r.created_at}:${r.path ?? ''}`)}`)} highlightedRows={highlightedRows} />
          <div className="rounded border border-slate-300 bg-white p-3"><h2 className="mb-2 text-sm font-bold">Rate-limit overview</h2><p className="text-xs text-slate-600">Failed login attempts recorded in the latest 100 login events: <b>{failedLogins.length}</b>.</p><p className="mt-1 text-xs text-slate-600">Failed attempts in the last 15 minutes: <b>{recentFailureCount}</b>.</p><div className="mt-3 max-h-48 overflow-auto"><table className="w-full text-left text-xs"><thead className="bg-slate-100"><tr><th className="p-2">Account</th><th className="p-2">Failures / 15m</th><th className="p-2">Latest attempt</th></tr></thead><tbody>{failureGroups.map(([email, item]) => <tr key={email} className="border-t border-slate-100"><td className="p-2">{email}</td><td className="p-2 font-semibold">{item.count}</td><td className="p-2">{dateTime(item.latest)}</td></tr>)}</tbody></table></div><p className="mt-2 text-[11px] text-slate-500">This is monitoring of recorded attempts. Actual authentication throttling remains enforced by Supabase Auth and the existing login cooldown.</p></div>
        </section>
      </div>
    </main>
  );
}

function Metric({ label, value, icon, danger = false }: { label: string; value: string; icon: React.ReactNode; danger?: boolean }) {
  return <div className="min-w-0 rounded border border-slate-300 bg-white p-3"><div className="flex items-center gap-2 text-[11px] text-slate-500">{icon}<span>{label}</span></div><p className={`mt-2 truncate text-lg font-bold ${danger ? 'text-rose-700' : 'text-slate-900'}`}>{value}</p></div>;
}
function DataTable({ title, headers, rows, rowIds = [], highlightedRows = new Set<string>() }: { title: string; headers: string[]; rows: string[][]; rowIds?: string[]; highlightedRows?: Set<string> }) {
  return <div className="rounded border border-slate-300 bg-white p-3"><h2 className="mb-2 text-sm font-bold">{title}</h2><div className="max-h-72 overflow-auto"><table className="w-full min-w-[620px] text-left text-xs"><thead className="sticky top-0 bg-slate-100"><tr>{headers.map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{rows.length ? rows.map((row, i) => <tr key={rowIds[i] ?? i} className={`border-t border-slate-100 transition-colors duration-700 ${rowIds[i] && highlightedRows.has(rowIds[i]) ? 'bg-amber-100 ring-1 ring-inset ring-amber-300' : ''}`}>{row.map((cell, j) => <td key={j} className="max-w-[260px] truncate p-2" title={cell}>{cell}</td>)}</tr>) : <tr><td colSpan={headers.length} className="p-4 text-center text-slate-400">No records available</td></tr>}</tbody></table></div></div>;
}
