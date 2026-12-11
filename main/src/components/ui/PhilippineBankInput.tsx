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
import { ChevronDown, Landmark } from 'lucide-react';

/** Common bank suggestions for Philippine SK financial forms. */
export const PHILIPPINE_BANK_OPTIONS = [
  'Asia United Bank (AUB)',
  'AllBank (A Thrift Bank), Inc.',
  'Bank of Commerce',
  'Bank of the Philippine Islands (BPI)',
  'BDO Unibank, Inc.',
  'China Banking Corporation (China Bank)',
  'China Bank Savings, Inc.',
  'CIMB Bank Philippines, Inc.',
  'City Savings Bank, Inc.',
  'Development Bank of the Philippines (DBP)',
  'East West Banking Corporation (EastWest)',
  'GoTyme Bank Corporation',
  'Land Bank of the Philippines (LANDBANK)',
  'Maybank Philippines, Inc.',
  'Maya Bank, Inc.',
  'Metropolitan Bank & Trust Company (Metrobank)',
  'Overseas Filipino Bank, Inc. (OFBank)',
  'Tonik Digital Bank, Inc.',
  'Union Digital Bank',
  'UNObank, Inc.',
  'Philippine Bank of Communications (PBCOM)',
  'Philippine Business Bank, Inc.',
  'Philippine National Bank (PNB)',
  'Philippine Savings Bank (PSBank)',
  'Philippine Veterans Bank',
  'Rizal Commercial Banking Corporation (RCBC)',
  'Security Bank Corporation',
  'Union Bank of the Philippines (UnionBank)',
] as const;

function makeChangeEvent(value: string): ChangeEvent<HTMLInputElement> {
  return {
    target: { value },
    currentTarget: { value },
  } as unknown as ChangeEvent<HTMLInputElement>;
}

/**
 * White-theme searchable bank picker. Focus shows all common Philippine banks;
 * typing filters suggestions. Any custom bank name remains valid.
 */
export function PhilippineBankInput({
  className = '',
  style,
  placeholder = 'Select a bank or type a bank name',
  onChange,
  onFocus,
  onBlur,
  onKeyDown,
  value,
  defaultValue,
  disabled,
  ...inputProps
}: InputHTMLAttributes<HTMLInputElement>) {
  const generatedId = useId().replace(/:/g, '');
  const listId = `skdesk-ph-bank-options-${generatedId}`;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(String(defaultValue ?? ''));
  const [isOpen, setIsOpen] = useState(false);
  const [isFiltering, setIsFiltering] = useState(false);
  const [searchText, setSearchText] = useState('');
  const currentValue = isControlled ? String(value ?? '') : internalValue;

  const sortedBanks = useMemo(
    () => PHILIPPINE_BANK_OPTIONS.slice().sort((a, b) => a.localeCompare(b)),
    []
  );
  const visibleBanks = useMemo(() => {
    const query = searchText.trim().toLocaleLowerCase();
    if (!isFiltering || !query) return sortedBanks;
    return sortedBanks.filter((bank) => bank.toLocaleLowerCase().includes(query));
  }, [sortedBanks, isFiltering, searchText]);

  useEffect(() => {
    const handleOutsidePointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointer);
    return () => document.removeEventListener('pointerdown', handleOutsidePointer);
  }, []);

  const chooseBank = (bank: string) => {
    if (!isControlled) setInternalValue(bank);
    onChange?.(makeChangeEvent(bank));
    setSearchText('');
    setIsFiltering(false);
    setIsOpen(false);
  };

  const handleFocus = (event: FocusEvent<HTMLInputElement>) => {
    onFocus?.(event);
    if (!disabled) {
      setSearchText('');
      setIsFiltering(false);
      setIsOpen(true);
    }
  };

  return (
    <div ref={rootRef} className="relative min-w-0 w-full">
      <input
        {...inputProps}
        type="text"
        value={currentValue}
        disabled={disabled}
        autoComplete="off"
        placeholder={placeholder}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={listId}
        onChange={(event) => {
          if (!isControlled) setInternalValue(event.currentTarget.value);
          setSearchText(event.currentTarget.value);
          setIsFiltering(true);
          setIsOpen(true);
          onChange?.(event);
        }}
        onFocus={handleFocus}
        onBlur={onBlur}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.key === 'Escape') setIsOpen(false);
          if (event.key === 'ArrowDown' && !isOpen) {
            setSearchText('');
            setIsFiltering(false);
            setIsOpen(true);
          }
          if (event.key === 'Enter' && isOpen && visibleBanks.length === 1) {
            event.preventDefault();
            chooseBank(visibleBanks[0]);
          }
        }}
        className={`${className} bg-white text-slate-900 [color-scheme:light] pr-9`}
        style={{ ...style, colorScheme: 'light', backgroundColor: '#ffffff', color: '#0f172a' }}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="Show Philippine bank suggestions"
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
          aria-label="Philippine bank suggestions"
          className="absolute left-0 right-0 top-full z-[140] mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 text-slate-800 shadow-xl skdesk-dropdown-panel"
          style={{ colorScheme: 'light', backgroundColor: '#ffffff', color: '#1e293b' }}
        >
          <div className="border-b border-slate-100 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Philippine Banks ({visibleBanks.length})
          </div>
          {visibleBanks.length > 0 ? visibleBanks.map((bank) => (
            <button
              key={bank}
              type="button"
              role="option"
              aria-selected={currentValue.trim().toLocaleLowerCase() === bank.toLocaleLowerCase()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => chooseBank(bank)}
              className="flex w-full items-center gap-2 bg-white text-slate-800 skdesk-dropdown-option w-full px-3 py-2 text-left text-xs hover:bg-sky-50 focus:bg-sky-50 focus:outline-none"
              style={{ color: '#1e293b' }}
            >
              <Landmark className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1 truncate">{bank}</span>
            </button>
          )) : (
            <p className="px-3 py-3 text-[11px] text-slate-500">
              No matching suggested bank. You can continue typing a custom bank name.
            </p>
          )}
          <p className="border-t border-slate-100 px-3 py-1.5 text-[10px] text-slate-500">
            Custom bank names are allowed.
          </p>
        </div>
      )}
    </div>
  );
}
