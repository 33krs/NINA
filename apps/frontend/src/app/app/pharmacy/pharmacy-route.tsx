'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { PHARMACY_VIEWS, pharmacyViewFromSearch } from '@/lib/pharmacy';
import { SideMenu } from '../side-menu';
import { CalendarView } from './calendar-view';
import { CatalogView } from './catalog-view';
import { DispatchView } from './dispatch-view';
import { HistoryView } from './history-view';
import { ReportsView } from './reports-view';
import { MovementsView } from './movements-view';
import { OrdersView } from './orders-view';
import { ReceptionsView } from './receptions-view';
import { StockView } from './stock-view';

export function PharmacyRoute() {
  return (
    <Suspense fallback={<p>Cargando…</p>}>
      <Route />
    </Suspense>
  );
}

function Route() {
  const view = pharmacyViewFromSearch(useSearchParams().get('view'));
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Farmacia</h1>
      <SideMenu label="Farmacia" title="En Farmacia" wraps>
        {PHARMACY_VIEWS.map(({ id, label, href }) => (
          <li key={id} className="shrink-0">
            <a
              href={href}
              aria-current={view === id ? 'page' : undefined}
              className="index-link"
            >
              {label}
            </a>
          </li>
        ))}
      </SideMenu>
      {view === 'stock' && <StockView />}
      {view === 'dispatch' && <DispatchView />}
      {view === 'orders' && <OrdersView />}
      {view === 'receptions' && <ReceptionsView />}
      {view === 'movements' && <MovementsView />}
      {view === 'history' && <HistoryView />}
      {view === 'reports' && <ReportsView />}
      {view === 'calendar' && <CalendarView />}
      {view === 'catalog' && <CatalogView />}
    </section>
  );
}
