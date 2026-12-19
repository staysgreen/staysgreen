const S_PATH =
  "M53 -84C51 -91 43 -93.5 35 -93.5C21 -93.5 11 -86 11 -74C11 -62 21 -56 35 -51C49 -46 56 -40 56 -28C56 -14 45 -6.5 29 -6.5C20 -6.5 13 -9 10 -15";
const G_PATH = "M70.5 -50V12A18 18 0 0 1 52.5 30";

export function BrandMark({
  size = 18,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 96 96"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <g transform="translate(-6.46 -19.20) scale(0.5793)">
        <g
          fill="none"
          stroke="currentColor"
          strokeWidth={17}
          strokeLinecap="butt"
          strokeLinejoin="round"
        >
          <path transform="translate(20 150)" d={S_PATH} />
        </g>
        <g
          fill="none"
          stroke="var(--brand-green)"
          strokeWidth={17}
          strokeLinecap="butt"
          strokeLinejoin="round"
        >
          <g transform="translate(-331.5 0)">
            <ellipse cx="463.5" cy="100" rx="31" ry="41.5" />
            <path transform="translate(424 150)" d={G_PATH} />
          </g>
        </g>
      </g>
    </svg>
  );
}

export function BrandLockup({
  size = 18,
  vertical = false,
  className = "",
}: {
  size?: number;
  vertical?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-2.5 ${
        vertical ? "flex-col" : ""
      } ${className}`}
    >
      <BrandMark size={size} />
      <span className="text-[13px] font-semibold tracking-tight">
        StaysGreen
      </span>
    </span>
  );
}

/**
 * Dashboard header logo: the mark alone on narrow screens, the full wordmark
 * from `sm` up.
 *
 * Each variant ships a light and an inverse SVG (copies of `brand/logo/*.svg`
 * — keep them in sync when the brand set is regenerated) and is toggled with
 * `dark:`. The theme toggle is class-based on <html>, so a
 * `prefers-color-scheme` media query here would desync from an explicit
 * light/dark choice; `display: none` also keeps the unused asset out of the
 * accessibility tree.
 */
/**
 * Standalone wordmark logo (light/dark variants), for centered auth screens.
 * Unlike BrandLockup (mark + text), this uses the full brand wordmark asset.
 */
export function BrandWordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center ${className}`}>
      <img
        src="/brand/wordmark.svg"
        alt="StaysGreen"
        width={139}
        height={28}
        className="h-7 w-auto dark:hidden"
      />
      <img
        src="/brand/wordmark-inverse.svg"
        alt="StaysGreen"
        width={139}
        height={28}
        className="hidden h-7 w-auto dark:block"
      />
    </span>
  );
}

export function BrandHeaderLockup({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center ${className}`}>
      <span className="sm:hidden">
        <img
          src="/brand/logo-mark.svg"
          alt="StaysGreen"
          width={22}
          height={22}
          className="h-[22px] w-[22px] dark:hidden"
        />
        <img
          src="/brand/logo-mark-inverse.svg"
          alt="StaysGreen"
          width={22}
          height={22}
          className="hidden h-[22px] w-[22px] dark:block"
        />
      </span>
      <span className="hidden sm:block">
        <img
          src="/brand/wordmark.svg"
          alt="StaysGreen"
          width={101}
          height={20}
          className="h-5 w-auto dark:hidden"
        />
        <img
          src="/brand/wordmark-inverse.svg"
          alt="StaysGreen"
          width={101}
          height={20}
          className="hidden h-5 w-auto dark:block"
        />
      </span>
    </span>
  );
}
