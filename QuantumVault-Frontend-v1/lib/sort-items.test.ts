import { expect, it } from 'vitest'
import { compareItems } from './sort-items'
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
