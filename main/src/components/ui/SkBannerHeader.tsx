import { useSkSystem } from './../../hooks/useSkSystem';

interface SkBannerHeaderProps {
  formTitle?: string;
  compact?: boolean;
  /**
   * Padding (mm) of the A4 paper that contains this header, on the left, right
   * and top. The banner expands by exactly this amount so it reaches the
   * physical paper edges. Live paper = 12, saved-record / dashboard paper = 20.
   */
  bleedMm?: number;
}

/*
 * NOTE: the `data-sk-banner` attribute below is used by the raster capture code
 * in BudgetPage / GovernancePage (html2canvas clones) to skip this subtree.
 * Those clones force `max-width: 100%` on every div, which would otherwise clamp
 * the banner back to the padded content width and undo the full-bleed.
 */

/**
 * Full-bleed SK banner.
 *
 * The parent paper uses internal padding, so the banner box is widened by
 * exactly that padding on the left, right and top. The background image keeps
 * its natural 2048:410 aspect ratio (height:auto, width:100%) and is never
 * cropped or stretched.
 */
export function SkBannerHeader({
  formTitle,
  compact = false,
  bleedMm = 20,
}: SkBannerHeaderProps) {
  const { headerCitation } = useSkSystem();
  const bleed = Math.max(0, bleedMm);

  const bleedStyle = compact
    ? undefined
    : {
        boxSizing: 'border-box' as const,
        width: `calc(100% + ${bleed * 2}mm)`,
        // Explicitly opt out of any inherited/forced max-width clamp.
        maxWidth: 'none',
        minWidth: 0,
        marginLeft: `-${bleed}mm`,
        marginRight: `-${bleed}mm`,
        marginTop: `-${bleed}mm`,
      };

  return (
    <div
      data-sk-banner=""
      className={compact ? 'mb-4 w-full' : 'mb-6 w-full min-w-0'}
    >
      <div
        data-sk-banner-bleed=""
        className={`relative isolate w-full overflow-hidden bg-white print:[-webkit-print-color-adjust:exact] ${
          compact ? 'min-h-[88px]' : ''
        }`}
        style={bleedStyle}
      >
        <img
          src="/header-bg.jpg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none block h-auto w-full select-none"
          style={{
            width: '100%',
            height: 'auto',
            display: 'block',
            objectFit: 'contain',
            objectPosition: 'center',
            printColorAdjust: 'exact',
            WebkitPrintColorAdjust: 'exact',
          }}
        />

        <div
          className={`absolute inset-0 z-10 flex items-center ${
            compact ? 'gap-3 px-4 py-3.5' : 'gap-[5mm] px-[5mm]'
          }`}
        >
          <img
            src="/brgy-logo.png"
            alt="Barangay Kauswagan Seal"
            className="h-[18mm] w-[18mm] shrink-0 rounded-full bg-white object-contain"
          />
          <img
            src="/sk-logo.png"
            alt="Sangguniang Kabataan Logo"
            className="h-[18mm] w-[18mm] shrink-0 rounded-full bg-white object-contain"
          />
          <div className="min-w-0">
            <p className="text-[17px] font-bold leading-tight tracking-tight text-[#1e3a8a] sm:text-[18px]">
              {headerCitation.skUnit}
            </p>
            <p className="mt-0.5 text-[11px] leading-tight text-slate-700">
              {headerCitation.subLabel}
            </p>
          </div>
        </div>
      </div>

      {formTitle && (
        <p className="mt-5 text-center text-sm font-bold uppercase tracking-wide text-slate-950">
          {formTitle}
        </p>
      )}
    </div>
  );
}