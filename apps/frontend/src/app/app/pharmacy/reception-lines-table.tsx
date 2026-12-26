import { formatPesos } from '@/lib/pharmacy';

/** The articles of a reception, recorded or about to be. */
export function ReceptionLinesTable({
  caption = 'Artículos recibidos',
  lines,
}: Readonly<{
  caption?: string;
  lines: readonly {
    key: string;
    article: string;
    lotNumber: string;
    expiration: string;
    quantity: number;
    unitPrice: number;
  }[];
}>) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Artículo</th>
            <th scope="col">Lote</th>
            <th scope="col">Vencimiento</th>
            <th scope="col">Cantidad</th>
            <th scope="col">Precio unitario</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.key} className="border-t">
              <td>{line.article}</td>
              <td>{line.lotNumber}</td>
              <td>{line.expiration}</td>
              <td>{line.quantity}</td>
              <td>{formatPesos(line.unitPrice)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
