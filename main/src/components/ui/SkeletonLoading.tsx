export function SkeletonStyles() {
  return null;
}

export function ShimmerBlock({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`skdesk-skeleton ${className}`} />;
}

function NavPlaceholder({ active = false }: { active?: boolean }) {
  return (
    <div className={`flex items-center gap-3 rounded-lg px-3 py-3 ${active ? 'border border-sky-200 bg-sky-50' : ''}`}>
      <ShimmerBlock className="h-8 w-8 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1 space-y-2">
        <ShimmerBlock className="h-3 w-3/5" />
        <ShimmerBlock className="h-2.5 w-4/5" />
      </div>
    </div>
  );
}

export function AppShellSkeleton() {
  return (
    <div className="flex h-screen min-h-[560px] w-screen overflow-hidden bg-slate-50 text-slate-700" role="status" aria-live="polite" aria-label="Loading SK Desk">
      <SkeletonStyles />
      <aside className="hidden h-full w-72 shrink-0 flex-col border-r border-slate-200 bg-white p-4 sm:flex">
        <div className="mb-6 flex items-center gap-3 border-b border-slate-100 px-1 pb-5">
          <img src="/sk-logo.png" alt="" className="h-10 w-10 shrink-0 rounded-full bg-white object-cover p-0.5 shadow-sm ring-1 ring-slate-200" />
          <div className="min-w-0 flex-1 space-y-2">
            <ShimmerBlock className="h-3.5 w-4/5" />
            <ShimmerBlock className="h-2.5 w-3/5" />
          </div>
        </div>
        <div className="mb-3 space-y-2 px-3">
          <ShimmerBlock className="h-2.5 w-1/3" />
          <ShimmerBlock className="h-2 w-1/2" />
        </div>
        <div className="space-y-2">
          <NavPlaceholder active />
          <NavPlaceholder />
          <NavPlaceholder />
          <NavPlaceholder />
          <NavPlaceholder />
          <NavPlaceholder />
          <NavPlaceholder />
        </div>
        <div className="mt-auto border-t border-slate-100 pt-4">
          <div className="flex items-center gap-3 rounded-lg p-2">
            <ShimmerBlock className="h-9 w-9 rounded-full" />
            <div className="flex-1 space-y-2">
              <ShimmerBlock className="h-3 w-2/3" />
              <ShimmerBlock className="h-2.5 w-1/2" />
            </div>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4 sm:px-7">
          <div className="min-w-0 flex-1 space-y-2">
            <ShimmerBlock className="h-4 w-36 max-w-full" />
            <ShimmerBlock className="h-3 w-56 max-w-full" />
          </div>
          <div className="flex items-center gap-2">
            <ShimmerBlock className="h-9 w-9 rounded-full" />
            <ShimmerBlock className="h-9 w-9 rounded-full" />
            <ShimmerBlock className="hidden h-9 w-28 rounded-lg sm:block" />
          </div>
        </header>

        <main className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
          <div className="flex items-center justify-between gap-4">
            <div className="flex-1 space-y-2">
              <ShimmerBlock className="h-5 w-48 max-w-full" />
              <ShimmerBlock className="h-3 w-72 max-w-full" />
            </div>
            <ShimmerBlock className="h-9 w-24 rounded-lg" />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 space-y-3">
                    <ShimmerBlock className="h-3 w-2/3" />
                    <ShimmerBlock className="h-6 w-1/2" />
                  </div>
                  <ShimmerBlock className="h-9 w-9 rounded-lg" />
                </div>
              </div>
            ))}
          </div>

          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="space-y-2">
                <ShimmerBlock className="h-4 w-40" />
                <ShimmerBlock className="h-3 w-64 max-w-full" />
              </div>
              <ShimmerBlock className="h-8 w-20 rounded-lg" />
            </div>
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="flex items-center gap-3 rounded-lg border border-slate-100 p-3">
                  <ShimmerBlock className="h-8 w-8 shrink-0 rounded-full" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <ShimmerBlock className="h-3 w-2/5" />
                    <ShimmerBlock className="h-2.5 w-3/5" />
                  </div>
                  <ShimmerBlock className="hidden h-7 w-20 rounded-md sm:block" />
                </div>
              ))}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

