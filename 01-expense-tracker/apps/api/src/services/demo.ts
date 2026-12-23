import { randomUUID } from 'node:crypto';
import { categorise, type Rule, type RuleMatchType } from '@expense/shared';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { toDbDate } from '../lib/dates.js';

/**
 * Each "Try the demo" click gets its own throwaway account seeded with six
 * months of realistic South African spending. Visitors never see each other's
 * edits, and accounts older than the demo TTL are deleted.
 */

// Colours are the validated categorical palette slots, so category identity
// stays distinguishable for colour-blind users.
const CATEGORIES = [
  { key: 'groceries', name: 'Groceries', colour: '#2a78d6', kind: 'expense' },
  { key: 'eating', name: 'Eating out', colour: '#eb6834', kind: 'expense' },
  { key: 'transport', name: 'Transport', colour: '#1baf7a', kind: 'expense' },
  { key: 'housing', name: 'Housing', colour: '#eda100', kind: 'expense' },
  { key: 'bills', name: 'Bills & subscriptions', colour: '#e87ba4', kind: 'expense' },
  { key: 'shopping', name: 'Shopping', colour: '#4a3aa7', kind: 'expense' },
  { key: 'health', name: 'Health', colour: '#e34948', kind: 'expense' },
  { key: 'salary', name: 'Salary', colour: '#008300', kind: 'income' },
] as const;

type CategoryKey = (typeof CATEGORIES)[number]['key'];

const RULES: [pattern: string, matchType: RuleMatchType, category: CategoryKey][] = [
  ['woolworths', 'contains', 'groceries'],
  ['checkers', 'contains', 'groceries'],
  ['pick n pay', 'contains', 'groceries'],
  ['spar', 'contains', 'groceries'],
  ['uber eats', 'contains', 'eating'],
  ['mr d', 'contains', 'eating'],
  ['nandos', 'contains', 'eating'],
  ['vida e caffe', 'contains', 'eating'],
  ['uber', 'contains', 'transport'],
  ['engen', 'contains', 'transport'],
  ['shell', 'contains', 'transport'],
  ['gautrain', 'contains', 'transport'],
  ['rent', 'starts_with', 'housing'],
  ['city power', 'contains', 'bills'],
  ['vodacom', 'contains', 'bills'],
  ['afrihost', 'contains', 'bills'],
  ['netflix', 'contains', 'bills'],
  ['spotify', 'contains', 'bills'],
  ['dstv', 'contains', 'bills'],
  ['clicks', 'contains', 'health'],
  ['dis-chem', 'contains', 'health'],
  ['discovery', 'contains', 'health'],
  ['takealot', 'contains', 'shopping'],
  ['mr price', 'contains', 'shopping'],
  ['salary', 'contains', 'salary'],
];

