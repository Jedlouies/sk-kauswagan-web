import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { supabase } from '../lib/supabaseConnection';

export interface SkHeaderCitation {
  republic: string;
  city: string;
  skUnit: string;
  subLabel: string;
  province: string;
}

export interface BarangayCouncilInfo {
  punongBarangay: string;
  barangaySecretary: string;
  barangayTreasurer: string;
  barangayKagawads: [string, string, string, string, string, string, string];
}

export interface SkCommitteeConfig {
  requestedBy: string;
  requestedRole: string;
  approvedBy: string;
  approvedRole: string;
  bacChair: string;
  bacViceChair: string;
  bacSecretariat: string;
  bacMembers: [string, string, string, string, string];
  skTreasurer: string;
  skSecretary: string;
  inspectionOfficer: string;
  budgetOfficer: string;
}

export interface SupplierProfile {
  id: string;
  supplierName: string;
  dealer: string;
  address: string;
  tin?: string;
}

export interface PrLineItem {
  id: string;
  itemNo: string;
  qty: number;
  unit: string;
  description: string;
  unitCost: number;
}

export interface SavedPurchaseRequest {
  prNo: string;
  date: string;
  purpose: string;
  items: PrLineItem[];
}

export const DEFAULT_HEADER_CITATION: SkHeaderCitation = {
  republic: 'Republic of the Philippines',
  city: 'City of Cagayan de Oro',
  skUnit: 'Sangguniang Kabataan',
  subLabel: 'Kauswagan, Cagayan de Oro City',
  province: 'Misamis Oriental',
};

export const DEFAULT_BARANGAY_COUNCIL_INFO: BarangayCouncilInfo = {
  punongBarangay: 'HON. LEONARD JAN U. LIM',
  barangaySecretary: 'ANDREW ILLINOIS N. CATALBAS, RN',
  barangayTreasurer: 'JESSIE S. GACUS',
  barangayKagawads: [
    'HON. ROGER ABADAY JR.',
    'HON. CARLITOS PACANA',
    'HON. KIRBY CAHOY',
    'HON. ENGR. PEDRO BALITE, PhD',
    'HON. AMOR NAGUITA',
    'HON. ODIN BEJA',
    'HON. FLORO ANTIQUINA',
  ],
};

export const DEFAULT_COMMITTEE_CONFIG: SkCommitteeConfig = {
  // Official names are resolved from active public.profiles records.
  // These values intentionally remain blank until an account is registered
  // with the matching position in the Profiles module.
  requestedBy: '',
  requestedRole: 'SK Requesting Officer',
  approvedBy: '',
  approvedRole: 'SK Chairperson',
  bacChair: '',
  bacViceChair: '',
  bacSecretariat: '',
  bacMembers: ['', '', '', '', ''],
  skTreasurer: '',
  skSecretary: '',
  inspectionOfficer: '',
  budgetOfficer: '',
};

export const DEFAULT_SUPPLIERS: SupplierProfile[] = [
  {
    id: 'sup-1',
    supplierName: "Selwyn's Catering Services",
    dealer: 'Selwyn M. Cruz',
    address: 'D-4 Puntod, Cagayan de Oro City',
    tin: '648-297-215-00000',
  },
  {
    id: 'sup-2',
    supplierName: 'Kauswagan General Merchandise',
    dealer: 'Marites L. Santos',
    address: 'Zone 3, Kauswagan, Cagayan de Oro City',
    tin: '412-883-109-00000',
  },
  {
    id: 'sup-3',
    supplierName: 'CDO Office & School Supply Hub',
    dealer: 'Roberto V. Reyes',
    address: 'JR Borja St., Cagayan de Oro City',
    tin: '295-714-620-00000',
  },
];

export const INITIAL_SAVED_PRS: SavedPurchaseRequest[] = [
  {
    prNo: '2026-11-001',
    date: 'Nov. 23, 2026',
    purpose: 'Youth Leadership & Skills Workshop',
    items: [
      {
        id: 'seed-1',
        itemNo: '1',
        qty: 100,
        unit: 'Pax',
        description: 'Packed Meals (Lunch & AM/PM Snacks)',
        unitCost: 150,
      },
      {
        id: 'seed-2',
        itemNo: '2',
        qty: 100,
        unit: 'Kit',
        description: 'Workshop Notebook & Ballpen Kit',
        unitCost: 65,
      },
    ],
  },
];

