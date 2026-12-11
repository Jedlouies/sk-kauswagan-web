import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type InputHTMLAttributes,
} from 'react';
import { ChevronDown, UserRound } from 'lucide-react';
import { supabase } from '../../lib/supabaseConnection';
import { StandardFormInput } from './StandardFormField';

interface SignatoryProfileOption {
  id: string;
  full_name: string;
  position?: string | null;
  committee?: string | null;
}

export interface SignatoryNameInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'list'> {
  /** @deprecated Suggestions now come only from active registered profiles. */
  options?: string[];
  /** Preferred role names are sorted before other registered officials. */
  preferredRoles?: string[];
  suggestionNames?: string[];
  onSelectProfile?: (profile: SignatoryProfileOption) => void;
}

let cachedProfiles: SignatoryProfileOption[] = [];
let profilesLoadedAt = 0;
let pendingProfilesRequest: Promise<SignatoryProfileOption[]> | null = null;
const PROFILE_CACHE_MS = 60 * 1000;

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function normalizeRole(value: string): string {
  return value.toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
}

async function loadActiveProfiles(force = false): Promise<SignatoryProfileOption[]> {
  if (!force && profilesLoadedAt && Date.now() - profilesLoadedAt < PROFILE_CACHE_MS) {
    return cachedProfiles;
  }

  if (!pendingProfilesRequest) {
    pendingProfilesRequest = (async () => {
      const { data, error } = await (supabase as any).rpc('skdesk_list_signatory_profiles');
      if (error) throw error;

      cachedProfiles = ((data ?? []) as SignatoryProfileOption[])
        .filter((row) => row?.id && row?.full_name?.trim())
        .map((row) => ({
          id: String(row.id),
          full_name: String(row.full_name).trim(),
          position: row.position ? String(row.position).trim() : null,
          committee: row.committee ? String(row.committee).trim() : null,
        }));
      profilesLoadedAt = Date.now();
      return cachedProfiles;
    })().finally(() => {
      pendingProfilesRequest = null;
    });
  }

  return pendingProfilesRequest;
}

/**
 * Typeable official-name field. Suggestions intentionally come only from
 * active public.profiles accounts. Legacy `options` props are accepted for
 * compatibility but are not displayed, so unregistered names are never
 * suggested as notification recipients.
 */