function FormFieldSkeleton() {
  return (
    <div className="space-y-2">
      <ShimmerBlock className="h-3 w-28 max-w-full" />
      <ShimmerBlock className="h-10 w-full rounded-lg" />
    </div>
  );
}

function UnifiedModuleSkeleton({ title }: { title: string }) {
  return (
    <div
      className="min-h-[520px] space-y-4"
      role="status"
      aria-live="polite"
      aria-label={title}
    >
      <SkeletonStyles />

      {/* Shared heading and action area used by all six document modules. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          <ShimmerBlock className="h-5 w-48 max-w-full" />
          <ShimmerBlock className="h-3 w-80 max-w-full" />
        </div>
        <div className="flex items-center gap-2">
          <ShimmerBlock className="h-9 w-20 rounded-lg" />
          <ShimmerBlock className="h-9 w-24 rounded-lg" />
        </div>
      </div>

      {/* Identical tab strip across Governance, Budget, Procurement,
          Disbursements, Cash & Bank, and Inventory. */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm">
        {['w-28', 'w-32', 'w-28', 'w-32', 'w-24'].map((width, index) => (
          <ShimmerBlock key={index} className={`h-9 rounded-lg ${width}`} />
        ))}
      </div>

      {/* Consistent editor + preview arrangement. */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12">
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 xl:col-span-5">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
            <ShimmerBlock className="h-9 w-9 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1 space-y-2">
              <ShimmerBlock className="h-4 w-2/5" />
              <ShimmerBlock className="h-3 w-3/4" />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 bg-slate-50 p-3">
            <ShimmerBlock className="h-3 w-32 max-w-[55%]" />
            <div className="flex gap-2">
              <ShimmerBlock className="h-8 w-16 rounded-md" />
              <ShimmerBlock className="h-8 w-20 rounded-md" />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {Array.from({ length: 6 }).map((_, index) => (
              <FormFieldSkeleton key={index} />
            ))}
          </div>

          <section className="space-y-3 rounded-lg border border-slate-200 p-3">
            <div className="flex items-center justify-between gap-2">
              <ShimmerBlock className="h-3 w-36" />
              <ShimmerBlock className="h-7 w-20 rounded-md" />
            </div>
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="space-y-2 rounded-md border border-slate-100 p-3">
                <div className="flex items-center justify-between">
                  <ShimmerBlock className="h-3 w-28" />
                  <ShimmerBlock className="h-6 w-6 rounded-md" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <ShimmerBlock className="h-9 rounded-md" />
                  <ShimmerBlock className="h-9 rounded-md" />
                </div>
              </div>
            ))}
          </section>
        </section>

        <div className="min-w-0 space-y-3 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <ShimmerBlock className="h-8 w-24 rounded-md" />
              <ShimmerBlock className="h-8 w-28 rounded-md" />
              <ShimmerBlock className="h-8 w-20 rounded-md" />
            </div>
            <div className="flex items-center gap-2">
              <ShimmerBlock className="h-8 w-8 rounded-md" />
              <ShimmerBlock className="h-8 w-14 rounded-md" />
              <ShimmerBlock className="h-8 w-8 rounded-md" />
              <ShimmerBlock className="h-8 w-20 rounded-md" />
            </div>
          </div>

          <div className="sk-unified-preview-viewport flex justify-center overflow-hidden rounded-xl border border-slate-300 bg-slate-200/80 p-3 sm:p-4">
            <div className="w-full max-w-[700px] space-y-4 overflow-hidden bg-white p-5 shadow-lg sm:p-7">
              <div className="flex items-center justify-center gap-3 border-b border-slate-200 pb-4">
                <ShimmerBlock className="h-11 w-11 shrink-0 rounded-full" />
                <div className="min-w-0 flex-1 space-y-2">
                  <ShimmerBlock className="mx-auto h-3 w-4/5" />
                  <ShimmerBlock className="mx-auto h-3 w-3/5" />
                  <ShimmerBlock className="mx-auto h-2.5 w-2/5" />
                </div>
                <ShimmerBlock className="h-11 w-11 shrink-0 rounded-full" />
              </div>
              <ShimmerBlock className="mx-auto h-4 w-2/3" />
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: 3 }).map((_, index) => (
                  <ShimmerBlock key={index} className="h-7 rounded-sm" />
                ))}
              </div>
              <div className="space-y-1 rounded-md border border-slate-200 p-2">
                <div className="grid grid-cols-4 gap-1">
                  {Array.from({ length: 4 }).map((_, index) => (
                    <ShimmerBlock key={index} className="h-6 rounded-sm" />
                  ))}
                </div>
                {Array.from({ length: 8 }).map((_, row) => (
                  <div key={row} className="grid grid-cols-4 gap-1">
                    <ShimmerBlock className="h-7 rounded-sm" />
                    <ShimmerBlock className="h-7 rounded-sm" />
                    <ShimmerBlock className="h-7 rounded-sm" />
                    <ShimmerBlock className="h-7 rounded-sm" />
                  </div>
                ))}
              </div>
              <div className="ml-auto w-2/5 space-y-2 pt-5">
                <ShimmerBlock className="h-2.5 w-full" />
                <ShimmerBlock className="h-2.5 w-3/4" />
              </div>
              <div className="grid grid-cols-2 gap-8 pt-6">
                <div className="space-y-3">
                  <ShimmerBlock className="h-2.5 w-full" />
                  <ShimmerBlock className="h-2.5 w-3/4" />
                </div>
                <div className="space-y-3">
                  <ShimmerBlock className="h-2.5 w-full" />
                  <ShimmerBlock className="h-2.5 w-3/4" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ProfilesPageSkeleton() {
  return (
    <div className="min-h-[520px] space-y-4" role="status" aria-live="polite" aria-label="Loading Official Profiles">
      <SkeletonStyles />
      <div className="flex flex-wrap items-center justify-between gap-3"><div className="space-y-2"><ShimmerBlock className="h-5 w-44"/><ShimmerBlock className="h-3 w-72 max-w-full"/></div><ShimmerBlock className="h-9 w-36 rounded-lg"/></div>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 xl:col-span-5">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-3"><ShimmerBlock className="h-9 w-9 rounded-lg"/><div className="flex-1 space-y-2"><ShimmerBlock className="h-4 w-32"/><ShimmerBlock className="h-3 w-48 max-w-full"/></div></div>
          <div className="grid grid-cols-1 gap-3">{Array.from({length:5}).map((_,i)=><FormFieldSkeleton key={i}/>)}</div>
          <div className="grid grid-cols-2 gap-3"><FormFieldSkeleton/><FormFieldSkeleton/></div>
          <ShimmerBlock className="h-10 w-full rounded-lg"/>
        </section>
        <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3"><ShimmerBlock className="h-4 w-40"/><ShimmerBlock className="h-9 w-60 max-w-full rounded-lg"/></div>
          <div className="flex gap-2"><ShimmerBlock className="h-8 w-24 rounded-md"/><ShimmerBlock className="h-8 w-28 rounded-md"/><ShimmerBlock className="h-8 w-20 rounded-md"/></div>
          <div className="overflow-hidden rounded-lg border border-slate-200"><div className="grid grid-cols-4 gap-3 border-b border-slate-200 bg-slate-50 p-3">{Array.from({length:4}).map((_,i)=><ShimmerBlock key={i} className="h-3"/>)}</div>{Array.from({length:6}).map((_,row)=><div key={row} className="grid grid-cols-4 items-center gap-3 border-b border-slate-100 p-3"><div className="flex items-center gap-2"><ShimmerBlock className="h-8 w-8 rounded-full"/><ShimmerBlock className="h-3 w-24"/></div><ShimmerBlock className="h-3 w-28"/><ShimmerBlock className="h-3 w-24"/><ShimmerBlock className="h-7 w-20 rounded-md"/></div>)}</div>
        </section>
      </div>
    </div>
  );
}

