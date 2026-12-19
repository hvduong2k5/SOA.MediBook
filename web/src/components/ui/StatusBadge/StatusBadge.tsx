import './StatusBadge.css';

export type BadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'violet' | 'teal';

const TONE_ICON: Record<BadgeTone, string> = {
  success: '✓',
  warning: '!',
  danger: '✕',
  info: 'i',
  neutral: '•',
  violet: '◆',
  teal: '●',
};

export interface StatusBadgeProps {
  label: string;
  tone?: BadgeTone;
  icon?: string;
}

/**
 * Always renders both an icon/symbol and a text label (never color alone).
 */
export function StatusBadge({ label, tone = 'neutral', icon }: StatusBadgeProps) {
  return (
    <span className={`ui-badge ui-badge--${tone}`}>
      <span aria-hidden="true">{icon ?? TONE_ICON[tone]}</span>
      <span>{label}</span>
    </span>
  );
}
