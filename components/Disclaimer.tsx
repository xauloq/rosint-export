/** Rövid etikai/jogi figyelmeztetés — mindig látható. */
export function Disclaimer() {
  return (
    <div
      role="note"
      className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <strong>Csak nyilvános, archivált Reddit-adatok; használd etikusan és a Reddit/API feltételeknek megfelelően.</strong>{' '}
      Ne használd zaklatásra, személyek azonosítására vagy megbélyegzésére. Az archívumok hiányosak lehetnek, és
      tartalmazhatnak azóta törölt tartalmat is.
    </div>
  );
}
