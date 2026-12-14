import { expect, it } from 'vitest'
import { folderSizes, ownedFolderSizes } from './folder-size'
import type { Folder } from './folder-store'

const folder = (id: string, parentId: string | null = null): Folder => ({id, parentId, name: id, color: 'cyan', createdAt: '', updatedAt: ''})

it('totals nested files, updates after moves, and handles empty folders', () => {
  const folders = [folder('root'), folder('child', 'root'), folder('empty')]
  expect(folderSizes(folders, {a: 'root', b: 'child'}, {a: 10, b: 25})).toEqual({root: 35, child: 25, empty: 0})
  expect(folderSizes(folders, {a: 'empty', b: 'child'}, {a: 10, b: 25})).toEqual({root: 25, child: 25, empty: 10})
})

it('does not present a partial total as complete and avoids cycles', () => {
  const folders = [folder('a', 'b'), folder('b', 'a')]
  expect(folderSizes(folders, {one: 'a', two: 'b'}, {one: 2, two: null})).toEqual({a: null, b: null})
  expect(folderSizes(folders, {one: 'a'}, {one: 2})).toEqual({a: 2, b: 2})
})


it('totals current files and ignores stale and trashed folder assignments', () => {
  const folders = [folder('simon'), folder('child', 'simon')]
  const locations = {signature: 'simon', code: 'simon', stale: 'simon', nested: 'child', trashed: 'child'}
  const files = [
    {id: 'signature', size: 30100},
    {id: 'code', size: 16100},
    {id: 'nested', size: 500},
    {id: 'trashed', size: 1000},
  ]
  expect(ownedFolderSizes(folders, locations, files, new Set(['trashed']))).toEqual({simon: 46700, child: 500})
})

it('does not hide an unknown size for a current file', () => {
  const folders = [folder('root'), folder('child', 'root')]
  expect(ownedFolderSizes(folders, {known: 'root', unknown: 'child'}, [
    {id: 'known', size: 12},
    {id: 'unknown', size: null},
  ], new Set())).toEqual({root: null, child: null})
})
