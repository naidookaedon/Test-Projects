import { useMemo, useRef, useState } from 'react';
import type { ColumnMapping, CsvPreview, PreviewRow } from '@expense/shared';
import { useCategories, useCommitImport, useCsvPreview } from '../lib/queries';
import { csvFileProblem } from '../lib/receipt';
import { loadSample } from '../lib/samples';
import { dateLabel, formatZar } from '../lib/format';
import { Button, CategorySelect, EmptyState, InlineError, Money, Select } from './ui';

interface RowChoice {
  include: boolean;
  categoryId: string | null;
}

const statusStyle: Record<PreviewRow['status'], string> = {
  new: 'bg-accent-wash text-accent-ink',
  duplicate: 'bg-warning-wash text-warning-ink',
  invalid: 'bg-critical-wash text-critical-ink',
};
const statusLabel: Record<PreviewRow['status'], string> = { new: 'New', duplicate: 'Duplicate', invalid: 'Skipped' };

function MappingEditor({
  preview,
  onApply,
  busy,
}: {
  preview: CsvPreview;
  onApply: (m: ColumnMapping) => void;
  busy: boolean;
}) {
  const width = Math.max(preview.headers.length, ...preview.sampleRows.map((r) => r.length), 0);
  const columns = Array.from({ length: width }, (_, i) => {
    const header = preview.headers[i];
    const sample = preview.sampleRows.find((r) => r[i])?.[i];
    return { i, label: header ? header : `Column ${i + 1}${sample ? ` (e.g. ${sample.slice(0, 24)})` : ''}` };
  });
  const initial = preview.mapping;
  const [date, setDate] = useState(initial?.date ?? 0);
  const [description, setDescription] = useState(initial?.description ?? Math.min(1, width - 1));
  const [mode, setMode] = useState<'single' | 'split'>(initial && initial.amount === undefined ? 'split' : 'single');
  const [amount, setAmount] = useState(initial?.amount ?? Math.min(2, width - 1));
  const [debit, setDebit] = useState<number | undefined>(initial?.debit);
  const [credit, setCredit] = useState<number | undefined>(initial?.credit);

  const pick = (value: number | undefined, set: (n: number | undefined) => void, optional = false) => (
    <Select value={value ?? ''} onChange={(e) => set(e.target.value === '' ? undefined : Number(e.target.value))}>
      {optional && <option value="">None</option>}
      {columns.map((c) => (
        <option key={c.i} value={c.i}>
          {c.label}
        </option>
      ))}
    </Select>
  );

  return (
    <div className="space-y-3 rounded-lg border border-line bg-page p-4">
      <p className="text-sm font-medium">Tell us which column is which</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1 text-sm">
          <span className="text-ink-2">Date</span>
          {pick(date, (n) => setDate(n ?? 0))}
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-ink-2">Description</span>
          {pick(description, (n) => setDescription(n ?? 0))}
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-ink-2">Amounts are in</span>
          <Select value={mode} onChange={(e) => setMode(e.target.value as 'single' | 'split')}>
            <option value="single">One column (negative = spent)</option>
            <option value="split">Separate debit and credit columns</option>
          </Select>
        </label>
        {mode === 'single' ? (
          <label className="space-y-1 text-sm">
            <span className="text-ink-2">Amount</span>
            {pick(amount, (n) => setAmount(n ?? 0))}
          </label>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-sm">
              <span className="text-ink-2">Debit</span>
              {pick(debit, setDebit, true)}
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-ink-2">Credit</span>
              {pick(credit, setCredit, true)}
            </label>
          </div>
        )}
      </div>
      <Button
        variant="secondary"
        busy={busy}
        disabled={mode === 'split' && debit === undefined && credit === undefined}
        onClick={() => onApply(mode === 'single' ? { date, description, amount } : { date, description, debit, credit })}
      >
        Re-read file with these columns
      </Button>
    </div>
  );
}

