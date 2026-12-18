import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {area,blockStats,csv,development,footprints,floorOutline,newBlock,type Block} from '../src/model.ts'
import {pbsaLayout} from '../src/pbsa.ts'
import {blankProject} from '../src/project.ts'

const project=blankProject()
const block:Block={...newBlock(project,'pbsa',[[0,0],[60,0]]),pbsaSubdivision:true}

test('PBSA puts six-bedroom clusters and kitchens at both ends of a double-loaded studio floor',()=>{
  const layout=pbsaLayout(block)
  assert.ok(layout?.ok)
  for(const floor of layout.floors){
    assert.equal(floor.clusters.length,2)
    assert.ok(floor.studios.some(room=>room.outline[0][1]<block.depth/2))
    assert.ok(floor.studios.some(room=>room.outline[0][1]>block.depth/2))
    assert.ok(floor.studios.every(room=>room.area>=17-1e-7))
    for(const cluster of floor.clusters){
      assert.equal(cluster.bedrooms.length,6)
      const [front,right,rear]=cluster.kitchen.outline
      assert.ok(front[1]>block.depth/2&&rear[1]<=block.depth-.6+1e-7)
      assert.ok(Math.abs(right[0]-front[0]-5)<1e-7)
      assert.ok(cluster.bedrooms.every(room=>Math.abs(room.area-13)<1e-7))
    }
    assert.equal(floor.clusters[0].kitchen.outline[0][0],.6)
    assert.ok(Math.abs(floor.clusters[1].kitchen.outline[1][0]-59.4)<1e-7)
    assert.equal(floor.counts.beds,floor.studios.length+12)
  }
  const scheme={...project,blocks:[block]}
  assert.equal(development(scheme).studentBeds,layout.counts.beds)
  assert.equal(development(scheme).homes,0)
  assert.match(csv(scheme),/"Student beds","Studios","Cluster bedrooms","Clusters"/)
  assert.ok(blockStats(block,scheme).nia!>0)
})

test('PBSA adapts to rotated setbacks and keeps its core aligned through the stack',()=>{
  const stepped:Block={...block,line:[[0,0],[36,48]],setbacks:[[0,0],[0,0],[18,12],[18,12]]}
  const layout=pbsaLayout(stepped)
  assert.ok(layout?.ok)
  const outline=footprints(stepped,project.targets)[0]
  assert.ok(layout.floors[0].counts.beds>layout.floors[3].counts.beds)
  for(const [i,floor] of layout.floors.entries()){
    const lower=layout.floors[i-1]
    if(lower)for(const core of floor.cores)assert.ok(lower.cores.some(candidate=>
      candidate.every(([x,y],j)=>Math.abs(x-core[j][0])+Math.abs(y-core[j][1])<1e-7)))
    const plate=floorOutline(stepped,outline,i)
    assert.ok(floor.nia+floor.coreArea+floor.corridorArea<=area(plate))
    for(const room of [...floor.studios,...floor.clusters.flatMap(cluster=>[cluster.kitchen,...cluster.bedrooms])]){
      for(const [x,y] of room.outline){
        const station=x*.6+y*.8
        const depth=-x*.8+y*.6
        assert.ok(station>=(i>=2?18:0)+.6-1e-7)
        assert.ok(station<=60-(i>=2?12:0)-.6+1e-7)
        assert.ok(depth>=.6-1e-7&&depth<=stepped.depth-.6+1e-7)
      }
    }
  }
})

test('PBSA falls back to studios on short floors and reports unsuitable footprints',()=>{
  const short=pbsaLayout({...block,line:[[0,0],[12,0]]})
  assert.ok(short?.ok)
  assert.equal(short.counts.clusters,0)
  assert.ok(short.counts.studios>0)
  assert.equal(pbsaLayout({...block,depth:8})?.ok,false)
  assert.equal(pbsaLayout({...block,line:[[0,0],[20,0],[20,40]]})?.ok,false)
  assert.equal(pbsaLayout({...block,pbsaSubdivision:undefined}),undefined)
})


