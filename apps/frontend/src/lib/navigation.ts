import { ACCOUNT_ROLES, type AccountRole } from '../stores/auth-store.ts';

export interface NavItem {
  /** The exact path the API serves for the page (FRONTEND_PAGES in the API). */
  href: string;
  label: string;
  roles: readonly AccountRole[];
}

/**
 * The pages of the application and the roles that see them. Every role works
 * with simulated patients (decision D1) and the API gives the three the same
 * clinical access, so those pages name every role; accounts are managed by
 * administrators and instructors only.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/app/patients', label: 'Pacientes', roles: ACCOUNT_ROLES },
  { href: '/app/agenda', label: 'Agenda', roles: ACCOUNT_ROLES },
  { href: '/app/pharmacy', label: 'Farmacia', roles: ACCOUNT_ROLES },
  { href: '/app/accounts', label: 'Cuentas', roles: ['ADMIN', 'INSTRUCTOR'] },
];

/** The items the role sees. A missing or unknown role sees none. */
export function visibleNavItems(
  role: string | null | undefined,
  items: readonly NavItem[] = NAV_ITEMS,
): NavItem[] {
  return items.filter((item) =>
    (item.roles as readonly string[]).includes(role ?? ''),
  );
}
