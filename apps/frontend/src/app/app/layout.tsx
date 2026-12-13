import type { ReactNode } from 'react';
import { AppShell } from './app-shell';

/** The shell of every page under /app: navigation, or the login screen. */
export default function ApplicationLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return <AppShell>{children}</AppShell>;
}
