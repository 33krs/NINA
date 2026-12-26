import { renalWarning, type Prescription } from '@/lib/prescriptions';

/** Said of a prescription written for a patient with renal problems. */
export function RenalNotice({
  prescription,
}: Readonly<{
  prescription: Pick<Prescription, 'renalImpairment' | 'items'>;
}>) {
  if (!prescription.renalImpairment) return null;
  const warning = renalWarning(
    true,
    prescription.items.map((item) => item.medication),
  );
  return (
    <>
      <p>Con problemas renales</p>
      {warning && <p className="font-medium text-amber-800">{warning}</p>}
    </>
  );
}
