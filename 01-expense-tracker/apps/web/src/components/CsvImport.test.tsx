// jsdom Blobs cannot be sent through fetch under Vitest, so file uploads run in happy-dom.
// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { CsvPreview, ImportCommit } from '@expense/shared';
import { apiError, baseHandlers, categories, renderWithProviders, server } from '../test/utils';
import { CsvImport } from './CsvImport';

const preview: CsvPreview = {
  detectedLayout: 'Header row, single amount column',
  headers: ['Date', 'Description', 'Amount'],
  mapping: { date: 0, description: 1, amount: 2 },
  sampleRows: [],
  counts: { new: 2, duplicate: 1, invalid: 1 },
  rows: [
    { line: 2, date: '2026-12-01', description: 'WOOLWORTHS', amountCents: -45000, suggestedCategoryId: categories[0]!.id, status: 'new', dedupeKey: 'a'.repeat(64) },
    { line: 3, date: '2026-12-02', description: 'UBER', amountCents: -9000, suggestedCategoryId: null, status: 'new', dedupeKey: 'b'.repeat(64) },
    { line: 4, date: '2026-12-02', description: 'NETFLIX', amountCents: -19900, suggestedCategoryId: null, status: 'duplicate', dedupeKey: 'c'.repeat(64), reason: 'Already imported' },
    { line: 5, date: null, description: 'Closing balance', amountCents: null, suggestedCategoryId: null, status: 'invalid', dedupeKey: null, reason: 'Unrecognised date' },
  ],
};

const csvFile = () => new File(['Date,Description,Amount\n2026-12-01,WOOLWORTHS,-450'], 'statement.csv', { type: 'text/csv' });

function fileInput(): HTMLInputElement {
  return document.querySelector('input[type=file]') as HTMLInputElement;
}

describe('CsvImport', () => {
  it('rejects the wrong file type before uploading anything', async () => {
    server.use(...baseHandlers());
    renderWithProviders(<CsvImport />);
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(fileInput(), new File(['x'], 'statement.pdf', { type: 'application/pdf' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a .csv file');
  });

  it('shows the server reason when a file is rejected', async () => {
    server.use(
      ...baseHandlers(),
      http.post('*/api/imports/csv/preview', () => apiError(400, "This doesn't look like a CSV file.", 'bad_upload')),
    );
    renderWithProviders(<CsvImport />);
    await userEvent.upload(fileInput(), csvFile());
    expect(await screen.findByRole('alert')).toHaveTextContent("doesn't look like a CSV");
  });

  it('pre-selects only new rows and saves the reviewed choices', async () => {
    let committed: ImportCommit | null = null;
    server.use(
      ...baseHandlers(),
      http.post('*/api/imports/csv/preview', () => HttpResponse.json(preview)),
      http.post('*/api/imports/commit', async ({ request }) => {
        committed = (await request.json()) as ImportCommit;
        return HttpResponse.json({ batchId: 'b1', inserted: 1, skippedDuplicates: 0 }, { status: 201 });
      }),
    );
    renderWithProviders(<CsvImport />);
    await userEvent.upload(fileInput(), csvFile());

    expect(await screen.findByText(/2 new · 1 already imported · 1 skipped/)).toBeInTheDocument();
    expect(screen.getByLabelText('Include line 2')).toBeChecked();
    expect(screen.getByLabelText('Include line 4')).not.toBeChecked();
    expect(screen.getByLabelText('Include line 5')).toBeDisabled();

    // Untick one row and categorise the other before saving.
    await userEvent.click(screen.getByLabelText('Include line 3'));
    await userEvent.selectOptions(screen.getByLabelText('Category for line 2'), 'Salary');
    await userEvent.click(screen.getByRole('button', { name: 'Save 1 transaction' }));

    expect(await screen.findByText('Imported 1 transaction')).toBeInTheDocument();
    await waitFor(() => expect(committed).not.toBeNull());
    expect(committed!.rows).toEqual([
      { date: '2026-12-01', description: 'WOOLWORTHS', amountCents: -45000, categoryId: categories[1]!.id, dedupeKey: 'a'.repeat(64) },
    ]);
  });

  it('opens column mapping when the layout is not recognised', async () => {
    server.use(
      ...baseHandlers(),
      http.post('*/api/imports/csv/preview', () =>
        HttpResponse.json({ ...preview, mapping: null, detectedLayout: null, rows: [], counts: { new: 0, duplicate: 0, invalid: 0 }, sampleRows: [['01/12/2026', 'Shop', '-10']] }),
      ),
    );
    renderWithProviders(<CsvImport />);
    await userEvent.upload(fileInput(), csvFile());
    expect(await screen.findByText('Tell us which column is which')).toBeInTheDocument();
    expect(screen.getByText('No transactions found yet')).toBeInTheDocument();
  });
});
