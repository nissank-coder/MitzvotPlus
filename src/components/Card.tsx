import React, { PropsWithChildren } from 'react';

type Props = PropsWithChildren<{
  className?: string;
  'data-testid'?: string;
}>;

export function Card({ children, className = '', 'data-testid': testId }: Props) {
  return (
    <div className={`bg-surface rounded-[var(--radius-card)] border border-line ${className}`} data-testid={testId}>
      {children}
    </div>
  );
}
