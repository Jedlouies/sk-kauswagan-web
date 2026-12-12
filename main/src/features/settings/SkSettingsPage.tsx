import { useState } from 'react';
import { Info, RefreshCw, Search, Users, Moon, Sun } from 'lucide-react';
import {
  useSkSystem,
  type BarangayCouncilInfo,
} from '../../hooks/useSkSystem';

interface AssignmentFieldProps {
  label: string;
  value: string;
  status: 'loading' | 'ready' | 'error';
}

function AssignmentField({ label, value, status }: AssignmentFieldProps) {
  const displayValue = value.trim()
    ? value
    : status === 'loading'
      ? 'Loading registered officials…'
      : status === 'error'
        ? 'Unable to load official directory'
        : 'No assigned yet';

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-medium text-slate-500">{label}</div>
        {value.trim() && (
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
            Assigned
          </span>
        )}
      </div>
      <div className={`mt-1 text-xs font-semibold ${value.trim() ? 'text-slate-900' : 'text-slate-400'}`}>
        {displayValue}
      </div>
    </div>
  );
}

interface SkSettingsPageProps {
  darkMode?: boolean;
  onToggleDarkMode?: () => void;
}

export function SkSettingsPage({ darkMode = false, onToggleDarkMode }: SkSettingsPageProps) {
  const {
    barangayCouncilInfo,
    setBarangayCouncilInfo,
    committee,
    committeeAssignmentsStatus,
  } = useSkSystem();
  const [isReferenceEditing, setIsReferenceEditing] = useState(true);
  const [settingsSearch, setSettingsSearch] = useState('');
  const searchTerm = settingsSearch.trim().toLowerCase();

  const bacMembers = committee.bacMembers.filter((member) => member.trim());
  const officialsSearchableText = [committee.approvedBy, committee.bacChair, committee.bacViceChair, committee.skSecretary, committee.bacSecretariat, committee.skTreasurer, committee.inspectionOfficer, committee.budgetOfficer, ...committee.bacMembers].join(' ').toLowerCase();
  const councilSearchableText = [barangayCouncilInfo.punongBarangay, barangayCouncilInfo.barangaySecretary, barangayCouncilInfo.barangayTreasurer, ...barangayCouncilInfo.barangayKagawads].join(' ').toLowerCase();
  const showOfficialsSection = !searchTerm || 'sk officials bac committee assignments official directory profiles chairperson secretary treasurer inspection budget monitoring'.includes(searchTerm) || officialsSearchableText.includes(searchTerm);
  const showCouncilSection = !searchTerm || 'council reference directory barangay punong barangay secretary treasurer kagawads'.includes(searchTerm) || councilSearchableText.includes(searchTerm);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={settingsSearch}
          onChange={(event) => setSettingsSearch(event.target.value)}
          placeholder="Search settings..."
          aria-label="Search settings"
          className="w-full rounded-xl border border-slate-200 bg-white py-3 pl-10 pr-4 text-sm text-slate-900 shadow-2xs outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
        />
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {darkMode ? <Moon className="h-5 w-5 text-sky-700" /> : <Sun className="h-5 w-5 text-amber-500" />}
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Appearance</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">Choose the display theme for SK Desk.</p>
            </div>
          </div>
          <button type="button" onClick={onToggleDarkMode} aria-pressed={darkMode} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
            {darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          </button>
        </div>
      </section>

      {showOfficialsSection && (
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
          <Users className="h-4 w-4 text-sky-700" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">SK Officials &amp; BAC Committee Assignments</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Read-only directory. Add or update an official account in Profiles and select its official position.
            </p>
          </div>
        </div>

        {committeeAssignmentsStatus === 'error' && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            The official directory could not be loaded. Check the Supabase connection and run the updated signatory directory SQL migration.
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <AssignmentField label="SK Chairperson (Program Approval)" value={committee.approvedBy} status={committeeAssignmentsStatus} />
          <AssignmentField label="SK BAC Chairperson" value={committee.bacChair} status={committeeAssignmentsStatus} />
          <AssignmentField label="SK BAC Vice-Chairperson" value={committee.bacViceChair} status={committeeAssignmentsStatus} />
          <AssignmentField label="SK Secretary" value={committee.skSecretary || committee.bacSecretariat} status={committeeAssignmentsStatus} />
          <AssignmentField label="SK Treasurer" value={committee.skTreasurer} status={committeeAssignmentsStatus} />
          <AssignmentField label="SK Inspection Officer" value={committee.inspectionOfficer} status={committeeAssignmentsStatus} />
          <AssignmentField label="SK Budget Monitoring Officer" value={committee.budgetOfficer} status={committeeAssignmentsStatus} />
        </div>

        <div className="border-t border-slate-200 pt-3">
          <h3 className="text-xs font-semibold text-slate-800">SK BAC Committee Members</h3>
          {committeeAssignmentsStatus === 'loading' ? (
            <p className="mt-2 text-xs text-slate-400">Loading registered officials…</p>
          ) : committeeAssignmentsStatus === 'error' ? (
            <p className="mt-2 text-xs text-amber-700">Unable to load committee members.</p>
          ) : bacMembers.length > 0 ? (
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {bacMembers.map((member, index) => (
                <div key={`${member}-${index}`} className="rounded-lg border border-slate-200 bg-white p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-medium text-slate-500">BAC Member {index + 1}</div>
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">Assigned</span>
                  </div>
                  <div className="mt-1 text-xs font-semibold text-slate-900">{member}</div>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-400">
              No assigned yet
            </p>
          )}
        </div>

        <p className="text-[11px] text-slate-500">
          To assign an official, open Profiles → Add Official Account, enter the official’s name,
          choose the matching position, and keep the account Active. This page refreshes when an
          account is created or its position changes.
        </p>
      </section>
      )}

      {showCouncilSection && (
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 text-sky-700" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Council Reference Directory</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">Reference information only; these are not SK signatory accounts.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsReferenceEditing((current) => !current)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {isReferenceEditing ? 'Lock reference fields' : 'Edit reference fields'}
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-700">Punong Barangay</label>
            <input
              type="text"
              value={barangayCouncilInfo.punongBarangay}
              disabled={!isReferenceEditing}
              onChange={(event) => setBarangayCouncilInfo((previous) => ({ ...previous, punongBarangay: event.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-700">Barangay Secretary</label>
              <input
                type="text"
                value={barangayCouncilInfo.barangaySecretary}
                disabled={!isReferenceEditing}
                onChange={(event) => setBarangayCouncilInfo((previous) => ({ ...previous, barangaySecretary: event.target.value }))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-700">Barangay Treasurer</label>
              <input
                type="text"
                value={barangayCouncilInfo.barangayTreasurer}
                disabled={!isReferenceEditing}
                onChange={(event) => setBarangayCouncilInfo((previous) => ({ ...previous, barangayTreasurer: event.target.value }))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500"
              />
            </div>
          </div>

          <div className="border-t border-slate-200 pt-3">
            <h3 className="text-xs font-semibold text-slate-800">Council Kagawads (7 — Reference Only)</h3>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {barangayCouncilInfo.barangayKagawads.map((kagawad, index) => (
                <input
                  key={index}
                  type="text"
                  value={kagawad}
                  placeholder={`Kagawad #${index + 1}`}
                  disabled={!isReferenceEditing}
                  onChange={(event) => {
                    const updated = [...barangayCouncilInfo.barangayKagawads] as BarangayCouncilInfo['barangayKagawads'];
                    updated[index] = event.target.value;
                    setBarangayCouncilInfo((previous) => ({ ...previous, barangayKagawads: updated }));
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-500"
                />
              ))}
            </div>
          </div>
        </div>
      </section>
      )}
      {searchTerm && !showOfficialsSection && !showCouncilSection && (
        <p className="rounded-lg border border-dashed border-slate-300 bg-white p-5 text-center text-xs text-slate-500">No settings found for “{settingsSearch}”.</p>
      )}
    </div>
  );
}
