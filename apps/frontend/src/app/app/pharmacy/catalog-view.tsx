'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  articleLabel,
  ARTICLES_PATH,
  WAREHOUSES_PATH,
  articleKindLabel,
  articleMarks,
  canManageCatalog,
  type Article,
  type Warehouse,
} from '@/lib/pharmacy';
import { queryKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/stores/auth-store';
import { ArticleForm } from './article-form';
import { LoadError } from './load-error';
import { WarehouseForm } from './warehouse-form';

/** `null` is closed, `'new'` creates, any other id edits that row. */
type Editing = string | null;

export function CatalogView() {
  const role = useAuthStore((state) => state.account?.role);
  const canManage = canManageCatalog(role);
  return (
    <>
      {!canManage && (
        <p>
          Solo administradores e instructores pueden modificar el catálogo y las
          bodegas.
        </p>
      )}
      <Articles canManage={canManage} />
      <Warehouses canManage={canManage} />
    </>
  );
}

function Articles({ canManage }: Readonly<{ canManage: boolean }>) {
  const [editing, setEditing] = useState<Editing>(null);
  const articles = useQuery({
    queryKey: queryKeys.pharmacy.articles(),
    queryFn: () => getApiClient().get<Article[]>(ARTICLES_PATH),
  });
  const edited = articles.data?.find((article) => article.id === editing);
  const close = () => setEditing(null);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">Catálogo de artículos</h2>
      {canManage && editing === null && (
        <button
          type="button"
          onClick={() => setEditing('new')}
          className="btn-primary self-start"
        >
          Nuevo artículo
        </button>
      )}
      {editing === 'new' && <ArticleForm onClose={close} />}
      {edited && (
        <ArticleForm key={edited.id} article={edited} onClose={close} />
      )}
      {articles.isError && (
        <LoadError
          message="No se pudo cargar el catálogo."
          onRetry={() => void articles.refetch()}
        />
      )}
      {articles.isPending && <p>Cargando…</p>}
      {!!articles.data?.length && (
        <div className="relative overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Artículos del catálogo</caption>
            <thead>
              <tr>
                <th scope="col">Código</th>
                <th scope="col">Nombre</th>
                <th scope="col">Dosis</th>
                <th scope="col">Presentación</th>
                <th scope="col">Tipo</th>
                <th scope="col">Principio activo</th>
                <th scope="col">Marcas</th>
                <th scope="col">Estado</th>
                {canManage && (
                  <th scope="col">
                    <span className="sr-only">Acciones</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {articles.data.map((article) => (
                <tr key={article.id} className="border-t">
                  <td>{article.code}</td>
                  <td>{article.name}</td>
                  <td>{article.strength}</td>
                  <td>{article.form}</td>
                  <td>{articleKindLabel(article.kind)}</td>
                  <td>{article.activePrinciple}</td>
                  <td>{articleMarks(article)}</td>
                  <td>{article.isActive ? 'Activo' : 'Inactivo'}</td>
                  {canManage && (
                    <td>
                      <button
                        type="button"
                        aria-label={`Editar ${articleLabel(article)}`}
                        disabled={editing !== null}
                        onClick={() => setEditing(article.id)}
                        className="btn-secondary px-3 py-1"
                      >
                        Editar
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Warehouses({ canManage }: Readonly<{ canManage: boolean }>) {
  const [editing, setEditing] = useState<Editing>(null);
  const warehouses = useQuery({
    queryKey: queryKeys.pharmacy.warehouses(),
    queryFn: () => getApiClient().get<Warehouse[]>(WAREHOUSES_PATH),
  });
  const edited = warehouses.data?.find((item) => item.id === editing);
  const close = () => setEditing(null);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">Bodegas</h2>
      {canManage && editing === null && (
        <button
          type="button"
          onClick={() => setEditing('new')}
          className="btn-primary self-start"
        >
          Nueva bodega
        </button>
      )}
      {editing === 'new' && <WarehouseForm onClose={close} />}
      {edited && (
        <WarehouseForm key={edited.id} warehouse={edited} onClose={close} />
      )}
      {warehouses.isError && (
        <LoadError
          message="No se pudieron cargar las bodegas."
          onRetry={() => void warehouses.refetch()}
        />
      )}
      {warehouses.isPending && <p>Cargando…</p>}
      {!!warehouses.data?.length && (
        <div className="relative overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Bodegas registradas</caption>
            <thead>
              <tr>
                <th scope="col">Código</th>
                <th scope="col">Nombre</th>
                <th scope="col">Uso</th>
                <th scope="col">Estado</th>
                {canManage && (
                  <th scope="col">
                    <span className="sr-only">Acciones</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {warehouses.data.map((warehouse) => (
                <tr key={warehouse.id} className="border-t">
                  <td>{warehouse.code}</td>
                  <td>{warehouse.name}</td>
                  <td>
                    {warehouse.storageOnly ? 'Solo almacenamiento' : 'Dispensa'}
                  </td>
                  <td>{warehouse.isActive ? 'Activa' : 'Inactiva'}</td>
                  {canManage && (
                    <td>
                      <button
                        type="button"
                        aria-label={`Editar ${warehouse.name}`}
                        disabled={editing !== null}
                        onClick={() => setEditing(warehouse.id)}
                        className="btn-secondary px-3 py-1"
                      >
                        Editar
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
