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
import { ChevronDown, Truck } from 'lucide-react';
import { useSkSystem, type SupplierProfile } from '../../hooks/useSkSystem';

export interface SupplierNameInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'list' | 'onChange'> {
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  onSupplierSelect?: (supplier: SupplierProfile) => void;
}

function normalizeSupplierName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function makeChangeEvent(value: string): ChangeEvent<HTMLInputElement> {
  return {
    target: { value },
    currentTarget: { value },
  } as unknown as ChangeEvent<HTMLInputElement>;
}

/**
 * White-theme searchable supplier picker backed by the shared Governance
 * Suppliers Directory. Focusing the field shows every registered supplier,
 * even when the field already has a selected value. Typing filters the list.
 * Free-text supplier/payee names remain supported.
 */
export function SupplierNameInput({
  onChange,
  onSupplierSelect,
  onFocus,
  onBlur,
  onKeyDown,
  className = '',
  style,
  value,
  defaultValue,
  disabled,
  placeholder = 'Select a registered supplier or type a name',
  ...inputProps
}: SupplierNameInputProps) {
  const { suppliers } = useSkSystem();
  const generatedId = useId().replace(/:/g, '');
  const listId = `skdesk-supplier-options-${generatedId}`;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(String(defaultValue ?? ''));
  const [isOpen, setIsOpen] = useState(false);
  const [isFiltering, setIsFiltering] = useState(false);
  const [searchText, setSearchText] = useState('');

  const currentValue = isControlled ? String(value ?? '') : internalValue;
  const sortedSuppliers = useMemo(() => {
    const unique = new Map<string, SupplierProfile>();
    suppliers.forEach((supplier) => {
      const key = normalizeSupplierName(supplier.supplierName);
      if (key && !unique.has(key)) unique.set(key, supplier);
    });
    return Array.from(unique.values()).sort((a, b) =>
      a.supplierName.localeCompare(b.supplierName)
    );
  }, [suppliers]);

  const visibleSuppliers = useMemo(() => {
    const query = searchText.trim().toLocaleLowerCase();
    if (!isFiltering || !query) return sortedSuppliers;
    return sortedSuppliers.filter((supplier) =>
      [supplier.supplierName, supplier.dealer, supplier.address, supplier.tin]
        .filter(Boolean)
        .some((part) => String(part).toLocaleLowerCase().includes(query))
    );
  }, [sortedSuppliers, isFiltering, searchText]);

  useEffect(() => {
    const handleOutsidePointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointer);
    return () => document.removeEventListener('pointerdown', handleOutsidePointer);
  }, []);

  const emitValue = (nextValue: string) => {
    if (!isControlled) setInternalValue(nextValue);
    onChange?.(makeChangeEvent(nextValue));
  };

  const findExactSupplier = (name: string) => sortedSuppliers.find(
    (supplier) => normalizeSupplierName(supplier.supplierName) === normalizeSupplierName(name)
  );

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextValue = event.currentTarget.value;
    if (!isControlled) setInternalValue(nextValue);
    setSearchText(nextValue);
    setIsFiltering(true);
    setIsOpen(true);
    onChange?.(event);
    const match = findExactSupplier(nextValue);
    if (match) onSupplierSelect?.(match);
  };

  const handleFocus = (event: FocusEvent<HTMLInputElement>) => {
    onFocus?.(event);
    if (!disabled) {
      // Do not filter by the pre-filled value; show the full directory first.
      setSearchText('');
      setIsFiltering(false);
      setIsOpen(true);
    }
  };

  const selectSupplier = (supplier: SupplierProfile) => {
    emitValue(supplier.supplierName);
    onSupplierSelect?.(supplier);
    setSearchText('');
    setIsFiltering(false);
    setIsOpen(false);
  };

  const openAllSuppliers = () => {
    if (disabled) return;
    setSearchText('');
    setIsFiltering(false);
    setIsOpen((open) => !open);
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
        onChange={handleChange}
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
          if (event.key === 'Enter' && isOpen && visibleSuppliers.length === 1) {
            event.preventDefault();
            selectSupplier(visibleSuppliers[0]);
          }
        }}
        className={`${className} bg-white text-slate-900 [color-scheme:light] pr-9`}
        style={{ ...style, colorScheme: 'light', backgroundColor: '#ffffff', color: '#0f172a' }}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="Show all registered suppliers"
        aria-expanded={isOpen}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={openAllSuppliers}
        className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-r-md bg-white text-slate-400 hover:bg-slate-50 hover:text-sky-700 disabled:cursor-not-allowed disabled:opacity-50"
        style={{ colorScheme: 'light', backgroundColor: '#ffffff' }}
      >
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && !disabled && (
        <div
          id={listId}
          role="listbox"
          aria-label="Registered suppliers"
          className="absolute left-0 right-0 top-full z-[140] mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 text-slate-800 shadow-xl skdesk-dropdown-panel"
          style={{ colorScheme: 'light', backgroundColor: '#ffffff', color: '#1e293b' }}
        >
          <div className="border-b border-slate-100 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Registered Suppliers ({visibleSuppliers.length})
          </div>
          {visibleSuppliers.length > 0 ? visibleSuppliers.map((supplier) => (
            <button
              key={supplier.id}
              type="button"
              role="option"
              aria-selected={normalizeSupplierName(currentValue) === normalizeSupplierName(supplier.supplierName)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectSupplier(supplier)}
              className="flex w-full items-start gap-2 bg-white text-slate-800 skdesk-dropdown-option w-full px-3 py-2 text-left hover:bg-sky-50 focus:bg-sky-50 focus:outline-none"
              style={{ color: '#1e293b' }}
            >
              <Truck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-slate-800">{supplier.supplierName}</span>
                <span className="mt-0.5 block truncate text-[10px] text-slate-500">
                  {[supplier.dealer, supplier.address].filter(Boolean).join(' · ') || 'Registered supplier'}
                </span>
              </span>
            </button>
          )) : (
            <p className="px-3 py-3 text-[11px] text-slate-500">
              {sortedSuppliers.length === 0
                ? 'No suppliers have been registered yet.'
                : 'No supplier matches your search. You can continue typing a custom name.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
