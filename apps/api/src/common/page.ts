/**
 * Keyset pagination. Query `limit + 1` rows after the cursor; the extra one only shows
 * that there is a next page. Unlike OFFSET, deep pages stay fast, and rows added
 * meanwhile cannot shift items between pages.
 */
export function page<T, C>(rows: T[], limit: number, cursorOf: (row: T) => C) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last ? cursorOf(last) : null };
}
