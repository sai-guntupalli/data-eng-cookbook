interface ProgressRingProps {
  percent: number;
  color?: string;
  size?: number;
  strokeWidth?: number;
  labelSizeClass?: string;
}

export function ProgressRing({
  percent,
  color = 'var(--accent-primary)',
  size = 40,
  strokeWidth = 3.5,
  labelSizeClass = 'text-xs',
}: ProgressRingProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const r = (size - strokeWidth * 2) / 2;
  const cx = size / 2;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div
      className="relative shrink-0 flex items-center justify-center"
      style={{ width: size, height: size }}
      aria-label={`${clamped}% complete`}
    >
      <svg viewBox={`0 0 ${size} ${size}`} className="w-full h-full -rotate-90" aria-hidden="true">
        <circle
          cx={cx}
          cy={cx}
          r={r}
          fill="none"
          stroke="var(--border-subtle)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={cx}
          cy={cx}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference.toFixed(2)}
          strokeDashoffset={dashOffset.toFixed(2)}
        />
      </svg>
      <span
        className={`absolute inset-0 flex items-center justify-center font-mono font-semibold ${labelSizeClass}`}
        style={{ color: 'var(--text-primary)' }}
      >
        {clamped}%
      </span>
    </div>
  );
}
