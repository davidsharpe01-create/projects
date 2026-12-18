import {area, defaults, endInset, length, levels, type Block, type Point, type Project} from './model.ts'

export type PbsaSettings={studioArea:number;bedroomArea:number;studioShare:number;commercial:number;communal:number}
export const defaultPbsaSettings:PbsaSettings={studioArea:17,bedroomArea:13,studioShare:70,commercial:0,communal:0}
export const pbsaSettings=(project:Pick<Project,'pbsaSettings'>):PbsaSettings=>{
  const saved=project.pbsaSettings
  const number=(value:number|undefined,fallback:number,min:number,max:number)=>
    value!==undefined&&Number.isFinite(value)?Math.max(min,Math.min(max,value)):fallback
  return {
    studioArea:number(saved?.studioArea,17,12,35),
    bedroomArea:number(saved?.bedroomArea,13,10,25),
    studioShare:number(saved?.studioShare,70,0,100),
    commercial:number(saved?.commercial,0,0,100),
    communal:number(saved?.communal,0,0,100)
  }
}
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
type Cluster = {bedrooms:Room[]; kitchen:Room; corridor:Point[]}
type GroundUse = {kind:'commercial'|'communal';outline:Point[]}
type TravelRoute = {points:Point[]; distance:number; betweenCores:boolean}
type Counts = {studios:number; clusterBedrooms:number; clusters:number; beds:number}
export type PbsaFloor = {
  studios:Room[]; clusters:Cluster[]; uses:GroundUse[]; counts:Counts; nia:number
  corridor:Point[]; cores:Point[][]; coreArea:number; corridorArea:number; travelRoutes:TravelRoute[]
}
type PbsaResult = {ok:true; floors:PbsaFloor[]; counts:Counts}|{ok:false; reason:string}


export function pbsaLayout(block:Block,project?:Pick<Project,'pbsaSettings'>):PbsaResult|undefined {
  if(block.type!=='pbsa'||!block.pbsaSubdivision)return
  return solvePbsa(block,pbsaSettings(project??{}))
}

