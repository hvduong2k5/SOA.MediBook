import type { ReactElement } from 'react';

export type SpecialtyIconKind = 'general' | 'heart' | 'child' | 'skin' | 'eye' | 'default';

function resolveSpecialtyIcon(code: string, name: string): SpecialtyIconKind {
  const haystack = `${code} ${name}`.toUpperCase();
  if (haystack.includes('TIM')) return 'heart';
  if (haystack.includes('NHI')) return 'child';
  if (haystack.includes('DA_LIEU') || haystack.includes('DA LIỄU')) return 'skin';
  if (haystack.includes('MAT') || haystack.includes('MẮT') || haystack.includes('NHAN')) return 'eye';
  if (haystack.includes('NOI') || haystack.includes('NỘI')) return 'general';
  return 'default';
}

const ICONS: Record<SpecialtyIconKind, ReactElement> = {
  general: (
    <>
      <path d="M6 3v5a4 4 0 0 0 8 0V3" />
      <path d="M10 15v2a4 4 0 0 0 8 0v-3" />
      <circle cx="18" cy="11" r="2.5" />
    </>
  ),
  heart: (
    <>
      <path d="M12 20s-7-4.6-7-9.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 7 3.5C19 15.4 12 20 12 20Z" />
      <path d="M5 12h3l1.5-3 2 6 1.5-3H19" />
    </>
  ),
  child: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M9 10h.01M15 10h.01" />
      <path d="M9 14c.8 1.2 1.8 1.8 3 1.8s2.2-.6 3-1.8" />
    </>
  ),
  skin: (
    <>
      <path d="M6 4h9l3 3v13H6z" />
      <path d="M9 9h6M9 13h6M9 17h4" />
    </>
  ),
  eye: (
    <>
      <path d="M3 12s3.4-6 9-6 9 6 9 6-3.4 6-9 6-9-6-9-6Z" />
      <circle cx="12" cy="12" r="2.6" />
    </>
  ),
  default: (
    <>
      <path d="M12 4v16M4 12h16" />
      <circle cx="12" cy="12" r="8.5" />
    </>
  ),
};

export function SpecialtyIcon({ code, name }: { code: string; name: string }) {
  const kind = resolveSpecialtyIcon(code, name);
  return (
    <svg
      className="specialty-card__icon-svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[kind]}
    </svg>
  );
}
