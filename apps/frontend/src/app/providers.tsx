'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { createQueryClient } from '@/lib/query-client';
import { bindQueryCleanup } from '@/lib/session-shell';
import { useAuthStore } from '@/stores/auth-store';

/** Client-side providers shared by every page of the static export. */
export function Providers({ children }: Readonly<{ children: ReactNode }>) {
  const [queryClient] = useState(createQueryClient);
  // The server data belongs to the account that read it.
  useEffect(() => bindQueryCleanup(useAuthStore, queryClient), [queryClient]);
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}
