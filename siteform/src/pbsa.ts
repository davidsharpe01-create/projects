import {area, defaults, endInset, length, levels, type Block, type Point} from './model.ts'

const roomTargets = {studio:17, bedroom:13}
const grid = 2.6
const partition = .2
const corridorWidth = 1.9
const clusterBedroomsPerEnd = 6
const livingBays = 2
// PBSA kit, Fire Principles – Building (page 11).
const deadEndLimit = 9
const twoDirectionLimit = 35
const minimumRoomDepth = 4.5
const coreFrontage = 5.5
const tolerance = 1e-7

type Room = {outline:Point[]; area:number}
type Cluster = {bedrooms:Room[]; kitchen:Room}
type TravelRoute = {points:Point[]; distance:number; betweenCores:boolean}
type Counts = {studios:number; clusterBedrooms:number; clusters:number; beds:number}
export type PbsaFloor = {
  studios:Room[]; clusters:Cluster[]; counts:Counts; nia:number
  corridor:Point[]; cores:Point[][]; coreArea:number; corridorArea:number; travelRoutes:TravelRoute[]; clusterEntrances:Point[][]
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
  const clusterBays=(clusterBedroomsPerEnd+livingBays)/2
  const clusterLength=clusterBays*bedroomPitch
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
    const livingStart=atStart?a:b-livingBays*bedroomPitch
    const kitchen=atStart?bay(livingStart,livingStart+livingBays*bedroomPitch-partition,1)
      :bay(livingStart+partition,b,1)
    const bedrooms=[0,1].flatMap(side=>{
      const bays=side===0?clusterBays:clusterBays-livingBays
      const from=side===1&&atStart?a+livingBays*bedroomPitch:a
      return Array.from({length:bays},(_,i)=>{
        const x=from+i*bedroomPitch
        return bay(x,x+bedroomPitch-partition,side,bedroomDepth)
      })
    })
    return {bedrooms,kitchen}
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

  // Work down the stack so a stair introduced above continues to ground.
  // End clusters have their own access off the shared corridor.
  const halfCore=coreFrontage/2
  const storeys:{left:number; right:number; firstCluster:boolean; lastCluster:boolean; centres:number[]}[]=[]
  let inherited:number[]=[]
  for(let floor=spans.length-1;floor>=0;floor--){
    const {a,b}=spans[floor]
    const options=[[true,true],[true,false],[false,true],[false,false]]
    for(const [firstCluster,lastCluster] of options){
      const left=a+(firstCluster?clusterLength:0),right=b-(lastCluster?clusterLength:0)
      if(right-left<coreFrontage-tolerance)continue
      if(inherited.some(x=>x-halfCore<left-tolerance||x+halfCore>right+tolerance))continue
      const centres=[...inherited]
      if(!centres.length){
        if(right-left<=2*deadEndLimit)centres.push((left+right)/2)
        else centres.push(left+deadEndLimit,right-deadEndLimit)
        // Short double-core spans can bring the two stair footprints together.
        if(centres.length===2&&centres[1]-centres[0]<coreFrontage){
          centres[0]=(left+right-coreFrontage)/2
          centres[1]=centres[0]+coreFrontage
        }
      }
      if(centres[0]-left>deadEndLimit+tolerance)
        centres.unshift(Math.min(left+deadEndLimit,centres[0]-coreFrontage))
      if(right-centres.at(-1)!>deadEndLimit+tolerance)
        centres.push(Math.max(right-deadEndLimit,centres.at(-1)!+coreFrontage))
      const filled=centres.flatMap((x,i)=>{
        if(i===0)return [x]
        const previous=centres[i-1],gap=x-previous
        const sections=Math.ceil(gap/(2*twoDirectionLimit))
        return Array.from({length:sections},(_,j)=>previous+gap*(j+1)/sections)
      })
      storeys[floor]={left,right,firstCluster,lastCluster,centres:filled}
      inherited=filled
      break
    }
    if(!storeys[floor])return {ok:false,reason:'The setbacks do not leave space for continuous PBSA cores.'}
  }

  const floors:PbsaFloor[]=spans.map(({a,b},floor)=>{
    const {left,right,firstCluster,lastCluster,centres}=storeys[floor]
    const clusters:Cluster[]=[]
    if(firstCluster)clusters.push(makeCluster(a,left,true))
    if(lastCluster)clusters.push(makeCluster(right,b,false))
    const cores=centres.map(x=>bay(x-halfCore,x+halfCore,0))
    const placeStudios=(from:number,to:number,side:number):Room[]=>{
      const count=Math.max(0,Math.floor((to-from+tolerance)/studioPitch))
      return Array.from({length:count},(_,index)=>{
        const x=from+index*studioPitch
        return bay(x,x+studioPitch-partition,side)
      })
    }
    const gaps=centres.flatMap((x,i)=>i===0?[left,x-halfCore]:[centres[i-1]+halfCore,x-halfCore])
    gaps.push(centres.at(-1)!+halfCore,right)
    const studios=placeStudios(left,right,1)
    for(let i=0;i<gaps.length;i+=2)studios.push(...placeStudios(gaps[i],gaps[i+1],0))
    const route=(x:number,y:number,betweenCores=false):TravelRoute=>({
      points:world([[x,block.depth/2],[y,block.depth/2]]),distance:Math.abs(y-x),betweenCores
    })
    const travelRoutes=[route(left,centres[0]),route(centres.at(-1)!,right)]
    for(let i=1;i<centres.length;i++){
      const middle=(centres[i-1]+centres[i])/2
      travelRoutes.push(route(centres[i-1],middle,true),route(middle,centres[i],true))
    }
    const clusterCorridorStart=wall+bedroomDepth+partition
    const corridorEdge=(middleY:number,clusterY:number):Point[]=>{
      if(Math.abs(clusterY-middleY)<tolerance)return [[a,middleY],[b,middleY]]
      const edge:Point[]=[[left,middleY],[right,middleY]]
      if(firstCluster)edge.unshift([a,clusterY],[left,clusterY])
      else edge[0]=[a,middleY]
      if(lastCluster)edge.push([right,clusterY],[b,clusterY])
      else edge[edge.length-1]=[b,middleY]
      return edge
    }
    const corridor=world([
      ...corridorEdge(corridorStart,clusterCorridorStart),
      [b,corridorEnd],[a,corridorEnd]
    ])
    const clusterEntrances=[...(firstCluster?[left]:[]),...(lastCluster?[right]:[])]
      .map(x=>world([[x,corridorStart],[x,corridorEnd]]))
    const clusterBedrooms=clusters.length*clusterBedroomsPerEnd
    return {
      studios,clusters,corridor,cores:cores.map(core=>core.outline),coreArea:cores.reduce((sum,core)=>sum+core.area,0),corridorArea:area(corridor),travelRoutes,clusterEntrances,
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
