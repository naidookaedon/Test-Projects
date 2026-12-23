import { prisma } from '../db.js';
import { HttpError } from './errors.js';

/**
 * Confirm every given category id belongs to the user. Without this a client
 * could attach its transactions or budgets to another user's category.
 */
export async function assertCategoriesOwned(userId: string, ids: (string | null | undefined)[]): Promise<void> {
  const unique = [...new Set(ids.filter((id): id is string => typeof id === 'string'))];
  if (unique.length === 0) return;
  const owned = await prisma.category.count({ where: { userId, id: { in: unique } } });
  if (owned !== unique.length) throw new HttpError(400, 'invalid_category', 'Unknown category');
}
