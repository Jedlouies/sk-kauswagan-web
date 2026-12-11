interface TabOption<T extends string> {
  key: T;
  label: string;
}

interface PageTabsProps<T extends string> {
  tabs: TabOption<T>[];
  activeTab: T | null;
  onChange: (tab: T) => void;
  trailingAction?: { label: string; active?: boolean; onClick: () => void };
}

export function PageTabs<T extends string>({
  tabs,
  activeTab,
  onChange,
  trailingAction,
}: PageTabsProps<T>) {
  return (
    <div className="sk-page-tabs no-print flex flex-wrap gap-1.5 border-b border-slate-200 pb-3" role="tablist">
      {tabs.map((tab) => {
        const isActive = tab.key === activeTab;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={isActive}
            data-active={isActive ? 'true' : 'false'}
            onClick={() => onChange(tab.key)}
            className={`sk-page-tab relative rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              isActive
                ? 'bg-sky-700 border-sky-700 text-white shadow-2xs'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
      {trailingAction && (
        <button
          type="button"
          onClick={trailingAction.onClick}
          aria-pressed={Boolean(trailingAction.active)}
          className={`sk-page-tab relative rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${trailingAction.active ? 'bg-sky-700 border-sky-700 text-white shadow-2xs' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'}`}
        >
          {trailingAction.label}
        </button>
      )}
    </div>
  );
}
