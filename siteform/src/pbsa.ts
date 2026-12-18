import {area, defaults, endInset, length, levels, type Block, type Point} from './model.ts'

const roomTargets = {studio:17, bedroom:13}
const grid = 2.6
const partition = .2
const corridorWidth = 1.9
const roomsPerSide = 3
const minimumRoomDepth = 4.5
const coreFrontage = 5.5
const tolerance = 1e-7

type Room = {outline:Point[]; area:number}
type Cluster = {bedrooms:Room[]; kitchen:Room}
type Counts = {studios:number; clusterBedrooms:number; clusters:number; beds:number}
export type PbsaFloor = {
  studios:Room[]; clusters:Cluster[]; counts:Counts; nia:number
  corridor:Point[]; cores:Point[][]; coreArea:number; corridorArea:number
}
type PbsaResult = {ok:true; floors:PbsaFloor[]; counts:Counts}|{ok:false; reason:string}
const cached = new WeakMap<Block,PbsaResult>()

export function pbsaLayout(block:Block):PbsaResult|undefined {
  if(block.type!=='pbsa'||!block.pbsaSubdivision)return
  const existing=cached.get(block)
  if(existing)return existing
  const layout=solvePbsa(block)
  cached.set(block,layout)
  return layout
}

function solvePbsa(block:Block):PbsaResult {
  const start=block.line[0], end=block.line.at(-1)
  const span=start&&end?length(start,end):0
  if(!start||!end||span<tolerance)return {ok:false,reason:'Draw a straight frontage to subdivide this PBSA block.'}

  const along:Point=[(end[0]-start[0])/span,(end[1]-start[1])/span]
  const across:Point=[-along[1],along[0]]
  let lastStation=0
  for(const point of block.line){
    const dx=point[0]-start[0],dy=point[1]-start[1]
    const station=dx*along[0]+dy*along[1]
    if(Math.abs(dx*across[0]+dy*across[1])>tolerance||station<lastStation-tolerance)
      return {ok:false,reason:'PBSA subdivision currently needs a straight frontage.'}
    lastStation=station
  }

  const wall=defaults.external
  const corridorStart=(block.depth-corridorWidth)/2
  const corridorEnd=corridorStart+corridorWidth
  const roomDepth=corridorStart-wall-partition
  if(roomDepth<minimumRoomDepth)return {ok:false,reason:'This PBSA block is too shallow for two rows of rooms and a central corridor.'}

  const studioPitch=Math.max(grid,roomTargets.studio/roomDepth+partition)
  const bedroomDepth=Math.min(roomDepth,roomTargets.bedroom/(grid-partition))
  const bedroomPitch=roomTargets.bedroom/bedroomDepth+partition
  // Leave a full planning bay for a shared kitchen across the end façade.
  const clusterLength=roomsPerSide*bedroomPitch+grid
  const world=(points:Point[]):Point[]=>points.map(([x,y])=>
    [start[0]+x*along[0]+y*across[0],start[1]+x*along[1]+y*across[1]])
  const rectangle=(a:number,b:number,front:number,rear:number)=>world([[a,front],[b,front],[b,rear],[a,rear]])
  const bay=(a:number,b:number,side:number,depth=roomDepth):Room=>{
    const outline=side===0
      ?rectangle(a,b,wall,wall+depth)
      :rectangle(a,b,block.depth-wall-depth,block.depth-wall)
    return {outline,area:area(outline)}
  }
  const makeCluster=(a:number,b:number,atStart:boolean):Cluster=>{
    const kitchenOutline=atStart?rectangle(a,a+grid-partition,wall,block.depth-wall)
      :rectangle(b-grid+partition,b,wall,block.depth-wall)
    const bedroomStart=atStart?a+grid:a
    const bedrooms=[0,1].flatMap(side=>Array.from({length:roomsPerSide},(_,i)=>{
      const x=bedroomStart+i*bedroomPitch
      return bay(x,x+bedroomPitch-partition,side,bedroomDepth)
    }))
    return {bedrooms,kitchen:{outline:kitchenOutline,area:area(kitchenOutline)}}
  }

  const spans=levels(block).map((_,floor)=>{
    const [start,end]=endInset(block,floor)
    return {a:wall+start,b:span-wall-end}
  })
  const shortFloor=spans.findIndex(({a,b})=>b-a+tolerance<Math.max(coreFrontage,studioPitch))
  if(shortFloor>=0){
    const label=shortFloor?'Level '+shortFloor:'Ground floor'
    return {ok:false,reason:label+' is too short for a PBSA core and rooms.'}
  }

  // Pick one core position for the stack. Each candidate is where a full
  // cluster starts to fit, or the midpoint of the tightest permitted interval.
  const halfCore=coreFrontage/2
  const firstCentre=Math.max(...spans.map(({a})=>a+halfCore))
  const lastCentre=Math.min(...spans.map(({b})=>b-halfCore))
  if(firstCentre>lastCentre+tolerance)return {ok:false,reason:'The setbacks do not leave space for a continuous PBSA core.'}
  const middle=(firstCentre+lastCentre)/2
  const candidates=[middle,...spans.flatMap(({a,b})=>
    [a+halfCore+clusterLength,b-halfCore-clusterLength])]
  const clusterEnds=({a,b}:{a:number;b:number},centre:number)=>[
    centre-halfCore-a+tolerance>=clusterLength,
    b-centre-halfCore+tolerance>=clusterLength
  ]
  let centre=middle,best=-1
  for(const point of candidates){
    if(point<firstCentre-tolerance||point>lastCentre+tolerance)continue
    const count=spans.flatMap(limits=>clusterEnds(limits,point)).filter(Boolean).length
    if(count>best||count===best&&Math.abs(point-middle)<Math.abs(centre-middle)){
      centre=point
      best=count
    }
  }

  const floors:PbsaFloor[]=spans.map(({a,b})=>{
    const [firstCluster,lastCluster]=clusterEnds({a,b},centre)
    const left=a+(firstCluster?clusterLength:0),right=b-(lastCluster?clusterLength:0)
    const clusters:Cluster[]=[]
    if(firstCluster)clusters.push(makeCluster(a,left,true))
    if(lastCluster)clusters.push(makeCluster(right,b,false))

    const coreStart=centre-halfCore,coreEnd=centre+halfCore
    const core=bay(coreStart,coreEnd,0)
    const placeStudios=(from:number,to:number,side:number,alignEnd=false):Room[]=>{
      const count=Math.max(0,Math.floor((to-from+tolerance)/studioPitch))
      const first=alignEnd?to-count*studioPitch:from
      return Array.from({length:count},(_,index)=>{
        const x=first+index*studioPitch
        return bay(x,x+studioPitch-partition,side)
      })
    }
    const studios=[
      ...placeStudios(left,coreStart,0),
      ...placeStudios(coreEnd,right,0,true),
      ...placeStudios(left,right,1)
    ]
    const corridorEdge=(middleY:number,clusterY:number):Point[]=>{
      const edge:Point[]=[[left,middleY],[right,middleY]]
      if(Math.abs(clusterY-middleY)<tolerance)return [[a+(firstCluster?grid:0),middleY],[b-(lastCluster?grid:0),middleY]]
      if(firstCluster)edge.unshift([a+grid,clusterY],[left,clusterY])
      if(lastCluster)edge.push([right,clusterY],[b-grid,clusterY])
      return edge
    }
    const clusterCorridorStart=wall+bedroomDepth+partition
    const corridor=world([
      ...corridorEdge(corridorStart,clusterCorridorStart),
      ...corridorEdge(corridorEnd,block.depth-clusterCorridorStart).reverse()
    ])
    const clusterBedrooms=clusters.length*roomsPerSide*2
    return {
      studios,clusters,corridor,cores:[core.outline],coreArea:core.area,corridorArea:area(corridor),
      counts:{studios:studios.length,clusterBedrooms,clusters:clusters.length,beds:studios.length+clusterBedrooms},
      nia:studios.reduce((sum,room)=>sum+room.area,0)+clusters.reduce((sum,cluster)=>
        sum+cluster.kitchen.area+cluster.bedrooms.reduce((net,room)=>net+room.area,0),0)
    }
  })
  const counts=floors.reduce((total,{counts})=>({
    studios:total.studios+counts.studios,clusterBedrooms:total.clusterBedrooms+counts.clusterBedrooms,
    clusters:total.clusters+counts.clusters,beds:total.beds+counts.beds
  }),{studios:0,clusterBedrooms:0,clusters:0,beds:0})
  return {ok:true,floors,counts}
}
