export type SortField = 'name' | 'modified' | 'size'
export type SortDirection = 'asc' | 'desc'

export interface SortableItem {
  name: string
  modified: string
  size: number | null | undefined
}

/** Unknown dates and sizes remain at the end in both directions. */
export function compareItems(a: SortableItem, b: SortableItem, field: SortField, direction: SortDirection): number {
  const nameOrder = a.name.localeCompare(b.name, undefined, {sensitivity: 'base', numeric: true})
  if (field === 'name') return direction === 'asc' ? nameOrder : -nameOrder
  const first = field === 'modified' ? Date.parse(a.modified) : a.size
  const second = field === 'modified' ? Date.parse(b.modified) : b.size
  const firstValid = typeof first === 'number' && Number.isFinite(first) && (field !== 'size' || first >= 0)
  const secondValid = typeof second === 'number' && Number.isFinite(second) && (field !== 'size' || second >= 0)
  if (!firstValid || !secondValid) return firstValid === secondValid ? nameOrder : firstValid ? -1 : 1
  return (first - second) * (direction === 'asc' ? 1 : -1) || nameOrder
}

/** Keep folders above files while sorting each group independently. */
export function compareFoldersFirst(a: SortableItem & {isFolder: boolean}, b: SortableItem & {isFolder: boolean}, field: SortField, direction: SortDirection): number {
  if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1
  return compareItems(a, b, field, direction)
}
