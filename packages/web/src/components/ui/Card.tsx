import type { ReactNode } from 'react';

export const CARD_SURFACE_CLS =
  'rounded-2xl bg-surface-low p-4 md:p-5';

interface CardProps {
  children: ReactNode;
  className?: string;
}

export function Card({ children, className }: CardProps) {
  return <div className={className ? `${CARD_SURFACE_CLS} ${className}` : CARD_SURFACE_CLS}>{children}</div>;
}