export function CsvImport() {
  const categories = useCategories();
  const previewMutation = useCsvPreview();
  const commit = useCommitImport();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [choices, setChoices] = useState<Map<number, RowChoice>>(new Map());
  const [showMapping, setShowMapping] = useState(false);
  // Kept separately from the mutation so a failed re-read keeps the last good preview on screen.
  const [preview, setPreview] = useState<CsvPreview | null>(null);

  const loadPreview = (f: File, mapping?: ColumnMapping) => {
    commit.reset();
    previewMutation.mutate(
      { file: f, mapping },
      {
        onSuccess: (p) => {
          setPreview(p);
          setChoices(
            new Map(p.rows.map((r) => [r.line, { include: r.status === 'new', categoryId: r.suggestedCategoryId }])),
          );
          setShowMapping(p.mapping === null);
        },
      },
    );
  };

  const choose = (f: File | undefined) => {
    if (!f) return;
    const problem = csvFileProblem(f);
    setFileError(problem);
    previewMutation.reset();
    commit.reset();
    if (problem) return;
    setPreview(null);
    setFile(f);
    loadPreview(f);
  };

  const reset = () => {
    setFile(null);
    setPreview(null);
    setChoices(new Map());
    previewMutation.reset();
    commit.reset();
    if (inputRef.current) inputRef.current.value = '';
  };

  const selected = useMemo(
    () => (preview?.rows ?? []).filter((r) => r.status !== 'invalid' && choices.get(r.line)?.include),
    [preview, choices],
  );

  const setChoice = (line: number, patch: Partial<RowChoice>) =>
    setChoices((prev) => new Map(prev).set(line, { ...prev.get(line)!, ...patch }));

  const save = () => {
    if (!preview || selected.length === 0) return;
    commit.mutate({
      source: 'csv',
      fileName: file?.name,
      rows: selected.map((r) => ({
        date: r.date!,
        description: r.description,
        amountCents: r.amountCents!,
        categoryId: choices.get(r.line)?.categoryId ?? null,
        dedupeKey: r.dedupeKey,
      })),
    });
  };

  if (commit.isSuccess) {
    const { inserted, skippedDuplicates } = commit.data;
    return (
      <div className="space-y-4 rounded-xl border border-line bg-surface p-6 text-center" role="status">
        <p className="text-lg font-semibold">
          Imported {inserted} transaction{inserted === 1 ? '' : 's'}
        </p>
        {skippedDuplicates > 0 && <p className="text-sm text-ink-2">{skippedDuplicates} were already saved and were skipped.</p>}
        <Button onClick={reset}>Import another file</Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {!preview && (
        <label
          className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line-strong bg-surface px-6 py-12 text-center hover:border-accent"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            choose(e.dataTransfer.files[0]);
          }}
        >
          <span className="font-medium">Drop a bank statement CSV here, or click to choose one</span>
          <span className="text-sm text-ink-2">Any South African bank export works. You'll review everything before it's saved.</span>
          <input ref={inputRef} type="file" accept=".csv,.txt,text/csv" className="sr-only" onChange={(e) => choose(e.target.files?.[0])} />
          {previewMutation.isPending && <span className="mt-2 text-sm text-ink-2">Reading {file?.name}…</span>}
        </label>
      )}

      {!preview && (
        <p className="text-sm text-ink-2">
          No statement handy? Try a sample:{' '}
          <button type="button" className="font-medium text-accent-ink hover:underline" onClick={() => void loadSample('bank-statement-sample.csv', 'text/csv').then(choose)}>
            comma-separated statement
          </button>{' '}
          or{' '}
          <button type="button" className="font-medium text-accent-ink hover:underline" onClick={() => void loadSample('bank-export-debit-credit-sample.csv', 'text/csv').then(choose)}>
            debit/credit export
          </button>
          . They overlap, so importing both shows duplicate detection.
        </p>
      )}

      {fileError && <InlineError error={new Error(fileError)} />}
      {previewMutation.error && !preview && <InlineError error={previewMutation.error} />}

      {preview && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <p className="font-medium">{file?.name}</p>
              <p className="text-ink-2">
                {preview.detectedLayout ?? 'Columns not recognised'} · {preview.counts.new} new · {preview.counts.duplicate} already imported ·{' '}
                {preview.counts.invalid} skipped
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setShowMapping((s) => !s)}>
                {showMapping ? 'Hide column mapping' : 'Columns look wrong?'}
              </Button>
              <Button variant="secondary" onClick={reset}>
                Choose a different file
              </Button>
            </div>
          </div>

          {showMapping && (
            <MappingEditor preview={preview} busy={previewMutation.isPending} onApply={(m) => file && loadPreview(file, m)} />
          )}
          {previewMutation.error && <InlineError error={previewMutation.error} />}

          {preview.rows.length === 0 ? (
            <EmptyState
              title="No transactions found yet"
              body="We couldn't work out the columns in this file. Use the column mapping above to point us at the date, description and amount."
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="max-h-[32rem] overflow-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="sticky top-0 bg-page text-left text-muted">
                    <tr>
                      <th className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          aria-label="Select all new rows"
                          checked={selected.length > 0 && selected.length === preview.rows.filter((r) => r.status !== 'invalid').length}
                          onChange={(e) =>
                            setChoices((prev) => {
                              const next = new Map(prev);
                              for (const r of preview.rows) if (r.status !== 'invalid') next.set(r.line, { ...next.get(r.line)!, include: e.target.checked });
                              return next;
                            })
                          }
                        />
                      </th>
                      <th className="px-3 py-2.5 font-medium">Date</th>
                      <th className="px-3 py-2.5 font-medium">Description</th>
                      <th className="px-3 py-2.5 text-right font-medium">Amount</th>
                      <th className="px-3 py-2.5 font-medium">Category</th>
                      <th className="px-3 py-2.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r) => {
                      const choice = choices.get(r.line);
                      const invalid = r.status === 'invalid';
                      return (
                        <tr key={r.line} className={`border-t border-line ${invalid || !choice?.include ? 'text-muted' : ''}`}>
                          <td className="px-3 py-1.5">
                            <input
                              type="checkbox"
                              disabled={invalid}
                              checked={!invalid && Boolean(choice?.include)}
                              onChange={(e) => setChoice(r.line, { include: e.target.checked })}
                              aria-label={`Include line ${r.line}`}
                            />
                          </td>
                          <td className="tabular whitespace-nowrap px-3 py-1.5">{r.date ? dateLabel(r.date) : '—'}</td>
                          <td className="max-w-xs truncate px-3 py-1.5" title={r.description}>
                            {r.description || '—'}
                          </td>
                          <td className="px-3 py-1.5 text-right">{r.amountCents !== null ? <Money cents={r.amountCents} signed /> : '—'}</td>
                          <td className="px-3 py-1.5">
                            {!invalid && (
                              <CategorySelect
                                categories={categories.data ?? []}
                                value={choice?.categoryId ?? null}
                                onChange={(id) => setChoice(r.line, { categoryId: id })}
                                aria-label={`Category for line ${r.line}`}
                                className="py-1"
                              />
                            )}
                          </td>
                          <td className="px-3 py-1.5">
                            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusStyle[r.status]}`}>{statusLabel[r.status]}</span>
                            {r.reason && <span className="ml-2 text-xs text-muted">{r.reason}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3">
            {commit.error && <InlineError error={commit.error} />}
            <span className="text-sm text-ink-2">
              {selected.length} selected · {formatZar(selected.reduce((n, r) => n + (r.amountCents ?? 0), 0))} net
            </span>
            <Button onClick={save} busy={commit.isPending} disabled={selected.length === 0}>
              Save {selected.length} transaction{selected.length === 1 ? '' : 's'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