test('PBSA adds cores when shared corridor routes exceed the kit limits',()=>{
  for(const [span,cores] of [[18,1],[60,2],[200,4]]){
    const layout=pbsaLayout({...block,line:[[0,0],[span,0]]})
    assert.ok(layout?.ok)
    for(const floor of layout.floors){
      assert.equal(floor.cores.length,cores)
      for(const route of floor.travelRoutes)
        assert.ok(route.distance<=(route.betweenCores?35:9)+1e-7)
    }
  }
})


test('PBSA size and mix settings update room layouts and scheduled beds',()=>{
  const baseline=pbsaLayout(block,project)
  const smallerStudios={...project,pbsaSettings:{studioArea:14,bedroomArea:13,studioShare:100}}
  const studioLayout=pbsaLayout(block,smallerStudios)
  assert.ok(baseline?.ok&&studioLayout?.ok)
  assert.equal(studioLayout.counts.clusters,0)
  assert.ok(studioLayout.counts.studios>baseline.counts.studios)
  assert.ok(studioLayout.floors[0].studios.every(room=>room.area>=14-1e-7))

  const clusterScheme={...project,pbsaSettings:{studioArea:20,bedroomArea:15,studioShare:0},blocks:[block]}
  const clusterLayout=pbsaLayout(block,clusterScheme)
  assert.ok(clusterLayout?.ok)
  assert.ok(clusterLayout.counts.clusters>0)
  assert.ok(clusterLayout.floors[0].clusters[0].bedrooms.every(room=>Math.abs(room.area-15)<1e-7))
  assert.equal(development(clusterScheme).studentBeds,clusterLayout.counts.beds)
})

test('PBSA ground floor uses leave upper student rooms and report their areas',()=>{
  const scheme={...project,pbsaSettings:{studioArea:17,bedroomArea:13,studioShare:70,commercial:50,communal:50},blocks:[block]}
  const layout=pbsaLayout(block,scheme)
  assert.ok(layout?.ok)
  assert.equal(layout.floors[0].uses.length,2)
  assert.equal(layout.floors[0].counts.beds,0)
  assert.ok(layout.floors[1].counts.beds>0)
  assert.equal(development(scheme).studentBeds,layout.counts.beds)
  const partial=pbsaLayout(block,{pbsaSettings:{...scheme.pbsaSettings,commercial:25,communal:25}})
  assert.ok(partial?.ok)
  assert.ok(partial.floors[0].counts.beds>0)
})

test('PBSA opens saved projects with incomplete or invalid room settings',()=>{
  const saved={...block,pbsaSubdivision:true}
  const incomplete={...project,pbsaSettings:{studioArea:19} as any}
  const layout=pbsaLayout(saved,incomplete)
  assert.ok(layout?.ok)
  assert.ok(layout.floors.every(floor=>Number.isFinite(floor.nia)))
  const invalid={...project,pbsaSettings:{studioArea:0,bedroomArea:NaN,studioShare:Infinity,commercial:NaN,communal:0}}
  const recovered=pbsaLayout(saved,invalid)
  assert.ok(recovered?.ok)
  assert.ok(recovered.floors.every(floor=>Number.isFinite(floor.nia)))
})

test('a lower studio target adds internal cluster pairs without occupying core bays',()=>{
  const longBlock={...block,line:[[0,0],[130,0]] as Block['line']}
  const solve=(studioShare:number)=>pbsaLayout(longBlock,{pbsaSettings:{
    studioArea:17,bedroomArea:13,studioShare,commercial:0,communal:0
  }})
  const higher=solve(85),lower=solve(30)
  assert.ok(higher?.ok&&lower?.ok)
  assert.ok(lower.counts.clusters>higher.counts.clusters)
  assert.ok(lower.floors[0].clusters.length>=4)
  for(const floor of lower.floors)
    for(const cluster of floor.clusters)
      for(const room of [...cluster.bedrooms,cluster.kitchen])
        for(const core of floor.cores)
          assert.ok(room.outline[1][0]<=core[0][0]+1e-7||room.outline[0][0]>=core[1][0]-1e-7)
  const totals=development({...project,blocks:[longBlock]})
  assert.ok(totals.studentBeds>0)
  assert.equal(totals.units,totals.studentBeds)
})
