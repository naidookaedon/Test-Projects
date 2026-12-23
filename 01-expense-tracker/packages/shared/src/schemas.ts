import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
const cents = z.number().int().safe();
const hexColour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #3b82f6');

// ---- Auth ---------------------------------------------------------------

export const registerSchema = z.object({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  password: z.string().min(8, 'At least 8 characters').max(128),
  name: z.string().trim().min(1).max(80),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export interface User {
  id: string;
  email: string;
  name: string;
  isDemo: boolean;
}

// ---- Categories ---------------------------------------------------------

export const categoryKinds = ['expense', 'income'] as const;
export type CategoryKind = (typeof categoryKinds)[number];

export const categoryInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  colour: hexColour,
  kind: z.enum(categoryKinds).default('expense'),
});
export type CategoryInput = z.infer<typeof categoryInputSchema>;

export interface Category {
  id: string;
  name: string;
  colour: string;
  kind: CategoryKind;
}

// ---- Auto-categorisation rules -----------------------------------------

export const ruleMatchTypes = ['contains', 'starts_with', 'equals'] as const;
export type RuleMatchType = (typeof ruleMatchTypes)[number];

export const ruleInputSchema = z.object({
  pattern: z.string().trim().min(1).max(100),
  matchType: z.enum(ruleMatchTypes).default('contains'),
  categoryId: z.uuid(),
  priority: z.number().int().min(0).max(1000).default(100),
});
export type RuleInput = z.infer<typeof ruleInputSchema>;

export interface Rule {
  id: string;
  pattern: string;
  matchType: RuleMatchType;
  categoryId: string;
  priority: number;
}

// ---- Transactions -------------------------------------------------------

export const transactionSources = ['manual', 'csv', 'receipt'] as const;
export type TransactionSource = (typeof transactionSources)[number];

export const transactionInputSchema = z.object({
  date: isoDate,
  description: z.string().trim().min(1).max(200),
  amountCents: cents.refine((v) => v !== 0, 'Amount cannot be zero'),
  categoryId: z.uuid().nullable().default(null),
  notes: z.string().trim().max(500).nullable().default(null),
});
export type TransactionInput = z.infer<typeof transactionInputSchema>;

// Spelled out rather than .partial() so the create schema's defaults never
// fill in fields a PATCH left out (which would wipe categoryId and notes).
export const transactionUpdateSchema = z.object({
  date: isoDate.optional(),
  description: z.string().trim().min(1).max(200).optional(),
  amountCents: cents.refine((v) => v !== 0, 'Amount cannot be zero').optional(),
  categoryId: z.uuid().nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});
export type TransactionUpdate = z.infer<typeof transactionUpdateSchema>;

export const transactionQuerySchema = z.object({
  month: monthKey.optional(),
  categoryId: z.union([z.uuid(), z.literal('uncategorised')]).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type TransactionQuery = z.infer<typeof transactionQuerySchema>;

export interface Transaction {
  id: string;
  date: string;
  description: string;
  amountCents: number;
  categoryId: string | null;
  notes: string | null;
  source: TransactionSource;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

// ---- Imports (CSV and receipts) ----------------------------------------

/** A row the user has reviewed and approved for saving. */
export const importRowSchema = z.object({
  date: isoDate,
  description: z.string().trim().min(1).max(200),
  amountCents: cents.refine((v) => v !== 0, 'Amount cannot be zero'),
  categoryId: z.uuid().nullable(),
  /** Fingerprint from the preview step, used to skip re-imported statement lines. */
  dedupeKey: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
});
export type ImportRow = z.infer<typeof importRowSchema>;

export const importCommitSchema = z.object({
  source: z.enum(['csv', 'receipt']),
  fileName: z.string().max(255).optional(),
  rows: z.array(importRowSchema).min(1).max(5000),
});
export type ImportCommit = z.infer<typeof importCommitSchema>;

export const columnMappingSchema = z.object({
  date: z.number().int().min(0),
  description: z.number().int().min(0),
  /** Either a single signed amount column... */
  amount: z.number().int().min(0).optional(),
  /** ...or separate debit and credit columns. */
  debit: z.number().int().min(0).optional(),
  credit: z.number().int().min(0).optional(),
}).refine(
  (m) => m.amount !== undefined || m.debit !== undefined || m.credit !== undefined,
  'Map an amount column, or debit/credit columns',
);
export type ColumnMapping = z.infer<typeof columnMappingSchema>;

export type PreviewStatus = 'new' | 'duplicate' | 'invalid';

export interface PreviewRow {
  /** 1-based line in the source file, for error messages. */
  line: number;
  date: string | null;
  description: string;
  amountCents: number | null;
  suggestedCategoryId: string | null;
  status: PreviewStatus;
  dedupeKey: string | null;
  /** Why a row is invalid or which existing record it duplicates. */
  reason?: string;
}

export interface CsvPreview {
  detectedLayout: string | null;
  headers: string[];
  mapping: ColumnMapping | null;
  rows: PreviewRow[];
  /** First few raw data rows, for the manual column-mapping step. */
  sampleRows: string[][];
  counts: Record<PreviewStatus, number>;
}

export interface ImportResult {
  inserted: number;
  skippedDuplicates: number;
}

// ---- Budgets and dashboard ---------------------------------------------

export const budgetInputSchema = z.object({
  categoryId: z.uuid(),
  month: monthKey,
  limitCents: cents.positive(),
  /** Percentage of the limit at which a warning alert fires. */
  alertThreshold: z.number().int().min(1).max(100).default(80),
});
export type BudgetInput = z.infer<typeof budgetInputSchema>;

export interface BudgetStatus {
  id: string;
  categoryId: string;
  month: string;
  limitCents: number;
  spentCents: number;
  alertThreshold: number;
  state: 'ok' | 'warning' | 'over';
}

export interface Alert {
  budgetId: string;
  categoryId: string;
  categoryName: string;
  state: 'warning' | 'over';
  spentCents: number;
  limitCents: number;
  percentUsed: number;
}

export interface DashboardSummary {
  month: string;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  byCategory: { categoryId: string | null; name: string; colour: string; spentCents: number }[];
  /** Last six months of income vs expenses, oldest first. */
  trend: { month: string; incomeCents: number; expenseCents: number }[];
  budgets: BudgetStatus[];
  alerts: Alert[];
  transactionCount: number;
}

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}
