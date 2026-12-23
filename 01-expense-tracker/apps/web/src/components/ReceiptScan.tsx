import { useEffect, useRef, useState, type FormEvent } from 'react';
import { categorise } from '@expense/shared';
import { checkReceiptDuplicates, useCategories, useCommitImport, useRules, type PossibleDuplicate } from '../lib/queries';
import { parseReceiptText, receiptFileProblem } from '../lib/receipt';
import { loadSample } from '../lib/samples';
import { dateLabel, formatZar, parseZarAmount } from '../lib/format';
import { errorMessage } from '../lib/api';
import { Button, CategorySelect, Field, InlineError, Input } from './ui';

type Phase =
  | { kind: 'idle' }
  | { kind: 'reading'; progress: number; status: string }
  | { kind: 'review' }
  | { kind: 'saved'; description: string; amountCents: number };

/** Run OCR in the browser. Loaded on demand so the engine only downloads when someone scans. */
async function recognise(file: File, onProgress: (p: number, status: string) => void): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, {
    logger: (m: { status: string; progress: number }) => onProgress(m.progress, m.status),
  });
  try {
    const { data } = await worker.recognize(file);
    return data.text;
  } finally {
    await worker.terminate();
  }
}

export function ReceiptScan() {
  const categories = useCategories();
  const rules = useRules();
  const commit = useCommitImport();
  const inputRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [error, setError] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [rawText, setRawText] = useState('');
  const [form, setForm] = useState({ merchant: '', date: '', total: '', categoryId: null as string | null });
  const [duplicates, setDuplicates] = useState<PossibleDuplicate[] | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => () => void (imageUrl && URL.revokeObjectURL(imageUrl)), [imageUrl]);

  const start = async (file: File | undefined) => {
    if (!file) return;
    const problem = receiptFileProblem(file);
    setError(problem);
    if (problem) return;

    setImageUrl(URL.createObjectURL(file));
    setDuplicates(null);
    commit.reset();
    setPhase({ kind: 'reading', progress: 0, status: 'Loading text recognition' });
    try {
      const text = await recognise(file, (progress, status) =>
        setPhase({ kind: 'reading', progress, status: status === 'recognizing text' ? 'Reading the receipt' : 'Loading text recognition' }),
      );
      const fields = parseReceiptText(text);
      setRawText(text);
      setForm({
        merchant: fields.merchant,
        date: fields.date ?? new Date().toISOString().slice(0, 10),
        total: fields.totalCents !== null ? (fields.totalCents / 100).toFixed(2) : '',
        categoryId: fields.merchant ? categorise(rules.data ?? [], fields.merchant) : null,
      });
      if (!fields.merchant && fields.totalCents === null) {
        setError("We couldn't read much from that photo. Fill in the details yourself, or try a clearer, well-lit photo.");
      }
      setPhase({ kind: 'review' });
    } catch (err) {
      setError(`Text recognition failed: ${errorMessage(err)}. Check your connection and try again.`);
      setPhase({ kind: 'idle' });
    }
  };

  const reset = () => {
    setPhase({ kind: 'idle' });
    setError(null);
    setImageUrl(null);
    setDuplicates(null);
    commit.reset();
    if (inputRef.current) inputRef.current.value = '';
  };

  const cents = parseZarAmount(form.total);
  const totalError = form.total && (cents === null || cents <= 0) ? 'Enter the total, e.g. 451.48' : undefined;

  const save = async (e: FormEvent, force = false) => {
    e.preventDefault();
    if (cents === null || cents <= 0 || !form.merchant.trim()) return;
    const amountCents = -Math.abs(cents);

    // Warn before saving something the bank statement may already include.
    if (!force) {
      setChecking(true);
      try {
        const found = await checkReceiptDuplicates(form.date, amountCents);
        if (found.length > 0) {
          setDuplicates(found);
          return;
        }
      } catch {
        // If the check itself fails, don't block saving.
      } finally {
        setChecking(false);
      }
    }

    commit.mutate(
      {
        source: 'receipt',
        rows: [{ date: form.date, description: form.merchant.trim(), amountCents, categoryId: form.categoryId }],
      },
      { onSuccess: () => setPhase({ kind: 'saved', description: form.merchant.trim(), amountCents }) },
    );
  };

  if (phase.kind === 'saved') {
    return (
      <div className="space-y-4 rounded-xl border border-line bg-surface p-6 text-center" role="status">
        <p className="text-lg font-semibold">Saved {phase.description}</p>
        <p className="text-sm text-ink-2">{formatZar(phase.amountCents)}</p>
        <Button onClick={reset}>Scan another receipt</Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {phase.kind === 'idle' && (
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line-strong bg-surface px-6 py-12 text-center hover:border-accent">
          <span className="font-medium">Take or choose a photo of a receipt</span>
          <span className="text-sm text-ink-2">Text is read on your device. The photo is never uploaded.</span>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="sr-only"
            onChange={(e) => void start(e.target.files?.[0])}
          />
        </label>
      )}

      {phase.kind === 'idle' && (
        <p className="text-sm text-ink-2">
          No receipt nearby?{' '}
          <button type="button" className="font-medium text-accent-ink hover:underline" onClick={() => void loadSample('receipt-sample.png', 'image/png').then(start)}>
            Scan a sample receipt
          </button>
        </p>
      )}

      {error && <InlineError error={new Error(error)} />}

      {phase.kind === 'reading' && (
        <div className="space-y-2 rounded-xl border border-line bg-surface p-6" role="status">
          <p className="text-sm font-medium">{phase.status}…</p>
          <div className="h-2 overflow-hidden rounded-full bg-line">
            <div className="h-full bg-accent transition-all" style={{ width: `${Math.round(phase.progress * 100)}%` }} />
          </div>
          <p className="text-xs text-ink-2">The first scan downloads the recognition engine, so it takes a little longer.</p>
        </div>
      )}

      {phase.kind === 'review' && (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-3">
            {imageUrl && <img src={imageUrl} alt="Receipt photo" className="max-h-96 w-full rounded-lg border border-line object-contain" />}
            <details className="text-sm">
              <summary className="cursor-pointer text-ink-2">Text we read from the photo</summary>
              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-page p-3 text-xs">{rawText || '(nothing)'}</pre>
            </details>
          </div>

          <form onSubmit={(e) => void save(e)} className="space-y-4">
            <p className="text-sm text-ink-2">Check what we found and fix anything that's wrong before saving.</p>
            <Field label="Merchant">
              <Input value={form.merchant} onChange={(e) => setForm({ ...form, merchant: e.target.value })} required maxLength={200} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date">
                <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
              </Field>
              <Field label="Total (R)" error={totalError}>
                <Input inputMode="decimal" value={form.total} onChange={(e) => setForm({ ...form, total: e.target.value })} required />
              </Field>
            </div>
            <Field label="Category">
              <CategorySelect categories={categories.data ?? []} value={form.categoryId} onChange={(id) => setForm({ ...form, categoryId: id })} />
            </Field>

            {duplicates && (
              <div role="alert" className="space-y-2 rounded-lg bg-warning-wash p-3 text-sm">
                <p className="font-medium text-warning-ink">This might already be saved</p>
                <ul className="list-inside list-disc text-ink-2">
                  {duplicates.map((d) => (
                    <li key={d.id}>
                      {dateLabel(d.date)} · {d.description} · {formatZar(d.amountCents)}
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2">
                  <Button type="button" variant="secondary" onClick={(e) => void save(e, true)} busy={commit.isPending}>
                    Save anyway
                  </Button>
                  <Button type="button" variant="ghost" onClick={reset}>
                    Discard
                  </Button>
                </div>
              </div>
            )}

            <InlineError error={commit.error} />

            {!duplicates && (
              <div className="flex gap-2">
                <Button type="submit" busy={checking || commit.isPending} disabled={Boolean(totalError) || !form.merchant.trim() || !form.total}>
                  Save transaction
                </Button>
                <Button type="button" variant="ghost" onClick={reset}>
                  Cancel
                </Button>
              </div>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