export function formatPeso(n: number): string {
  return (Number.isFinite(n) ? n : 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatWholePeso(n: number): string {
  return (Number.isFinite(n) ? n : 0).toLocaleString('en-PH');
}

export function validatePrRules(
  prNo: string,
  purpose: string,
  items: PrLineItem[]
): string[] {
  const errors: string[] = [];
  if (!/^\d{4}-\d{2}-\d{3,}$/.test(prNo.trim())) {
    errors.push('P.R No. must follow YYYY-MM-NNN format (e.g., 2026-11-001).');
  }
  if (!purpose.trim()) {
    errors.push('Purpose is required under SK requisition rules.');
  }
  const activeItems = items.filter(
    (i) => i.description.trim() || i.qty > 0 || i.unitCost > 0
  );
  if (activeItems.length === 0) {
    errors.push('At least one requisition item is required.');
  }
  items.forEach((item, idx) => {
    const hasAnyInput =
      item.description.trim() !== '' || item.qty > 0 || item.unitCost > 0;
    if (hasAnyInput) {
      if (!item.description.trim()) {
        errors.push(`Row #${idx + 1}: Item description is required.`);
      }
      if (!item.unit.trim()) {
        errors.push(`Row #${idx + 1}: Unit (e.g., Pax, Pcs, Box) is required.`);
      }
      if (item.qty <= 0) {
        errors.push(`Row #${idx + 1}: Quantity must be greater than 0.`);
      }
      if (item.unitCost < 0) {
        errors.push(`Row #${idx + 1}: Estimated unit cost cannot be negative.`);
      }
    }
  });
  return errors;
}

export function validateBudgetRules(
  title: string,
  dateText: string,
  lines: { item: string; quantity: string; amount: number }[]
): string[] {
  const errors: string[] = [];
  if (!title.trim()) {
    errors.push('Program Design Title is required under SK budgeting rules.');
  }
  if (!dateText.trim()) {
    errors.push('Program Date is required.');
  }
  const validLines = lines.filter((l) => l.item.trim() !== '');
  if (validLines.length === 0) {
    errors.push('At least one Line Item Budget entry is required.');
  }
  validLines.forEach((l, idx) => {
    if (!l.quantity.trim()) {
      errors.push(`Line #${idx + 1} (${l.item}): Quantity is required.`);
    }
    if ((Number(l.amount) || 0) <= 0) {
      errors.push(`Line #${idx + 1} (${l.item}): Unit amount must be > 0.`);
    }
  });
  return errors;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
];
const TEENS = [
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function chunkToWords(num: number): string {
  let str = '';
  if (num >= 100) {
    str += `${ONES[Math.floor(num / 100)]} Hundred `;
    num %= 100;
  }
  if (num >= 10 && num <= 19) {
    str += `${TEENS[num - 10]} `;
  } else if (num >= 20) {
    str += `${TENS[Math.floor(num / 10)]} `;
    num %= 10;
  }
  if (num >= 1 && num <= 9) {
    str += `${ONES[num]} `;
  }
  return str.trim();
}

export function numberToPesoWords(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) {
    return 'Zero Pesos Only';
  }
  const rounded = Math.round(amount * 100) / 100;
  let whole = Math.floor(rounded);
  const centavos = Math.round((rounded - whole) * 100);

  const scales = ['', 'Thousand', 'Million', 'Billion'];
  const parts: string[] = [];
  let scaleIdx = 0;

  while (whole > 0 && scaleIdx < scales.length) {
    const chunk = whole % 1000;
    if (chunk > 0) {
      const words = chunkToWords(chunk);
      parts.unshift(scales[scaleIdx] ? `${words} ${scales[scaleIdx]}` : words);
    }
    whole = Math.floor(whole / 1000);
    scaleIdx += 1;
  }

  const pesoPart = `${parts.join(' ')} ${
    Math.floor(rounded) === 1 ? 'Peso' : 'Pesos'
  }`;

  if (centavos > 0) {
    return `${pesoPart} and ${centavos}/100 Only`;
  }
  return `${pesoPart} Only`;
}

export interface SkOfficialOption {
  label: string;
  name: string;
  role: string;
}

interface SkSystemContextValue {
  headerCitation: SkHeaderCitation;
  setHeaderCitation: React.Dispatch<React.SetStateAction<SkHeaderCitation>>;
  barangayCouncilInfo: BarangayCouncilInfo;
  setBarangayCouncilInfo: React.Dispatch<
    React.SetStateAction<BarangayCouncilInfo>
  >;
  committee: SkCommitteeConfig;
  setCommittee: React.Dispatch<React.SetStateAction<SkCommitteeConfig>>;
  skOfficialsOptions: SkOfficialOption[];
  committeeAssignmentsStatus: 'loading' | 'ready' | 'error';
  suppliers: SupplierProfile[];
  addSupplier: (sup: Omit<SupplierProfile, 'id'>) => void;
  removeSupplier: (id: string) => void;
  savedPrs: SavedPurchaseRequest[];
  upsertSavedPr: (pr: SavedPurchaseRequest) => void;
  resetDefaults: () => void;
}

const STORAGE_KEY = 'kauswagan_sk_system_v3';
const SkSystemContext = createContext<SkSystemContextValue | null>(null);

// Shared short-lived cache: document output previews mount a lightweight
// second provider root and should reuse the active app's resolved officials.
let cachedProfileCommittee: SkCommitteeConfig | null = null;
let cachedProfileCommitteeAt = 0;
let pendingProfileCommitteeRequest: Promise<SkCommitteeConfig> | null = null;
const PROFILE_COMMITTEE_CACHE_MS = 5 * 60 * 1000;

function loadStorageSection<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed[key] !== undefined) {
        return parsed[key] as T;
      }
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}


