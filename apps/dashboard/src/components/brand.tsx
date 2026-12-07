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