function SettingsPageSkeleton() {
  return (
    <div className="min-h-[520px] max-w-6xl space-y-5" role="status" aria-live="polite" aria-label="Loading Settings">
      <SkeletonStyles />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5"><div className="space-y-2"><ShimmerBlock className="h-5 w-72 max-w-full"/><ShimmerBlock className="h-3 w-96 max-w-full"/></div><ShimmerBlock className="h-9 w-32 rounded-lg"/></div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-3"><ShimmerBlock className="h-8 w-8 rounded-lg"/><ShimmerBlock className="h-4 w-56 max-w-full"/></div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{Array.from({length:8}).map((_,i)=><FormFieldSkeleton key={i}/>)}</div>
          <div className="space-y-3 border-t border-slate-100 pt-3"><ShimmerBlock className="h-3 w-48"/><div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{Array.from({length:5}).map((_,i)=><ShimmerBlock key={i} className="h-9 rounded-lg"/>)}</div></div>
        </section>
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-3"><ShimmerBlock className="h-8 w-8 rounded-lg"/><ShimmerBlock className="h-4 w-52 max-w-full"/></div>
          <div className="space-y-3">{Array.from({length:4}).map((_,i)=><FormFieldSkeleton key={i}/>)}</div>
          <div className="space-y-3 border-t border-slate-100 pt-3"><ShimmerBlock className="h-3 w-40"/><ShimmerBlock className="h-20 w-full rounded-lg"/><div className="grid grid-cols-2 gap-3"><ShimmerBlock className="h-9 rounded-lg"/><ShimmerBlock className="h-9 rounded-lg"/></div></div>
        </section>
      </div>
    </div>
  );
}