function solvePbsa(block:Block,settings:PbsaSettings):PbsaResult {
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

  const studioPitch=Math.max(grid,settings.studioArea/roomDepth+partition)
  const bedroomDepth=Math.min(roomDepth,settings.bedroomArea/(grid-partition))
  const bedroomPitch=settings.bedroomArea/bedroomDepth+partition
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
  const makeCluster=(a:number,b:number,atStart:boolean,atBuildingEnd:boolean):Cluster=>{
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
    // Leave the common corridor visible at both cluster boundaries.
    const inset=.35
    const corridor=rectangle(a+inset,b-inset,
      atBuildingEnd?wall+bedroomDepth+partition:corridorStart,corridorEnd)
    return {bedrooms,kitchen,corridor}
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
    const options=settings.studioShare===100?[[false,false]]:
      [[true,true],[true,false],[false,true],[false,false]]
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
      if(filled.length>28)return {ok:false,reason:'This PBSA frontage needs too many cores to subdivide.'}
      storeys[floor]={left,right,firstCluster,lastCluster,centres:filled}
      inherited=filled
      break
    }
    if(!storeys[floor])return {ok:false,reason:'The setbacks do not leave space for continuous PBSA cores.'}
  }

  const floors:PbsaFloor[]=spans.map(({a,b},floor)=>{
    const {left,right,firstCluster,lastCluster,centres}=storeys[floor]
    const clusterSegments:{a:number;b:number;atStart:boolean}[]=[]
    if(firstCluster)clusterSegments.push({a,b:left,atStart:true})
    if(lastCluster)clusterSegments.push({a:right,b,atStart:false})
    // Keep paired clusters between cores, with both kitchens facing the internal break.
    const studioCapacity=2*(right-left)/studioPitch-centres.length*coreFrontage/studioPitch
    const studioLossPerPair=4*clusterLength/studioPitch
    const share=settings.studioShare/100
    const targetPairs=((1-share)*studioCapacity-share*clusterSegments.length*clusterBedroomsPerEnd)/
      ((1-share)*studioLossPerPair+share*2*clusterBedroomsPerEnd)
    let pairsRemaining=Math.max(0,Math.round(targetPairs))
    const pairSpan=2*clusterLength
    for(let index=1;index<centres.length&&pairsRemaining>0;index++){
      const start=centres[index-1]+halfCore,end=centres[index]-halfCore
      const count=Math.min(pairsRemaining,Math.floor((end-start+tolerance)/pairSpan))
      const spacing=(end-start-count*pairSpan)/(count+1)
      for(let pair=0;pair<count;pair++){
        const a=start+spacing*(pair+1)+pairSpan*pair
        clusterSegments.push({a,b:a+clusterLength,atStart:false},
          {a:a+clusterLength,b:a+pairSpan,atStart:true})
      }
      pairsRemaining-=count
    }
    const clusters=clusterSegments.map(segment=>makeCluster(segment.a,segment.b,segment.atStart,
      segment.a===a||segment.b===b))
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
    const studioGaps=(from:number,to:number)=>clusterSegments.reduce<[number,number][]>(
      (remaining,cluster)=>remaining.flatMap(([start,end])=>
        cluster.b<=start||cluster.a>=end?[[start,end]]:
          [[start,Math.min(end,cluster.a)],[Math.max(start,cluster.b),end]].filter(([a,b])=>b>a)),
      [[from,to]])
    const studios=studioGaps(left,right).flatMap(([start,end])=>placeStudios(start,end,1))
    for(let i=0;i<gaps.length;i+=2)
      studios.push(...studioGaps(gaps[i],gaps[i+1]).flatMap(([start,end])=>placeStudios(start,end,0)))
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
    const occupiedShare=floor===0?Math.min(100,settings.commercial+settings.communal):0
    const groundEnd=a+(b-a)*occupiedShare/100
    const commercialEnd=a+(b-a)*settings.commercial/100
    const uses:GroundUse[]=[]
    if(floor===0&&settings.commercial>0)
      uses.push({kind:'commercial',outline:rectangle(a,commercialEnd,wall,block.depth-wall)})
    if(floor===0&&settings.communal>0)
      uses.push({kind:'communal',outline:rectangle(commercialEnd,groundEnd,wall,block.depth-wall)})
    const rooms=studios.filter(room=>floor>0||room.outline.every(point=>
      (point[0]-start[0])*along[0]+(point[1]-start[1])*along[1]>=groundEnd-tolerance))
    const completeClusters=clusters.filter(cluster=>floor>0||[
      cluster.kitchen,...cluster.bedrooms
    ].every(room=>room.outline.every(point=>
      (point[0]-start[0])*along[0]+(point[1]-start[1])*along[1]>=groundEnd-tolerance)))
    const clusterBedrooms=completeClusters.length*clusterBedroomsPerEnd
    return {
      studios:rooms,clusters:completeClusters,uses,
      corridor,cores:cores.map(core=>core.outline),coreArea:cores.reduce((sum,core)=>sum+core.area,0),corridorArea:area(corridor),travelRoutes,
      counts:{studios:rooms.length,clusterBedrooms,clusters:completeClusters.length,beds:rooms.length+clusterBedrooms},
      nia:rooms.reduce((sum,room)=>sum+room.area,0)+completeClusters.reduce((sum,cluster)=>
        sum+cluster.kitchen.area+cluster.bedrooms.reduce((net,room)=>net+room.area,0),0)
    }
  })
  const counts=floors.reduce((total,floor)=>({
    studios:total.studios+floor.counts.studios,clusterBedrooms:total.clusterBedrooms+floor.counts.clusterBedrooms,
    clusters:total.clusters+floor.counts.clusters,beds:total.beds+floor.counts.beds
  }),{studios:0,clusterBedrooms:0,clusters:0,beds:0})
  return {ok:true,floors,counts}
}
