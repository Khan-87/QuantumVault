import { describe, expect, it } from 'vitest'
import { folderShareMembers } from './folder-share-members'
import { type Folder } from './folder-store'

const folder = (id: string, parentId: string | null = null): Folder => ({ id, parentId, name: id, color: 'cyan', createdAt: '2026-01-01', updatedAt: '2026-01-01' })

describe('shared folder membership', () => {
  it('includes nested folders and their files without including siblings', () => {
    const result = folderShareMembers('root', [folder('root'), folder('child', 'root'), folder('nested', 'child'), folder('other')], { a: 'root', b: 'nested', c: 'other' })
    expect(result.folders.map(item => item.id)).toEqual(['root', 'child', 'nested'])
    expect(result.fileIds).toEqual(['a', 'b'])
    expect(result.fileFolders).toEqual({ a: 'root', b: 'nested' })
  })
  it('recomputes membership when files are added or moved', () => {
    const folders = [folder('root'), folder('child', 'root'), folder('other')]
    expect(folderShareMembers('root', folders, { a: 'other' }).fileIds).toEqual([])
    expect(folderShareMembers('root', folders, { a: 'child', b: 'root' }).fileIds).toEqual(['a', 'b'])
    expect(folderShareMembers('root', folders, { a: 'other', b: 'root' }).fileIds).toEqual(['b'])
  })
  it('handles malformed cycles and rejects an unknown root', () => {
    expect(folderShareMembers('a', [folder('a', 'b'), folder('b', 'a')], { f: 'b' }).fileIds).toEqual(['f'])
    expect(() => folderShareMembers('missing', [], {})).toThrow('Folder not found')
  })
})
