import { useState, type FormEvent } from 'react';
import type { Category, CategoryKind, RuleMatchType } from '@expense/shared';
import {
  useApplyRules,
  useCategories,
  useDeleteCategory,
  useDeleteRule,
  useRules,
  useSaveCategory,
  useSaveRule,
} from '../lib/queries';
import { CATEGORY_SWATCHES } from '../lib/palette';
import { Button, Card, CategoryDot, CategorySelect, EmptyState, ErrorState, Field, InlineError, Input, LoadingBlock, PageHeader, Select } from '../components/ui';

function ColourPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Colour">
      {CATEGORY_SWATCHES.map((s) => (
        <button
          key={s.light}
          type="button"
          role="radio"
          aria-checked={value === s.light}
          aria-label={s.name}
          onClick={() => onChange(s.light)}
          className={`size-7 rounded-full border-2 ${value === s.light ? 'border-ink' : 'border-transparent'}`}
          style={{ background: s.light }}
        />
      ))}
    </div>
  );
}

function CategoryForm({ existing, onDone }: { existing?: Category; onDone: () => void }) {
  const save = useSaveCategory();
  const [name, setName] = useState(existing?.name ?? '');
  const [colour, setColour] = useState<string>(existing?.colour ?? CATEGORY_SWATCHES[0].light);
  const [kind, setKind] = useState<CategoryKind>(existing?.kind ?? 'expense');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ id: existing?.id, name, colour, kind }, { onSuccess: onDone });
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg bg-page p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} autoFocus />
        </Field>
        <Field label="Type">
          <Select value={kind} onChange={(e) => setKind(e.target.value as CategoryKind)}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </Select>
        </Field>
      </div>
      <ColourPicker value={colour} onChange={setColour} />
      <InlineError error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" busy={save.isPending}>
          {existing ? 'Save' : 'Add category'}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Categories() {
  const categories = useCategories();
  const remove = useDeleteCategory();
  const [editing, setEditing] = useState<string | 'new' | null>(null);

  if (categories.isPending) return <LoadingBlock />;
  if (categories.isError) return <ErrorState error={categories.error} onRetry={() => void categories.refetch()} />;

  return (
    <Card
      title="Categories"
      action={
        editing !== 'new' && (
          <Button variant="secondary" onClick={() => setEditing('new')}>
            New category
          </Button>
        )
      }
    >
      {editing === 'new' && <CategoryForm onDone={() => setEditing(null)} />}
      <InlineError error={remove.error} />
      {categories.data.length === 0 && editing !== 'new' ? (
        <EmptyState title="No categories yet" body="Create categories like Groceries or Transport to group your spending." />
      ) : (
        <ul className="divide-y divide-line">
          {categories.data.map((c) =>
            editing === c.id ? (
              <li key={c.id} className="py-2">
                <CategoryForm existing={c} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
                <span className="flex items-center gap-2">
                  <CategoryDot colour={c.colour} />
                  <span className="font-medium">{c.name}</span>
                  <span className="text-xs text-muted">{c.kind === 'income' ? 'Income' : 'Expense'}</span>
                </span>
                <span className="flex gap-1">
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setEditing(c.id)}>
                    Edit
                  </Button>
                  <Button
                    variant="danger"
                    className="px-2 py-1 text-xs"
                    busy={remove.isPending && remove.variables === c.id}
                    onClick={() => remove.mutate(c.id)}
                    title="Transactions in this category become uncategorised"
                  >
                    Delete
                  </Button>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
    </Card>
  );
}

const matchLabels: Record<RuleMatchType, string> = { contains: 'contains', starts_with: 'starts with', equals: 'is exactly' };

function Rules() {
  const categories = useCategories();
  const rules = useRules();
  const saveRule = useSaveRule();
  const deleteRule = useDeleteRule();
  const apply = useApplyRules();
  const [pattern, setPattern] = useState('');
  const [matchType, setMatchType] = useState<RuleMatchType>('contains');
  const [categoryId, setCategoryId] = useState<string | null>(null);

  if (rules.isPending || categories.isPending) return <LoadingBlock />;
  if (rules.isError) return <ErrorState error={rules.error} onRetry={() => void rules.refetch()} />;
  if (categories.isError) return <ErrorState error={categories.error} onRetry={() => void categories.refetch()} />;
  const byId = new Map(categories.data.map((c) => [c.id, c]));

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!categoryId) return;
    saveRule.mutate({ pattern, matchType, categoryId, priority: 100 }, { onSuccess: () => setPattern('') });
  };

  return (
    <Card
      title="Auto-categorisation rules"
      action={
        <Button variant="secondary" busy={apply.isPending} onClick={() => apply.mutate()}>
          Apply to uncategorised
        </Button>
      }
    >
      <p className="mb-4 text-sm text-ink-2">
        Imported and new transactions are categorised by the first matching rule. When two rules match, the more specific one wins.
      </p>
      {apply.isSuccess && (
        <p role="status" className="mb-3 text-sm text-good-ink">
          Categorised {apply.data.updated} transaction(s). {apply.data.remaining} still uncategorised.
        </p>
      )}
      <InlineError error={apply.error ?? deleteRule.error} />

      <form onSubmit={add} className="mb-4 grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto] sm:items-end">
        <Field label="If the description">
          <Input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="e.g. woolworths" required maxLength={100} />
        </Field>
        <Select value={matchType} onChange={(e) => setMatchType(e.target.value as RuleMatchType)} aria-label="Match type">
          {Object.entries(matchLabels).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
        <Field label="Put it in">
          <CategorySelect categories={categories.data} value={categoryId} onChange={setCategoryId} allowNone={false} required />
        </Field>
        <Button type="submit" busy={saveRule.isPending} disabled={!categoryId || !pattern.trim()}>
          Add rule
        </Button>
      </form>
      <InlineError error={saveRule.error} />

      {rules.data.length === 0 ? (
        <EmptyState title="No rules yet" body='Add a rule like "description contains uber → Transport".' />
      ) : (
        <ul className="divide-y divide-line text-sm">
          {rules.data.map((r) => {
            const cat = byId.get(r.categoryId);
            return (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  Description {matchLabels[r.matchType]} <code className="rounded bg-page px-1.5 py-0.5">{r.pattern}</code> →{' '}
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <CategoryDot colour={cat?.colour} />
                    {cat?.name}
                  </span>
                </span>
                <Button variant="danger" className="px-2 py-1 text-xs" onClick={() => deleteRule.mutate(r.id)} aria-label={`Delete rule ${r.pattern}`}>
                  Delete
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export function CategoriesPage() {
  return (
    <>
      <PageHeader title="Categories & rules" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Categories />
        <Rules />
      </div>
    </>
  );
}
