import { useState, type ReactNode } from 'react';
import { PageTabs } from '../ui/PageTabs';
import { PrintLayout } from './PrintLayout';

export interface ModuleTab<T extends string> {
  key: T;
  label: string;
  description: string;
  renderInputs?: () => ReactNode;
  renderPreview?: () => ReactNode;
  render?: () => ReactNode;
}

interface ModuleWorkspaceProps<T extends string> {
  tabs: ModuleTab<T>[];
}

export function ModuleWorkspace<T extends string>({
  tabs,
}: ModuleWorkspaceProps<T>) {
  const [activeTab, setActiveTab] = useState<T>(tabs[0].key);

  const currentTab = tabs.find((t) => t.key === activeTab) ?? tabs[0];

  const hasSplitView = Boolean(currentTab.renderInputs || currentTab.renderPreview);

  return (
    <div className="space-y-4">
      <PageTabs
        tabs={tabs.map(({ key, label }) => ({ key, label }))}
        activeTab={activeTab}
        onChange={setActiveTab}
      />

      {hasSplitView ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left Panel: Form Inputs & Controls */}
          <div className="no-print lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
            <div className="border-b border-slate-200 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {currentTab.label} — Inputs
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                {currentTab.description}
              </p>
            </div>

            {currentTab.renderInputs ? (
              currentTab.renderInputs()
            ) : (
              <p className="text-xs text-slate-500">
                Input fields for {currentTab.label} will appear here.
              </p>
            )}
          </div>

          {/* Right Panel: Live Document Preview */}
          <div className="lg:col-span-7">
            <PrintLayout
              title={`${currentTab.label} — Live Preview`}
              subtitle="Updates live as you edit inputs"
            >
              {currentTab.renderPreview ? (
                currentTab.renderPreview()
              ) : (
                <div className="py-8 text-center text-xs text-slate-500">
                  Live preview for {currentTab.label}.
                </div>
              )}
            </PrintLayout>
          </div>
        </div>
      ) : (
        <PrintLayout title={currentTab.label} subtitle={currentTab.description}>
          {currentTab.render ? (
            currentTab.render()
          ) : (
            <div className="py-8 text-center">
              <p className="text-sm font-semibold text-slate-900">
                {currentTab.label}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {currentTab.description} — ready to connect to your Supabase table.
              </p>
            </div>
          )}
        </PrintLayout>
      )}
    </div>
  );
}