export function ModulePageSkeleton({
  title = 'Loading module',
  moduleKey,
}: {
  title?: string;
  moduleKey?: string;
}) {
  const sharedDocumentModules = new Set([
    'governance',
    'budget',
    'procurement',
    'disbursements',
    'cash-bank',
    'inventory',
  ]);

  if (sharedDocumentModules.has(moduleKey ?? '')) {
    return <UnifiedModuleSkeleton title={title} />;
  }
  if (moduleKey === 'profiles') return <ProfilesPageSkeleton />;
  if (moduleKey === 'settings') return <SettingsPageSkeleton />;

  return (
    <div className="min-h-[420px] space-y-5" role="status" aria-live="polite" aria-label={title}>
      <SkeletonStyles />
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <ShimmerBlock className="h-10 w-10 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <ShimmerBlock className="h-5 w-44 max-w-full" />
            <ShimmerBlock className="h-3 w-64 max-w-full" />
          </div>
        </div>
        <div className="hidden gap-2 sm:flex"><ShimmerBlock className="h-9 w-20 rounded-lg"/><ShimmerBlock className="h-9 w-20 rounded-lg"/></div>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <ShimmerBlock className="mb-3 h-3 w-28" />
            <ShimmerBlock className="h-10 w-full rounded-lg" />
          </div>
        ))}
      </div>
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="mb-4 flex items-center justify-between"><ShimmerBlock className="h-4 w-40"/><ShimmerBlock className="h-8 w-24 rounded-lg"/></div>
        <div className="space-y-3">{Array.from({ length: 5 }).map((_, index) => <div key={index} className="rounded-lg border border-slate-100 p-3"><ShimmerBlock className="h-3 w-2/5"/></div>)}</div>
      </section>
    </div>
  );
}

export function LoginLoadingSkeleton() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10" role="status" aria-live="polite" aria-label="Signing in">
      <SkeletonStyles />
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-7 flex flex-col items-center gap-3">
          <img src="/sk-logo.png" alt="" className="h-14 w-14 rounded-full bg-white object-cover p-0.5 shadow-sm ring-1 ring-slate-200" />
          <ShimmerBlock className="h-4 w-44" />
          <ShimmerBlock className="h-3 w-56 max-w-full" />
        </div>
        <div className="space-y-4">
          <div className="space-y-2"><ShimmerBlock className="h-3 w-20" /><ShimmerBlock className="h-11 w-full rounded-lg" /></div>
          <div className="space-y-2"><ShimmerBlock className="h-3 w-24" /><ShimmerBlock className="h-11 w-full rounded-lg" /></div>
          <ShimmerBlock className="h-11 w-full rounded-lg" />
        </div>
        <div className="mt-5 flex items-center justify-center gap-2">
          <ShimmerBlock className="h-2.5 w-2.5 rounded-full" />
          <ShimmerBlock className="h-2.5 w-28" />
        </div>
      </section>
    </div>
  );
}
