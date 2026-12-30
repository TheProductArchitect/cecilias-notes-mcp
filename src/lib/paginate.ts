/** One window of a list, plus where the next one starts if there is more. */
export function paginate<T, K extends string>(
  items: T[], offset = 0, limit: number, key: K
): Record<K, T[]> & { next_offset?: number } {
  const slice = items.slice(offset, offset + limit)
  const end = offset + slice.length
  return {
    [key]: slice,
    ...(slice.length > 0 && end < items.length ? { next_offset: end } : {})
  } as Record<K, T[]> & { next_offset?: number }
}