interface RegisteredSkProfile {
  id: string;
  full_name: string;
  position?: string | null;
  committee?: string | null;
}

function normalizeOfficialRole(value: string | null | undefined): string {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function profileHasPosition(profile: RegisteredSkProfile, positions: string[]): boolean {
  const actual = normalizeOfficialRole(profile.position);
  return positions.some((position) => actual === normalizeOfficialRole(position));
}

function isBacMember(profile: RegisteredSkProfile): boolean {
  if (profileHasPosition(profile, ['SK BAC Member'])) return true;
  const isKagawad = profileHasPosition(profile, ['SK Kagawad']);
  const committee = normalizeOfficialRole(profile.committee);
  return isKagawad && (committee.includes('bac') || committee.includes('bidsandawards'));
}

function resolveUniqueOfficial(
  profiles: RegisteredSkProfile[],
  positions: string[]
): string {
  const matches = profiles.filter((profile) => profileHasPosition(profile, positions));
  // Do not guess when two active accounts use the same single-seat position.
  return matches.length === 1 ? String(matches[0].full_name).trim() : '';
}

function buildCommitteeFromProfiles(profiles: RegisteredSkProfile[]): SkCommitteeConfig {
  const bacMembers = profiles
    .filter(isBacMember)
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
    .slice(0, 5)
    .map((profile) => String(profile.full_name).trim());

  const paddedMembers = [...bacMembers, '', '', '', '', ''].slice(0, 5) as SkCommitteeConfig['bacMembers'];
  return {
    requestedBy: resolveUniqueOfficial(profiles, ['SK Requesting Officer']),
    requestedRole: 'SK Requesting Officer',
    approvedBy: resolveUniqueOfficial(profiles, ['SK Chairperson']),
    approvedRole: 'SK Chairperson',
    bacChair: resolveUniqueOfficial(profiles, ['SK BAC Chairperson', 'Bids and Awards Committee Chair (BAC)']),
    bacViceChair: resolveUniqueOfficial(profiles, ['SK BAC Vice-Chairperson', 'Bids and Awards Committee Vice Chair (BAC)']),
    // SK Secretary is the single source of truth for Minutes of Meeting.
    // Keep the old profile position as a fallback so existing records still work.
    bacSecretariat: resolveUniqueOfficial(profiles, ['SK Secretary', 'Secretary', 'SK BAC Secretariat']),
    bacMembers: paddedMembers,
    skTreasurer: resolveUniqueOfficial(profiles, ['SK Treasurer']),
    skSecretary: resolveUniqueOfficial(profiles, ['SK Secretary', 'Secretary', 'SK BAC Secretariat']),
    inspectionOfficer: resolveUniqueOfficial(profiles, ['SK Inspection Officer', 'Inspection and Appraisal Committee Chair']),
    budgetOfficer: resolveUniqueOfficial(profiles, ['Budget Monitoring Officer']),
  };
}

function sameCommittee(a: SkCommitteeConfig, b: SkCommitteeConfig): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function SkSystemProvider({ children, enableRealtime = true }: { children: ReactNode; enableRealtime?: boolean }) {
  const [headerCitation, setHeaderCitation] = useState<SkHeaderCitation>(() =>
    loadStorageSection('headerCitation', DEFAULT_HEADER_CITATION)
  );

  const [barangayCouncilInfo, setBarangayCouncilInfo] =
    useState<BarangayCouncilInfo>(() =>
      loadStorageSection('barangayCouncilInfo', DEFAULT_BARANGAY_COUNCIL_INFO)
    );

  const [committeeAssignmentsStatus, setCommitteeAssignmentsStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const [committee, setCommittee] = useState<SkCommitteeConfig>(() => ({
    // Ignore legacy localStorage names; positions in active Profiles are now
    // the sole source of truth for committee assignments.
    ...DEFAULT_COMMITTEE_CONFIG,
  }));

  const [suppliers, setSuppliers] = useState<SupplierProfile[]>(() => {
    const saved = loadStorageSection<SupplierProfile[] | null>(
      'suppliers',
      null
    );
    return Array.isArray(saved) ? saved : DEFAULT_SUPPLIERS;
  });

  const [savedPrs, setSavedPrs] = useState<SavedPurchaseRequest[]>(() => {
    const saved = loadStorageSection<SavedPurchaseRequest[] | null>(
      'savedPrs',
      null
    );
    return Array.isArray(saved) ? saved : INITIAL_SAVED_PRS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          headerCitation,
          barangayCouncilInfo,
          committee,
          suppliers,
          savedPrs,
        })
      );
    } catch {
      // ignore storage errors
    }
  }, [headerCitation, barangayCouncilInfo, committee, suppliers, savedPrs]);

  // The Profiles module is the source of truth for official assignments.
  // Active account creation, position changes, or deactivation refreshes the
  // committee values used by every document module without retyping names.
  useEffect(() => {
    let active = true;

    const hasFreshCachedCommittee =
      Boolean(cachedProfileCommittee) &&
      Date.now() - cachedProfileCommitteeAt < PROFILE_COMMITTEE_CACHE_MS;

    if (hasFreshCachedCommittee && cachedProfileCommittee) {
      setCommittee(cachedProfileCommittee);
      setCommitteeAssignmentsStatus('ready');
    }

    const syncRegisteredOfficials = async () => {
      try {
        // React StrictMode mounts effects twice in development. Share one
        // in-flight RPC so those mounts do not issue duplicate profile queries.
        if (!pendingProfileCommitteeRequest) {
          pendingProfileCommitteeRequest = (async () => {
            const { data, error } = await (supabase as any).rpc('skdesk_list_signatory_profiles');
            if (error) throw error;
            return buildCommitteeFromProfiles((data ?? []) as RegisteredSkProfile[]);
          })().finally(() => {
            pendingProfileCommitteeRequest = null;
          });
        }

        const nextCommittee = await pendingProfileCommitteeRequest;
        if (!active) return;

        cachedProfileCommittee = nextCommittee;
        cachedProfileCommitteeAt = Date.now();
        setCommittee((previous) => sameCommittee(previous, nextCommittee) ? previous : nextCommittee);
        setCommitteeAssignmentsStatus('ready');
      } catch (error) {
        console.warn('Could not synchronize SK committee assignments from profiles.', error);
        if (active) setCommitteeAssignmentsStatus('error');
      }
    };

    if (!hasFreshCachedCommittee) {
      void syncRegisteredOfficials();
    }

    // Isolated preview/output roots must not subscribe to the same named
    // realtime channel as the application's primary provider. A channel
    // cannot accept more postgres_changes handlers after subscribe().
    if (!enableRealtime) {
      return () => {
        active = false;
      };
    }

    // Each mounted primary provider gets its own topic. React StrictMode and
    // rapid remounts can overlap cleanup with the next effect setup; reusing
    // one static topic can return a channel which has already been subscribed.
    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      const topic = `skdesk-official-assignment-sync-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      channel = supabase
        .channel(topic)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => {
          void syncRegisteredOfficials();
        })
        .subscribe();
    } catch (error) {
      console.error('Could not start the SK official assignment realtime listener:', error);
    }

    const handleWindowFocus = () => void syncRegisteredOfficials();
    const handleProfilesUpdated = () => void syncRegisteredOfficials();
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('skdesk:profiles-updated', handleProfilesUpdated);

    return () => {
      active = false;
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('skdesk:profiles-updated', handleProfilesUpdated);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [enableRealtime]);

  // SK-only options for "Prepared by" / SK signatories (deduplicated by official name)
  const rawSkOptions: SkOfficialOption[] = [
    {
      label: `${committee.approvedBy} — SK Chairperson`,
      name: committee.approvedBy,
      role: 'SK Chairperson',
    },
    {
      label: `${committee.requestedBy} — ${committee.requestedRole}`,
      name: committee.requestedBy,
      role: committee.requestedRole,
    },
    {
      label: `${committee.skTreasurer} — SK Treasurer`,
      name: committee.skTreasurer,
      role: 'SK Treasurer',
    },
    ...(committee.skSecretary?.trim()
      ? [{
          label: `${committee.skSecretary} — SK Secretary`,
          name: committee.skSecretary,
          role: 'SK Secretary',
        }]
      : []),
    {
      label: `${committee.bacChair} — SK BAC Chairperson`,
      name: committee.bacChair,
      role: 'SK BAC Chairperson',
    },
    {
      label: `${committee.bacViceChair} — SK BAC Vice-Chairperson`,
      name: committee.bacViceChair,
      role: 'SK BAC Vice-Chairperson',
    },
    {
      label: `${committee.inspectionOfficer} — SK Inspection Officer`,
      name: committee.inspectionOfficer,
      role: 'SK Inspection Officer',
    },
    {
      label: `${committee.budgetOfficer} — Budget Monitoring Officer`,
      name: committee.budgetOfficer,
      role: 'Budget Monitoring Officer',
    },
    ...committee.bacMembers.map((member) => ({
      label: `${member} — SK Kagawad / BAC Member`,
      name: member,
      role: 'SK Kagawad',
    })),
  ];

  const seenNames = new Set<string>();
  const skOfficialsOptions: SkOfficialOption[] = rawSkOptions.filter((opt) => {
    const normalized = opt.name.trim().toUpperCase();
    if (!normalized || seenNames.has(normalized)) return false;
    seenNames.add(normalized);
    return true;
  });

  const addSupplier = (sup: Omit<SupplierProfile, 'id'>) => {
    setSuppliers((prev) => [
      ...prev,
      { ...sup, id: `sup-${crypto.randomUUID()}` },
    ]);
  };

  const removeSupplier = (id: string) => {
    setSuppliers((prev) => prev.filter((s) => s.id !== id));
  };

  const upsertSavedPr = (pr: SavedPurchaseRequest) => {
    setSavedPrs((prev) => {
      const exists = prev.some((p) => p.prNo === pr.prNo);
      if (exists) {
        return prev.map((p) => (p.prNo === pr.prNo ? pr : p));
      }
      return [pr, ...prev];
    });
  };

  const resetDefaults = () => {
    setHeaderCitation(DEFAULT_HEADER_CITATION);
    setBarangayCouncilInfo(DEFAULT_BARANGAY_COUNCIL_INFO);
    // Committee assignments are profile-derived and are not reset here.
    setSuppliers(DEFAULT_SUPPLIERS);
    setSavedPrs(INITIAL_SAVED_PRS);
  };

  return (
    <SkSystemContext.Provider
      value={{
        headerCitation,
        setHeaderCitation,
        barangayCouncilInfo,
        setBarangayCouncilInfo,
        committee,
        setCommittee,
        skOfficialsOptions,
        committeeAssignmentsStatus,
        suppliers,
        addSupplier,
        removeSupplier,
        savedPrs,
        upsertSavedPr,
        resetDefaults,
      }}
    >
      {children}
    </SkSystemContext.Provider>
  );
}

export function useOptionalSkSystem() {
  return useContext(SkSystemContext);
}

export function useSkSystem() {
  const ctx = useOptionalSkSystem();
  if (!ctx) {
    throw new Error('useSkSystem must be used inside <SkSystemProvider>');
  }
  return ctx;
}