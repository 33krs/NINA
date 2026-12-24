/** The lots of a movement, recorded or about to be. */
export function MovementLinesTable({
  lines,
}: Readonly<{
  lines: readonly {
    key: string;
    article: string;
    lotNumber: string;
    expiration: string;
    quantity: number;
  }[];
}>) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Lotes del movimiento</caption>
        <thead>
          <tr>
            <th scope="col">Artículo</th>
            <th scope="col">Lote</th>
            <th scope="col">Vencimiento</th>
            <th scope="col">Cantidad</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.key} className="border-t">
              <td>{line.article}</td>
              <td>{line.lotNumber}</td>
              <td>{line.expiration}</td>
              <td>{line.quantity}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
