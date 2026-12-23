import { useState } from 'react';
import { useImports, useUndoImport } from '../lib/queries';
import { CsvImport } from '../components/CsvImport';
import { ReceiptScan } from '../components/ReceiptScan';
import { Button, Card, InlineError, PageHeader, Spinner } from '../components/ui';

const tabs = [
  { id: 'csv', label: 'Bank statement (CSV)' },
  { id: 'receipt', label: 'Scan a receipt' },
] as const;

function RecentImports() {
  const imports = useImports();
  const undo = useUndoImport();
  if (imports.isPending) return <Spinner />;
  if (imports.isError || imports.data.length === 0) return null;
  return (
    <Card title="Recent imports" className="mt-8">
      <InlineError error={undo.error} />
      <ul className="divide-y divide-line text-sm">
        {imports.data.map((b) => (
          <li key={b.id} className="flex items-center justify-between gap-3 py-2">
            <span>
              <span className="font-medium">{b.fileName ?? (b.source === 'receipt' ? 'Receipt' : 'CSV import')}</span>
              <span className="ml-2 text-ink-2">
                {b.rowCount} transaction{b.rowCount === 1 ? '' : 's'} · {new Date(b.createdAt).toLocaleString('en-ZA')}
              </span>
            </span>
            <Button variant="danger" className="px-2 py-1 text-xs" busy={undo.isPending && undo.variables === b.id} onClick={() => undo.mutate(b.id)}>
              Undo
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function ImportPage() {
  const [tab, setTab] = useState<(typeof tabs)[number]['id']>('csv');
  return (
    <>
      <PageHeader title="Import" description="Nothing is saved until you've reviewed it." />
      <div className="mb-5 flex gap-1 border-b border-line" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === t.id ? 'border-accent text-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'csv' ? <CsvImport /> : <ReceiptScan />}
      <RecentImports />
    </>
  );
}
