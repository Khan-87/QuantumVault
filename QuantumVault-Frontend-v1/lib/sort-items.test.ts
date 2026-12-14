import { expect, it } from 'vitest'
import { compareItems, compareFoldersFirst } from './sort-items'
const items = [
 {name:'file10',modified:'2024-01-02T00:00:00Z',size:20},
 {name:'file2',modified:'2024-01-01T00:00:00Z',size:5},
 {name:'missing',modified:'invalid',size:null},
]
it('sorts names naturally in both directions',()=>{
 expect([...items].sort((a,b)=>compareItems(a,b,'name','asc')).map(x=>x.name)).toEqual(['file2','file10','missing'])
 expect([...items].sort((a,b)=>compareItems(a,b,'name','desc')).map(x=>x.name)).toEqual(['missing','file10','file2'])
})
it('sorts by date and size while keeping unknown values last',()=>{
 for(const field of ['modified','size'] as const){
  expect([...items].sort((a,b)=>compareItems(a,b,field,'asc')).map(x=>x.name)).toEqual(['file2','file10','missing'])
  expect([...items].sort((a,b)=>compareItems(a,b,field,'desc')).map(x=>x.name)).toEqual(['file10','file2','missing'])
 }
})
it('orders files and folders together by their displayed sizes and names', () => {
 const mixed = [
  {name:'Z folder',modified:'2024-01-03T00:00:00Z',size:4},
  {name:'A file',modified:'2024-01-01T00:00:00Z',size:8},
  {name:'B folder',modified:'2024-01-02T00:00:00Z',size:12},
 ]
 expect([...mixed].sort((a,b)=>compareItems(a,b,'name','asc')).map(x=>x.name)).toEqual(['A file','B folder','Z folder'])
 expect([...mixed].sort((a,b)=>compareItems(a,b,'size','desc')).map(x=>x.name)).toEqual(['B folder','A file','Z folder'])
 expect([...mixed].sort((a,b)=>compareItems(a,b,'modified','asc')).map(x=>x.name)).toEqual(['A file','B folder','Z folder'])
})

it('keeps folders before files for every sort field and direction', () => {
 const mixed = [
  {name:'A file',modified:'2024-01-01',size:1,isFolder:false},
  {name:'Z folder',modified:'2024-01-03',size:3,isFolder:true},
  {name:'B folder',modified:'2024-01-02',size:2,isFolder:true},
  {name:'Z file',modified:'2024-01-04',size:4,isFolder:false},
 ]
 for (const field of ['name','modified','size'] as const) for (const direction of ['asc','desc'] as const) {
  const sorted = [...mixed].sort((a,b) => compareFoldersFirst(a,b,field,direction))
  expect(sorted.map(item => item.isFolder)).toEqual([true,true,false,false])
  expect(sorted.slice(0,2).map(item => item.name)).toEqual(direction === 'asc' ? ['B folder','Z folder'] : ['Z folder','B folder'])
  expect(sorted.slice(2).map(item => item.name)).toEqual(direction === 'asc' ? ['A file','Z file'] : ['Z file','A file'])
 }
})
