import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  LayoutDashboard,
  Landmark,
  Wallet,
  ShoppingCart,
  Receipt,
  BookOpen,
  Package,
  Settings,
  GraduationCap,
  WifiOff,
  RefreshCw,
  UserPlus,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  UserRound,
  X,
} from 'lucide-react';
import { useAuth } from './hooks/useAuth';
import { SkSystemProvider } from './hooks/useSkSystem';
import { LoginPage } from './features/auth/LoginPage';
import { SuperAdminPage } from './features/super-admin/SuperAdminPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { GovernancePage } from './features/governance/GovernancePage';
import { BudgetPage } from './features/budget/BudgetPage';
import { ProcurementPage } from './features/procurement/ProcurementPage';
import { DisbursementsPage } from './features/disbursements/DisbursementsPage';
import { CashBankPage } from './features/cash-bank/CashBankPage';
import { InventoryPage } from './features/inventory/InventoryPage';
import { SkSettingsPage } from './features/settings/SkSettingsPage';
import { CreateProfilePage } from './features/settings/CreateProfilePage';
import {
  StatusDialog,
  INITIAL_STATUS_DIALOG,
  type StatusDialogState,
} from './components/ui/StatusDialog';
import { DeleteConfirmModal } from './components/ui/DeleteConfirmModal';
import { ChangePasswordModal } from './components/ui/ChangePasswordModal';
import { AppHeaderActions } from './components/ui/AppHeaderActions';
import { DocumentRecordPreviewDialog, type DocumentPreviewTarget } from './components/ui/DocumentRecordPreviewDialog';
import { AppShellSkeleton, ModulePageSkeleton } from './components/ui/SkeletonLoading';
import { useSidebarPresence, type SidebarUser } from './hooks/useSidebarPresence';
import { checkSupabaseConnected } from './lib/supabaseConnection';
import { supabase } from './lib/supabase';

type ModuleKey =
  | 'dashboard'
  | 'governance'
  | 'budget'
  | 'procurement'
  | 'disbursements'
  | 'cash-bank'
  | 'inventory'
  | 'profiles'
  | 'settings'
  | 'tutorials';

interface NavItem {
  key: ModuleKey;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}

export interface PendingDeleteTarget {
  docLabel: string;
  recordTitle: string;
  recordId?: string;
  warningNote?: string;
  onConfirmDelete: () => Promise<void> | void;
}

const NAV_ITEMS: NavItem[] = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    subtitle: 'SK Overview & Quick Status',
    icon: LayoutDashboard,
  },
  {
    key: 'governance',
    label: 'Governance',
    subtitle: 'Minutes, Resolutions, Suppliers & Profiles',
    icon: Landmark,
  },
  {
    key: 'budget',
    label: 'Budget & Programs',
    subtitle: 'Program Design, Registries & Summaries',
    icon: Wallet,
  },
  {
    key: 'procurement',
    label: 'Procurement',
    subtitle: 'PR, RFQ, Abstract, PO & IAR',
    icon: ShoppingCart,
  },
  {
    key: 'disbursements',
    label: 'Disbursements',
    subtitle: 'DV, SK Certification, Liquidation & RER',
    icon: Receipt,
  },
  {
    key: 'cash-bank',
    label: 'Cash & Bank',
    subtitle: 'RCRD/RCB Registers, Check Logbook & Bank Recon',
    icon: BookOpen,
  },
  {
    key: 'inventory',
    label: 'Inventory & PPE',
    subtitle: 'Stock Cards, Property Cards & Inventory Reports',
    icon: Package,
  },
  {
    key: 'profiles',
    label: 'Profiles',
    subtitle: 'Official Profiles, Positions & Committees',
    icon: UserPlus,
  },
  {
    key: 'settings',
    label: 'Settings',
    subtitle: 'System preferences and references',
    icon: Settings,
  },
  {
    key: 'tutorials',
    label: 'Tutorials',
    subtitle: 'Guides and walkthroughs',
    icon: GraduationCap,
  },
];