/** Small deterministic PRNG so every demo account looks the same. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface DemoTxn {
  date: string;
  description: string;
  amountCents: number;
}

/** Generate transactions for the six months ending on `today` (inclusive). */
export function generateDemoTransactions(today: Date): DemoTxn[] {
  const rand = mulberry32(20260101);
  const between = (min: number, max: number) => Math.round((min + rand() * (max - min)) * 100);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
  const txns: DemoTxn[] = [];
  const todayIso = today.toISOString().slice(0, 10);

  for (let offset = 5; offset >= 0; offset--) {
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - offset, 1));
    const year = first.getUTCFullYear();
    const month = first.getUTCMonth();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const day = (d: number) =>
      new Date(Date.UTC(year, month, Math.min(d, daysInMonth))).toISOString().slice(0, 10);
    const add = (d: number, description: string, amountCents: number) => {
      const date = day(d);
      if (date <= todayIso) txns.push({ date, description, amountCents });
    };

    // Paid on the 1st so the current month never opens with zero income.
    add(1, 'SALARY ACME SOFTWARE (PTY) LTD', 2_850_000);
    add(1, 'RENT DEBIT ORDER - SEA POINT FLAT', -850_000);
    add(3, 'DISCOVERY HEALTH DEBIT ORDER', -145_000);
    add(5, 'CITY POWER PREPAID ELECTRICITY', -between(650, 950));
    add(6, 'VODACOM CONTRACT', -39_900);
    add(7, 'AFRIHOST FIBRE', -54_900);
    add(8, 'NETFLIX.COM', -19_900);
    add(8, 'SPOTIFY P1234567', -7_999);
    add(9, 'DSTV SUBSCRIPTION', -42_900);

    const shops = ['WOOLWORTHS CAVENDISH', 'CHECKERS HYPER', 'PICK N PAY CLAREMONT', 'SPAR KLOOF ST'];
    for (let i = 0; i < 8; i++) add(2 + i * 3 + Math.floor(rand() * 2), pick(shops), -between(180, 1150));

    const food = ['UBER EATS ORDER', 'MR D FOOD', 'NANDOS GARDENS', 'VIDA E CAFFE'];
    for (let i = 0; i < 6; i++) add(3 + i * 4 + Math.floor(rand() * 3), pick(food), -between(45, 340));

    for (let i = 0; i < 6; i++) add(2 + i * 5, 'UBER TRIP HELP.UBER.COM', -between(55, 190));
    add(10, 'ENGEN SEA POINT', -between(650, 900));
    add(24, 'SHELL ULTRA CITY N1', -between(650, 900));

    add(12 + Math.floor(rand() * 10), pick(['CLICKS SEA POINT', 'DIS-CHEM CANAL WALK']), -between(90, 480));
    add(15 + Math.floor(rand() * 10), pick(['TAKEALOT.COM', 'MR PRICE V&A']), -between(250, 1400));

    // A few lines no rule matches, so the "uncategorised" flow has something to show.
    add(14, 'ATM WITHDRAWAL SEA POINT', -between(300, 600));
    add(20, 'EFT TO T MOKOENA', -between(150, 500));
  }

  return txns.sort((a, b) => a.date.localeCompare(b.date));
}

const roundTo = (cents: number, step: number) => Math.max(step, Math.round(cents / step) * step);

export async function deleteExpiredDemoUsers(now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - config.demoTtlHours * 3600 * 1000);
  const { count } = await prisma.user.deleteMany({ where: { isDemo: true, createdAt: { lt: cutoff } } });
  return count;
}

export async function createDemoUser(now: Date) {
  await deleteExpiredDemoUsers(now);

  return prisma.$transaction(async (tx) => {
    const id = randomUUID();
    const user = await tx.user.create({
      data: {
        id,
        email: `demo-${id}@demo.invalid`,
        name: 'Demo User',
        // Not a valid argon2 hash, so no password can ever log in to it.
        passwordHash: '!demo',
        isDemo: true,
      },
    });

    const categoryIds = {} as Record<CategoryKey, string>;
    for (const c of CATEGORIES) {
      const created = await tx.category.create({
        data: { userId: id, name: c.name, colour: c.colour, kind: c.kind },
      });
      categoryIds[c.key] = created.id;
    }

    const rules: Rule[] = RULES.map(([pattern, matchType, key]) => ({
      id: randomUUID(),
      pattern,
      matchType,
      categoryId: categoryIds[key],
      priority: 100,
    }));
    await tx.rule.createMany({ data: rules.map((r) => ({ ...r, userId: id })) });

    const txns = generateDemoTransactions(now);
    await tx.transaction.createMany({
      data: txns.map((t) => ({
        userId: id,
        date: toDbDate(t.date),
        description: t.description,
        amountCents: t.amountCents,
        categoryId: categorise(rules, t.description),
        source: 'csv' as const,
      })),
    });

    // Budgets for the current month, sized so the dashboard shows one budget
    // over its limit, one near it, and the rest comfortably within.
    const month = now.toISOString().slice(0, 7);
    const spent = (key: CategoryKey) =>
      -txns
        .filter((t) => t.date.startsWith(month) && categorise(rules, t.description) === categoryIds[key])
        .reduce((sum, t) => sum + t.amountCents, 0);

    const budgets: [CategoryKey, number][] = [
      ['groceries', roundTo(spent('groceries') * 1.4, 50_000)],
      ['eating', roundTo(spent('eating') * 0.85, 10_000)],
      ['transport', roundTo(spent('transport') / 0.88, 10_000)],
      ['bills', roundTo(spent('bills') * 1.25, 10_000)],
      ['shopping', 200_000],
    ];
    await tx.budget.createMany({
      data: budgets.map(([key, limitCents]) => ({
        userId: id,
        categoryId: categoryIds[key],
        month,
        limitCents,
        alertThreshold: 80,
      })),
    });

    return user;
  });
}
