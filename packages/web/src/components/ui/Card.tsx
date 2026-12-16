import type { ReactNode } from 'react';

export const CARD_SURFACE_CLS =
  'rounded-2xl bg-white p-4 dark:bg-zinc-900 md:p-5';

interface CardProps {
  children: ReactNode;
  className?: string;
}

export function Card({ children, className }: CardProps) {
  return <div className={className ? `${CARD_SURFACE_CLS} ${className}` : CARD_SURFACE_CLS}>{children}</div>;
}