function renderActiveModule(module: ModuleKey) {
  switch (module) {
    case 'dashboard':
      return <DashboardPage />;
    case 'governance':
      return <GovernancePage />;
    case 'budget':
      return <BudgetPage />;
    case 'procurement':
      return <ProcurementPage />;
    case 'disbursements':
      return <DisbursementsPage />;
    case 'cash-bank':
      return <CashBankPage />;
    case 'inventory':
      return <InventoryPage />;
    case 'profiles':
      return <CreateProfilePage />;
    case 'settings':
      return <SkSettingsPage />;
    case 'tutorials':
      return (
        <div className="flex min-h-[55vh] items-center justify-center">
          <div className="text-center">
            <GraduationCap className="mx-auto h-12 w-12 text-slate-300" />
            <h2 className="mt-3 text-lg font-semibold text-slate-800">Tutorials</h2>
            <p className="mt-1 text-sm text-slate-500">Coming soon</p>
          </div>
        </div>
      );
  }
}

async function verifyInternetReachability(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }

  // The website is already loaded, so probing a static image with HEAD can
  // produce false offline reports on some hosts/CDNs. Check the actual
  // Supabase REST gateway instead.
  return checkSupabaseConnected();
}

function formatLastOnline(lastOnlineAt: string | null | undefined, now: number): string {
  if (!lastOnlineAt) return 'No recorded activity';
  const lastSeen = new Date(lastOnlineAt).getTime();
  if (!Number.isFinite(lastSeen)) return 'No recorded activity';
  const seconds = Math.max(0, Math.floor((now - lastSeen) / 1000));
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ${hours % 24}h ago`;
  const date = new Date(lastSeen);
  return date.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
}

function formatOnlineDuration(onlineSince: string | null | undefined, now: number): string {
  if (!onlineSince) return 'Just now';
  const startedAt = new Date(onlineSince).getTime();
  if (!Number.isFinite(startedAt)) return 'Just now';
  const totalSeconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function SidebarPresenceMember({ member }: { member: SidebarUser }) {
  const [now, setNow] = useState(() => Date.now());
  const [cardPosition, setCardPosition] = useState<{ top: number; left: number; above: boolean } | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  const showProfileCard = (element: HTMLElement) => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    const rect = element.getBoundingClientRect();
    const cardWidth = 260;
    const cardHeight = 250;
    const gap = 8;
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - cardWidth / 2, window.innerWidth - cardWidth - 8));
    const above = rect.top >= cardHeight + gap + 8;
    const top = above
      ? rect.top - gap
      : Math.max(8, Math.min(rect.bottom + gap, window.innerHeight - cardHeight - 8));
    setCardPosition({ top, left, above });
    setIsOpen(true);
  };

  const scheduleClose = () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => setIsOpen(false), 180);
  };

  useEffect(() => {
    if (!isOpen) return;
    const interval = window.setInterval(() => setNow(Date.now()), member.online ? 1000 : 30000);
    return () => window.clearInterval(interval);
  }, [member.online, member.online_since, isOpen]);

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
  }, []);

  const initials = member.full_name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();

  const profileCard = cardPosition && isOpen ? createPortal(
    <div
      role="dialog"
      aria-label={`${member.full_name} profile`}
      onMouseEnter={() => {
        if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      }}
      onMouseLeave={() => {
        setIsOpen(false);
      }}
      style={{
        position: 'fixed',
        top: cardPosition.top,
        left: cardPosition.left,
        transform: cardPosition.above ? 'translateY(-100%)' : 'none',
      }}
      className="z-[2147483000] box-border h-[250px] w-[260px] overflow-hidden rounded-xl border border-slate-200 bg-white p-3 text-left shadow-2xl sk-presence-profile-card"
    >
      <div className="flex items-start gap-2.5">
        <span className={`sk-sidebar-presence-avatar !h-9 !w-9 shrink-0 ${member.online ? 'is-online' : 'is-offline'}`}>
          {member.avatar_url ? <img src={member.avatar_url} alt="" /> : <span>{initials || '?'}</span>}
          <i />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-bold text-slate-900 sk-presence-card-primary">{member.full_name}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-[10px] font-medium text-slate-500">
            <span className={`h-1.5 w-1.5 rounded-full ${member.online ? 'bg-emerald-500' : 'bg-slate-400'}`} />
            {member.online ? 'Online now' : 'Offline'}
          </p>
        </div>
      </div>
      <div className="mt-3 space-y-2 border-t border-slate-100 pt-2.5 text-[10px] sk-presence-card-details">
        <div>
          <p className="font-semibold uppercase tracking-wide text-slate-400">Committee</p>
          <p className="mt-0.5 line-clamp-2 break-words font-medium leading-snug text-slate-700 sk-presence-card-secondary">{member.committee?.trim() || 'No committee assigned'}</p>
        </div>
        <div>
          <p className="font-semibold uppercase tracking-wide text-slate-400">Position</p>
          <p className="mt-0.5 line-clamp-2 break-words font-medium leading-snug text-slate-700 sk-presence-card-secondary">{member.position?.trim() || 'No position assigned'}</p>
        </div>
        <div>
          <p className="font-semibold uppercase tracking-wide text-slate-400">Time online</p>
          <p className="mt-0.5 font-semibold text-sky-700 sk-presence-card-duration">{member.online ? formatOnlineDuration(member.online_since, now) : '—'}</p>
        </div>
        <div>
          <p className="font-semibold uppercase tracking-wide text-slate-400">Last online</p>
          <p className="mt-0.5 font-semibold text-slate-700 sk-presence-card-secondary">{member.online ? 'Online now' : formatLastOnline(member.last_online_at, now)}</p>
        </div>
      </div>
      <span className={`absolute ${cardPosition.above ? '-bottom-1' : '-top-1'} left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 border-b border-r border-slate-200 bg-white sk-presence-card-arrow`} />
    </div>,
    document.body,
  ) : null;

  return (
    <>
      <button
        type="button"
        aria-label={`View ${member.full_name} profile`}
        aria-expanded={isOpen}
        className="sk-sidebar-presence-user group relative shrink-0 border-0 bg-transparent p-0"
        onMouseEnter={(event) => showProfileCard(event.currentTarget)}
        onMouseLeave={scheduleClose}
      >
        <span className={`sk-sidebar-presence-avatar ${member.online ? 'is-online' : 'is-offline'}`}>
          {member.avatar_url ? <img src={member.avatar_url} alt="" /> : <span>{initials || '?'}</span>}
          <i aria-label={member.online ? 'Online' : 'Offline'} />
        </span>
        <span className="sk-sidebar-presence-name">{member.full_name.split(/\s+/).slice(0, 2).join(' ')}</span>
      </button>
      {profileCard}
    </>
  );
}

export function App() {
  const { session, user, profile, loading, signOut } = useAuth();
  const [maintenanceState, setMaintenanceState] = useState<{ enabled: boolean; message: string } | null>(null);
  useEffect(() => {
    let active = true;
    const loadMaintenance = async () => {
      try {
        const { data, error } = await (supabase as any)
          .from('skdesk_system_control')
          .select('maintenance_mode, maintenance_message')
          .eq('id', 1)
          .maybeSingle();
        if (!error && active) setMaintenanceState({ enabled: Boolean((data as any)?.maintenance_mode), message: String((data as any)?.maintenance_message || 'SK Desk is temporarily under maintenance. Please try again later.') });
      } catch { /* If the control table is not installed or Supabase is unavailable, normal connection handling applies. */ }
    };
    void loadMaintenance();
    const timer = window.setInterval(() => void loadMaintenance(), 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  const sidebarUsers = useSidebarPresence(user, profile).filter((member) => member.id !== user?.id);
  const sidebarUsersRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const list = sidebarUsersRef.current;
    if (!list) return;
    const scrollHorizontally = (event: WheelEvent) => {
      if (event.deltaY === 0 && event.deltaX === 0) return;
      event.preventDefault();
      list.scrollLeft += event.deltaX || event.deltaY;
    };
    list.addEventListener('wheel', scrollHorizontally, { passive: false });
    return () => list.removeEventListener('wheel', scrollHorizontally);
  }, []);
  const [isDarkMode, setIsDarkMode] = useState(false);
  // Remember the open menu so a browser refresh stays on the same page.
  const [activeModule, setActiveModuleState] = useState<ModuleKey>(() => {
    try {
      const saved = window.sessionStorage.getItem('skdesk_active_module');
      if (saved && NAV_ITEMS.some((item) => item.key === saved)) return saved as ModuleKey;
    } catch { /* storage unavailable */ }
    return 'dashboard';
  });
  const setActiveModule = useCallback((key: ModuleKey) => {
    setActiveModuleState(key);
    try { window.sessionStorage.setItem('skdesk_active_module', key); } catch { /* ignore */ }
  }, []);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [mobileProfileRequest, setMobileProfileRequest] = useState(0);
  const [isModuleTransitionLoading, setIsModuleTransitionLoading] = useState(false);
  const [documentPreviewTarget, setDocumentPreviewTarget] = useState<DocumentPreviewTarget | null>(null);
  const [changePasswordOpen, setChangePasswordOpen] = useState<boolean>(false);

  // Connection monitoring uses a grace period to avoid false offline alerts
  // during short Supabase/network interruptions.
  const [hasInternet, setHasInternet] = useState<boolean>(true);
  const hasInternetRef = useRef(true);
  const failureSinceRef = useRef<number | null>(null);
  const recoverySinceRef = useRef<number | null>(null);
  const checkInFlightRef = useRef(false);
  const outageWarningShownRef = useRef(false);
  const [checkingInternet, setCheckingInternet] = useState<boolean>(false);

  // Status modal state (used for automatic "No Internet" error and alerts)
  const [statusDialog, setStatusDialog] = useState<StatusDialogState>(
    INITIAL_STATUS_DIALOG
  );

  useEffect(() => {
    if (!user?.id) {
      setIsDarkMode(false);
      return;
    }
    try {
      setIsDarkMode(window.localStorage.getItem(`skdesk_theme_${user.id}`) === 'dark');
    } catch {
      setIsDarkMode(false);
    }
  }, [user?.id]);

  useEffect(() => {
    document.documentElement.dataset.theme = isDarkMode ? 'dark' : 'light';
    document.documentElement.classList.toggle('sk-dark-mode', isDarkMode);
  }, [isDarkMode]);

  const toggleDarkMode = () => {
    if (!user?.id) return;
    const next = !isDarkMode;
    setIsDarkMode(next);
    try {
      window.localStorage.setItem(`skdesk_theme_${user.id}`, next ? 'dark' : 'light');
    } catch {
      // Keep the current session theme if browser storage is unavailable.
    }
  };

  // Delete confirmation modal state (matches SaveConfirmModal layout)
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteTarget | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Show a short skeleton transition while a newly selected module mounts and
  // starts its initial data work. The selected module continues mounting behind
  // the skeleton so its requests are not delayed by the visual transition.
  useEffect(() => {
    if (!isModuleTransitionLoading) return;
    const timeoutId = window.setTimeout(() => {
      setIsModuleTransitionLoading(false);
    }, 550);
    return () => window.clearTimeout(timeoutId);
  }, [activeModule, isModuleTransitionLoading]);

  const showNoInternetError = useCallback(() => {
    // Show at most one warning for a single outage. Closing it will not cause
    // it to reopen until the connection has been fully restored and fails again.
    if (outageWarningShownRef.current) return;
    outageWarningShownRef.current = true;
    setStatusDialog({
      open: true,
      type: 'error',
      title: 'System Connection Error',
      message: 'The application server or Supabase cannot be reached.',
      detail:
        'SK Desk is retrying automatically. The warning will clear after the connection has remained stable.',
    });
  }, []);

  const runConnectivityCheck = useCallback(async () => {
    if (checkInFlightRef.current) return hasInternetRef.current;
    checkInFlightRef.current = true;
    setCheckingInternet(true);
    try {
      const online = await verifyInternetReachability();
      const now = Date.now();

      if (online) {
        failureSinceRef.current = null;
        if (hasInternetRef.current) {
          recoverySinceRef.current = null;
          return true;
        }

        // Once an outage is declared, require 30 seconds of successful
        // connectivity before restoring the application to healthy state.
        if (recoverySinceRef.current === null) {
          recoverySinceRef.current = now;
          return false;
        }
        if (now - recoverySinceRef.current >= 30_000) {
          hasInternetRef.current = true;
          setHasInternet(true);
          recoverySinceRef.current = null;
          outageWarningShownRef.current = false;
          setStatusDialog((prev) =>
            prev.title === 'System Connection Error' ? INITIAL_STATUS_DIALOG : prev
          );
          return true;
        }
        return false;
      }

      recoverySinceRef.current = null;
      if (failureSinceRef.current === null) {
        failureSinceRef.current = now;
      }
      // A brief failed request should not interrupt the user. Declare an
      // outage only after 15 seconds of continuous failed health checks.
      if (now - failureSinceRef.current >= 15_000) {
        hasInternetRef.current = false;
        setHasInternet(false);
        showNoInternetError();
      }
      return hasInternetRef.current;
    } finally {
      checkInFlightRef.current = false;
      setCheckingInternet(false);
    }
  }, [showNoInternetError]);

  useEffect(() => {
    const handleOffline = () => {
      // navigator.offline can be transient; let the normal 15-second grace
      // period confirm whether the service is genuinely unavailable.
      if (failureSinceRef.current === null) failureSinceRef.current = Date.now();
      void runConnectivityCheck();
    };

    const handleOnline = () => {
      void runConnectivityCheck();
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    void runConnectivityCheck();
    const intervalId = window.setInterval(() => {
      void runConnectivityCheck();
    }, 10_000);

    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      window.clearInterval(intervalId);
    };
  }, [runConnectivityCheck]);

  const handleCloseStatusDialog = () => {
    // Dismiss only the current warning. Automatic monitoring continues, and
    // the same outage will not reopen the dialog repeatedly.
    setStatusDialog(INITIAL_STATUS_DIALOG);
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;

    const online = await runConnectivityCheck();
    if (!online) return;

    setIsDeleting(true);
    try {
      await pendingDelete.onConfirmDelete();
      setPendingDelete(null);
      setStatusDialog({
        open: true,
        type: 'success',
        title: 'Deleted',
        message: `${pendingDelete.docLabel} "${
          pendingDelete.recordTitle || 'Untitled Record'
        }" was deleted.`,
      });
    } catch (err) {
      const errorMessage =
        err instanceof Error
          ? err.message
          : 'Failed to delete record from Supabase.';
      setStatusDialog({
        open: true,
        type: 'error',
        title: 'Delete Failed',
        message: errorMessage,
      });
    } finally {
      setIsDeleting(false);
    }
  };

  if (!hasInternet && window.location.pathname.replace(/\/$/, '') !== '/super-admin') {
    return (
      <>
        <div className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-600">
                  <WifiOff className="h-4 w-4" />
                </div>
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">
                    No Internet
                  </h4>
                  <p className="mt-1 text-xs text-slate-600">
                    No internet connection detected. Offline mode is disabled.
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Checking internet connection continuously. Connect to Wi-Fi or
              mobile data to access Kauswagan SK Desk.
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => void runConnectivityCheck()}
                disabled={checkingInternet}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-800 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    checkingInternet ? 'animate-spin' : ''
                  }`}
                />
                <span>
                  {checkingInternet ? 'Checking...' : 'Retry Connection'}
                </span>
              </button>
            </div>
          </div>
        </div>

        <StatusDialog
          dialog={statusDialog}
          onClose={() => void handleCloseStatusDialog()}
        />
      </>
    );
  }

  if (loading) {
    return <AppShellSkeleton />;
  }

  const isSuperAdminAccount =
    user?.email?.toLowerCase() === 'camara.jedlouies15@gmail.com';
  const isSuperAdminPath = window.location.pathname.replace(/\/$/, '') === '/super-admin';

  if (isSuperAdminPath) {
    if (!session || !isSuperAdminAccount) {
      if (session && !isSuperAdminAccount) void signOut();
      if (window.location.pathname !== '/') window.history.replaceState({}, '', '/');
      return <LoginPage />;
    }
    return <SuperAdminPage onSignOut={signOut} />;
  }

  if (maintenanceState?.enabled && session && !isSuperAdminAccount) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-100 p-5 text-slate-900">
        <section className="w-full max-w-xl rounded-xl border border-amber-300 bg-white p-7 shadow-sm">
          <h1 className="text-xl font-bold">SK Desk is under maintenance</h1>
          <p className="mt-3 whitespace-pre-wrap text-sm text-slate-600">{maintenanceState.message}</p>
          <p className="mt-3 text-xs text-slate-500">The system is temporarily unavailable while maintenance is in progress. Please try again later.</p>
          <div className="mt-5 flex justify-end gap-2"><button onClick={() => window.location.reload()} className="rounded border border-slate-300 px-4 py-2 text-sm">Retry</button>{session && <button onClick={() => void signOut()} className="rounded bg-slate-800 px-4 py-2 text-sm text-white">Sign out</button>}</div>
        </section>
      </main>
    );
  }

  if (!session) {
    return <LoginPage />;
  }

  const isAdmin =
    String(
      profile?.position ||
        user?.user_metadata?.position ||
        ''
    )
      .toLowerCase()
      .includes('chairperson') ||
    String(
      profile?.position ||
        user?.user_metadata?.position ||
        ''
    )
      .toLowerCase()
      .includes('admin') ||
    user?.email?.toLowerCase() === 'camara.jedlouies15@gmail.com';

  const mustChangePassword = Boolean(
    user?.user_metadata?.must_change_password
  );

  const visibleNavItems = NAV_ITEMS.filter((item) =>
    item.key === 'profiles' ? isAdmin : true
  );

  const currentNav =
    visibleNavItems.find((item) => item.key === activeModule) ??
    visibleNavItems[0] ??
    NAV_ITEMS[0];

  const renderModuleContent = () => {
    if (activeModule === 'profiles' && !isAdmin) {
      return <DashboardPage />;
    }
    if (activeModule === 'settings') {
      return <SkSettingsPage darkMode={isDarkMode} onToggleDarkMode={toggleDarkMode} />;
    }
    return renderActiveModule(activeModule);
  };



  return (
    <SkSystemProvider>
      <style>{`
        @media print {
          @page { margin: 0; }
          body { overflow: visible !important; }
        }
        .sk-system-workspace [data-doc-preview],
        .sk-system-workspace .doc-preview,
        .sk-system-workspace .paper-sheet {
          padding: 20mm !important;
          box-sizing: border-box;
        }
        @keyframes skdesk-shimmer {
          100% { transform: translateX(100%); }
        }
        .skdesk-skeleton {
          position: relative;
          display: block;
          overflow: hidden;
          isolation: isolate;
          background: #e9eef5;
          border-radius: 0.5rem;
        }
        .skdesk-skeleton::after {
          content: '';
          position: absolute;
          inset: 0;
          z-index: 1;
          transform: translateX(-100%);
          background: linear-gradient(90deg, transparent 0%, rgba(255,255,255,.76) 48%, transparent 100%);
          animation: skdesk-shimmer 1.45s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .skdesk-skeleton::after { animation: none; transform: none; opacity: .35; }
        }
        .sk-presence-profile-card { transform-origin: bottom center; }
        .sk-dark-mode .sk-presence-profile-card,
        .sk-dark-mode .sk-presence-profile-card .sk-presence-card-arrow {
          background: #0f172a !important; border-color: #475569 !important;
        }
        .sk-dark-mode .sk-presence-profile-card .sk-presence-card-primary { color: #f8fafc !important; }
        .sk-dark-mode .sk-presence-profile-card .sk-presence-card-secondary { color: #cbd5e1 !important; }
        .sk-dark-mode .sk-presence-profile-card .sk-presence-card-details { border-color: #334155 !important; }
        .sk-dark-mode .sk-presence-profile-card .sk-presence-card-duration { color: #7dd3fc !important; }
      `}</style>

      <div className="sk-system-workspace h-screen w-screen overflow-hidden bg-slate-50 text-slate-900 flex print:h-auto print:w-auto print:overflow-visible">
        {/* Fixed Left Sidebar */}
        <aside
          style={{
            backgroundImage:
              'linear-gradient(180deg, #e0f2fe 0%, #ffffff 45%, #eef2ff 100%)',
          }}
          className="sk-desktop-sidebar no-print h-full w-72 shrink-0 border-r border-sky-200 bg-gradient-to-b from-sky-100 via-white to-indigo-100 flex flex-col overflow-hidden"
        >
          {/* Brand Header */}
          <div
            style={{
              backgroundImage:
                'linear-gradient(90deg, #bae6fd 0%, #e0f2fe 55%, #e0e7ff 100%)',
            }}
            className="shrink-0 border-b border-sky-200 bg-gradient-to-r from-sky-200 via-sky-100 to-indigo-100 px-5 py-5"
          >
            <div className="flex items-center gap-3">
              <img
                src="/sk-logo.png"
                alt="Sangguniang Kabataan Logo"
                className="h-11 w-11 rounded-full object-cover bg-white p-0.5 shadow-xs ring-1 ring-sky-300 shrink-0"
              />
              <div className="min-w-0">
                <h1 className="text-base font-bold tracking-tight text-slate-900 truncate">
                  Kauswagan SK Desk
                </h1>
                <p className="text-[11px] font-semibold text-sky-900 truncate">
                  Sangguniang Kabataan • CDO
                </p>
              </div>
            </div>
          </div>

          {/* Scrollable Navigation */}
          <nav className="min-h-0 flex-1 overflow-y-auto space-y-1 p-3">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = item.key === currentNav.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  data-active={isActive ? 'true' : 'false'}
                  onClick={() => {
                    if (item.key === activeModule) return;
                    setActiveModule(item.key);
                    setIsModuleTransitionLoading(true);
                  }}
                  className={`w-full flex items-start gap-3 rounded-lg px-3 py-2.5 text-left transition cursor-pointer ${
                    isActive
                      ? 'bg-gradient-to-r from-sky-200 via-sky-100 to-indigo-100 text-sky-950 border border-sky-300 shadow-2xs'
                      : 'text-slate-600 hover:bg-white/80 hover:text-slate-900 border border-transparent'
                  }`}
                >
                  <Icon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      isActive ? 'text-sky-700' : 'text-slate-400'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-medium leading-tight">
                      {item.label}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-500">
                      {item.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>

          <section className="sk-sidebar-presence min-h-[88px] shrink-0 border-t border-sky-200 px-2 py-2" aria-label="User presence">
            <div className="mb-1 flex items-center justify-between px-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Users</span>
              <div className="flex items-center gap-1">
                <button type="button" aria-label="Scroll users left" onClick={() => sidebarUsersRef.current?.scrollBy({ left: -140, behavior: 'smooth' })} className="sk-sidebar-presence-button rounded p-1 text-slate-500 hover:bg-slate-200/70"><ChevronLeft className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label="Scroll users right" onClick={() => sidebarUsersRef.current?.scrollBy({ left: 140, behavior: 'smooth' })} className="sk-sidebar-presence-button rounded p-1 text-slate-500 hover:bg-slate-200/70"><ChevronRight className="h-3.5 w-3.5" /></button>
              </div>
            </div>
            <div
              ref={sidebarUsersRef}
              className="sk-sidebar-presence-list flex flex-nowrap gap-2 overflow-x-auto overscroll-x-contain px-1 pb-1"
              aria-label="Team members; online users are shown first"
            >
              {sidebarUsers.length ? sidebarUsers.map((member) => (
                <SidebarPresenceMember key={member.id} member={member} />
              )) : <span className="px-1 py-2 text-[10px] text-slate-500">No other team members</span>}
            </div>
          </section>

        </aside>

        {/* Scrollable Main Content */}
        <div className="flex-1 h-full overflow-y-auto flex flex-col min-w-0 print:h-auto print:overflow-visible">
          <header
            style={{
              backgroundImage:
                'linear-gradient(90deg, #ffffff 0%, #e0f2fe 55%, #e0e7ff 100%)',
            }}
            className="sk-app-header no-print shrink-0 border-b border-sky-200 bg-gradient-to-r from-white via-sky-100 to-indigo-100 px-6 py-4"
          >
            <div className="flex min-w-0 items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-lg font-bold tracking-tight text-slate-900">
                  {currentNav.label}
                </h2>
                <p className="text-xs text-slate-600">{currentNav.subtitle}</p>
              </div>
              <AppHeaderActions
                user={user as any}
                profile={profile as any}
                onSignOut={signOut}
                onOpenDocumentPreview={setDocumentPreviewTarget}
                darkMode={isDarkMode}
                onToggleDarkMode={toggleDarkMode}
                mobileProfileRequest={mobileProfileRequest}
              />
            </div>
          </header>

          <main className="sk-main-content relative flex-1 p-6 print:p-0">
            {renderModuleContent()}
            {isModuleTransitionLoading && (
              <div className="absolute inset-0 z-40 bg-slate-50 p-6 print:hidden">
                <ModulePageSkeleton title={`Loading ${currentNav.label}`} moduleKey={activeModule} />
              </div>
            )}
          </main>
        </div>

        {/* Mobile navigation replaces the desktop sidebar on narrow screens. */}
        <nav className="sk-mobile-bottom-nav no-print" aria-label="Mobile navigation">
          {(['dashboard'] as ModuleKey[]).map((key) => {
            const item = visibleNavItems.find((entry) => entry.key === key);
            if (!item) return null;
            const Icon = item.icon;
            const active = activeModule === key;
            return (
              <button
                key={key}
                type="button"
                aria-current={active ? 'page' : undefined}
                className={active ? 'is-active' : ''}
                onClick={() => {
                  setMobileMoreOpen(false);
                  if (activeModule !== key) {
                    setActiveModule(key);
                    setIsModuleTransitionLoading(true);
                  }
                }}
              >
                <Icon aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
          <button type="button" onClick={() => { setMobileMoreOpen(false); setMobileProfileRequest((value) => value + 1); }}>
            <UserRound aria-hidden="true" />
            <span>Profile</span>
          </button>
          {(['settings'] as ModuleKey[]).map((key) => {
            const item = visibleNavItems.find((entry) => entry.key === key);
            if (!item) return null;
            const Icon = item.icon;
            const active = activeModule === key;
            return (
              <button
                key={key}
                type="button"
                aria-current={active ? 'page' : undefined}
                className={active ? 'is-active' : ''}
                onClick={() => {
                  setMobileMoreOpen(false);
                  if (activeModule !== key) {
                    setActiveModule(key);
                    setIsModuleTransitionLoading(true);
                  }
                }}
              >
                <Icon aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            aria-expanded={mobileMoreOpen}
            aria-label="More sections"
            className={mobileMoreOpen ? 'is-active' : ''}
            onClick={() => setMobileMoreOpen((open) => !open)}
          >
            {mobileMoreOpen ? <X aria-hidden="true" /> : <MoreHorizontal aria-hidden="true" />}
            <span>More</span>
          </button>
        </nav>
        {mobileMoreOpen && (
          <>
            <button className="sk-mobile-menu-backdrop no-print" aria-label="Close menu" onClick={() => setMobileMoreOpen(false)} />
            <div className="sk-mobile-more-menu no-print" role="menu" aria-label="More sections">
              {visibleNavItems.filter((item) => !(['dashboard', 'settings'] as ModuleKey[]).includes(item.key)).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="menuitem"
                    className={activeModule === item.key ? 'is-active' : ''}
                    onClick={() => {
                      setMobileMoreOpen(false);
                      if (activeModule !== item.key) {
                        setActiveModule(item.key);
                        setIsModuleTransitionLoading(true);
                      }
                    }}
                  >
                    <Icon aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      <DocumentRecordPreviewDialog
        open={Boolean(documentPreviewTarget)}
        target={documentPreviewTarget}
        onClose={() => setDocumentPreviewTarget(null)}
      />

      <DeleteConfirmModal
        open={Boolean(pendingDelete)}
        docLabel={pendingDelete?.docLabel ?? 'Document'}
        recordTitle={pendingDelete?.recordTitle ?? 'Untitled Record'}
        recordId={pendingDelete?.recordId}
        warningNote={pendingDelete?.warningNote}
        isDeleting={isDeleting}
        onCancel={() => {
          if (!isDeleting) setPendingDelete(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />

      <ChangePasswordModal
        open={mustChangePassword || changePasswordOpen}
        forced={mustChangePassword}
        onClose={() => setChangePasswordOpen(false)}
        onSuccess={() => {
          setChangePasswordOpen(false);
          setStatusDialog({
            open: true,
            type: 'success',
            title: 'Password Updated',
            message: 'Your personal password has been saved.',
          });
        }}
      />

      <StatusDialog
        dialog={statusDialog}
        onClose={() => void handleCloseStatusDialog()}
      />
    </SkSystemProvider>
  );
}

export default App;