export function SignatoryNameInput({
  options: _legacyOptions = [],
  preferredRoles = [],
  suggestionNames,
  onSelectProfile,
  className = '',
  onChange,
  onFocus,
  onBlur,
  onKeyDown,
  value,
  disabled,
  placeholder = 'Type or select a registered SK official',
  ...inputProps
}: SignatoryNameInputProps) {
  const generatedId = useId().replace(/:/g, '');
  const listId = `sk-signatory-options-${generatedId}`;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [profiles, setProfiles] = useState<SignatoryProfileOption[]>(cachedProfiles);
  const [isOpen, setIsOpen] = useState(false);
  const [isFiltering, setIsFiltering] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = (force = false) => {
      void loadActiveProfiles(force)
        .then((rows) => {
          if (active) {
            setProfiles(rows);
            setLoadFailed(false);
          }
        })
        .catch((error) => {
          console.warn('Could not load active SK profiles for signatory suggestions.', error);
          if (active) setLoadFailed(true);
        });
    };

    refresh();
    const onWindowFocus = () => refresh(true);
    const onProfilesUpdated = () => refresh(true);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('skdesk:profiles-updated', onProfilesUpdated);
    return () => {
      active = false;
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('skdesk:profiles-updated', onProfilesUpdated);
    };
  }, []);

  useEffect(() => {
    const handleOutsidePointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointer);
    return () => document.removeEventListener('pointerdown', handleOutsidePointer);
  }, []);

  const sortedProfiles = useMemo(() => {
    const sourceProfiles: SignatoryProfileOption[] = suggestionNames
      ? suggestionNames.map((full_name, index) => ({ id: `provided-${index}`, full_name }))
      : profiles;
    const preferred = new Set(preferredRoles.map(normalizeRole));
    return sourceProfiles.slice().sort((a, b) => {
      const aPreferred = preferred.has(normalizeRole(a.position ?? ''));
      const bPreferred = preferred.has(normalizeRole(b.position ?? ''));
      if (aPreferred !== bPreferred) return aPreferred ? -1 : 1;
      return a.full_name.localeCompare(b.full_name);
    });
  }, [profiles, preferredRoles, suggestionNames]);
  void _legacyOptions;

  const visibleProfiles = useMemo(() => {
    const query = searchText.trim().toLocaleLowerCase();
    if (!isFiltering || !query) return sortedProfiles;
    return sortedProfiles.filter((profile) =>
      profile.full_name.toLocaleLowerCase().includes(query) ||
      String(profile.position ?? '').toLocaleLowerCase().includes(query) ||
      String(profile.committee ?? '').toLocaleLowerCase().includes(query)
    );
  }, [sortedProfiles, isFiltering, searchText]);

  const emitValueChange = (nextValue: string) => {
    const syntheticEvent = {
      target: { value: nextValue },
      currentTarget: { value: nextValue },
    } as unknown as ChangeEvent<HTMLInputElement>;
    onChange?.(syntheticEvent);
  };

  const handleFocus = (event: FocusEvent<HTMLInputElement>) => {
    onFocus?.(event);
    if (!disabled) {
      // The existing selected name must not hide the rest of the official list.
      setSearchText('');
      setIsFiltering(false);
      setIsOpen(true);
    }
  };

  const handleInputBlur = (event: FocusEvent<HTMLInputElement>) => {
    onBlur?.(event);
    const exactMatch = sortedProfiles.find((profile) => normalize(profile.full_name) === normalize(event.currentTarget.value));
    if (exactMatch && event.currentTarget.value !== exactMatch.full_name) emitValueChange(exactMatch.full_name);
  };

  const selectName = (name: string) => {
    const selectedProfile = sortedProfiles.find((profile) => normalize(profile.full_name) === normalize(name));
    if (selectedProfile) onSelectProfile?.(selectedProfile);
    emitValueChange(name);
    setIsOpen(false);
  };

  return (
    <div ref={rootRef} className="relative w-full">
      <StandardFormInput
        {...inputProps}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={listId}
        onChange={(event) => {
          onChange?.(event);
          setSearchText(event.currentTarget.value);
          setIsFiltering(true);
          if (!disabled) setIsOpen(true);
        }}
        onFocus={handleFocus}
        onBlur={handleInputBlur}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.key === 'Escape') setIsOpen(false);
          if (event.key === 'ArrowDown' && !isOpen) {
            setSearchText('');
            setIsFiltering(false);
            setIsOpen(true);
          }
          if (event.key === 'Enter' && isOpen && visibleProfiles.length === 1) {
            event.preventDefault();
            selectName(visibleProfiles[0].full_name);
          }
        }}
        className={`${className} bg-white text-slate-900 [color-scheme:light] pr-9`}
        style={{ colorScheme: 'light', backgroundColor: '#ffffff', color: '#0f172a' }}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="Show registered SK officials"
        aria-expanded={isOpen}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          setSearchText('');
          setIsFiltering(false);
          setIsOpen((open) => !open);
        }}
        className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-r-md bg-white text-slate-400 hover:bg-slate-50 hover:text-sky-700 disabled:cursor-not-allowed disabled:opacity-50"
        style={{ colorScheme: 'light', backgroundColor: '#ffffff' }}
      >
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      {isOpen && !disabled && (
        <div
          id={listId}
          role="listbox"
          aria-label="Registered active SK officials"
          className="absolute left-0 right-0 top-full z-[140] mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 text-slate-800 shadow-xl skdesk-dropdown-panel"
          style={{ colorScheme: 'light', backgroundColor: '#ffffff', color: '#1e293b' }}
        >
          {visibleProfiles.length > 0 ? visibleProfiles.map((profile) => (
            <button
              key={profile.id}
              type="button"
              role="option"
              aria-selected={normalize(String(value ?? '')) === normalize(profile.full_name)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectName(profile.full_name)}
              className={`flex w-full items-center gap-2 bg-white text-slate-800 skdesk-dropdown-option w-full px-3 py-2 text-left text-xs hover:bg-sky-50 focus:bg-sky-50 focus:outline-none ${normalize(String(value ?? '')) === normalize(profile.full_name) ? 'font-semibold text-sky-900' : 'text-slate-700'}`}
              style={{ color: '#1e293b' }}
            >
              <UserRound className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{profile.full_name}</span>
                {profile.position && (
                  <span className="block truncate text-[10px] font-normal text-slate-500">
                    {profile.position}
                  </span>
                )}
              </span>
            </button>
          )) : (
            <p className="px-3 py-2 text-[11px] text-slate-500">
              {loadFailed
                ? 'Registered officials could not be loaded. Check the Supabase connection and signatory RPC.'
                : 'No registered official found. You may continue typing a name.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
