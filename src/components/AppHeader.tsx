import React from 'react';
import { TopBar } from './TopBar';

/** Older screens' header: now the redesign's top bar (name, points, the figure into the personal area). */
export function AppHeader({ onProfilePress }: { onProfilePress?: () => void }) {
  return <TopBar onOpenProfile={onProfilePress ?? (() => undefined)} />;
}
