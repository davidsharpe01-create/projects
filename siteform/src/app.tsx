import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Icon } from './icons'
import { blockTypes, blockStoreys, adjustSetback, editGroundFrontage, endDirection, endInset, levels, resizeStoreys, resizeSetbackTerrace, length, footprintSatisfies, footprints, frontage, floors, height, blockStats, development, newBlock, validPolygon, csv, houseFrontage, houseStoreys, defaultHouseHeights, minimumDwellingStoreyHeight, type HouseStoreys, type Block, type BlockType, type Point, type Project } from './model'
import { draw, fitCamera, home, initialLayers, projection, type Camera, type TerraceHandle } from './scene'
import {snapAlong,snapAngle,snapEdges,snapPoint,type SnapGuide} from './snap'
import {loadAerial,mapboxToken,type AerialTile} from './aerial'
import {loadContext,emptyContext,type ContextData} from './context'
import {defaultAddress,isDefaultAddress,siteLocation} from './project'
import {SiteWorkspace,saveSite,type Site} from './sites'
import {ProjectViews,SchedulePage} from './schedule'
import {apartmentLayout,apartmentSettings,areaTarget,defaultApartmentOptions,type ApartmentOptions} from './apartment'
import {pbsaLayout,pbsaSettings} from './pbsa'
import {defaultMix,dwellingTypes,ndss,type DwellingType} from './ndss'
import './style.css'

type Tool=BlockType|'select'|'boundary'|'move'|'rotate'|'measure'|'vertices'|'ghost'|'show'
function isBuildingTool(tool:Tool):tool is BlockType {
  return Object.hasOwn(blockTypes,tool)
}
const tools:{id:Tool;icon:string;name:string}[]=[
  {id:'select',icon:'mouse',name:'Select'},{id:'boundary',icon:'boundary',name:'Boundary'},
  {id:'house',icon:'house',name:blockTypes.house.label},{id:'apartment',icon:'building',name:'Apartment'},
  {id:'office',icon:'office',name:'Office'},{id:'pbsa',icon:'pbsa',name:'PBSA'},
  {id:'measure',icon:'ruler',name:'Measure'}
]
const format=(n:number,places=0)=>n.toLocaleString('en-GB',{maximumFractionDigits:places,minimumFractionDigits:places})
const pointDiff=(p:Point,q:Point):Point=>[p[0]-q[0],p[1]-q[1]]
type Drag={screen:Point;point:Point;camera:Camera;project:Project;id:string|null;action:'orbit'|'pan'|'move'|'rotate'|'vertices'|'height'|'setback'|'draw';vertex:number;changed:boolean;last:Point;navigation:boolean;floor:number;terrace?:TerraceHandle}

function balanceMix(mix:Record<DwellingType,number>,edited?:DwellingType,value=0){
  const types=dwellingTypes.filter(type=>type!==edited)
  const remaining=100-value
  const sum=types.reduce((total,type)=>total+mix[type],0)
  const weights=sum>0?mix:defaultMix
  const weightTotal=types.reduce((total,type)=>total+weights[type],0)
  const shares=types.map(type=>{
    const exact=remaining*weights[type]/weightTotal
    return {type,whole:Math.floor(exact),remainder:exact-Math.floor(exact)}
  }).sort((a,b)=>b.remainder-a.remainder)
  const leftover=remaining-shares.reduce((total,share)=>total+share.whole,0)
  const balanced={...mix}
  for(const [index,share] of shares.entries()){
    balanced[share.type]=share.whole+(index<leftover?1:0)
  }
  if(edited)balanced[edited]=value
  return balanced
}

function NumberField({label,value,update,min,max,step=1,unit='m'}:{label:string;value:number;update:(n:number)=>void|boolean;min:number;max?:number;step?:number;unit?:string}){
  const [draft,change]=useState(String(value))
  useEffect(()=>change(String(value)),[value])
  return <label className="field"><span>{label}</span><div><input type="number" value={draft} min={min} max={max} step={step}
    onChange={e=>change(e.target.value)}
    onBlur={()=>{const n=Number(draft);if(draft.trim()&&Number.isFinite(n)){const v=Math.min(max??Infinity,Math.max(min,step===1?Math.round(n):n));change(String(update(v)===false?value:v))}else change(String(value))}}/>{unit&&<small>{unit}</small>}</div></label>
}
function Button({icon,children,onClick,disabled=false,active=false,kind='',title}:{icon:string;children?:ReactNode;onClick:()=>void;disabled?:boolean;active?:boolean;kind?:string;title?:string}){
  return <button type="button" title={title} aria-label={title} disabled={disabled} aria-pressed={active||undefined} className={kind+' '+(active?'active':'')} onClick={onClick}><Icon name={icon}/>{children}</button>
}
function Panel({title,icon,children,open,onToggle}:{title:string;icon:string;children:ReactNode;open:boolean;onToggle:()=>void}){
  return <section className="panel"><button type="button" className="panel-toggle" aria-expanded={open} onClick={onToggle}>
    <Icon name={icon}/><span>{title}</span><Icon size={14} name="chevron"/>
  </button>{open&&children}</section>
}
function App({site,close,onSaved}:{site:Site;close:()=>void;onSaved:(site:Site)=>void}){
  const [history,setHistory]=useState(()=>({past:[] as Project[],current:site.project,future:[] as Project[]}))
  const project=history.current
  const [showSchedule,setShowSchedule]=useState(false)
  const [showInspector,setShowInspector]=useState(false)
  const [propertiesOpen,setPropertiesOpen]=useState(true)
  const [dwellingTypesOpen,setDwellingTypesOpen]=useState(true)
  const [overviewUnitType,setOverviewUnitType]=useState<'house'|'apartment'|'pbsa'>('apartment')
  const [addingVertex,setAddingVertex]=useState(false)
  const [toolsOpen,setToolsOpen]=useState(false)
  const toolbarRef=useRef<HTMLDivElement>(null)
  const sheetStart=useRef<number|null>(null)
  const sheetSwiped=useRef(false)
  const atDefault=isDefaultAddress(project.anchor)
  const location=siteLocation(project)
  const [selection,setSelection]=useState<string|null>(null)
  const selected=project.blocks.find(b=>b.id===selection)
  const [drawHouseStoreys,setDrawHouseStoreys]=useState<HouseStoreys>(3)
  const houseHeights=project.houseHeights??defaultHouseHeights
  const [tool,setTool]=useState<Tool>('select')
  useEffect(()=>{if(!selection&&(tool==='move'||tool==='rotate'))setTool('select')},[selection,tool])
  const [plan,setPlan]=useState(false)
  const [floor,setFloor]=useState(0)
  const [revealedBlock,setRevealedBlock]=useState<string|null>(null)
  const showFloorplates=!!selected&&revealedBlock===selected.id
  const [editFloor,setEditFloor]=useState(0)
  const selectedFloor=Math.min(editFloor,Math.max(0,(selected?.floors??1)-1))
  const [camera,setCamera]=useState<Camera>(home)
  const [layers,setLayers]=useState(initialLayers)
  const stackView=!plan&&(showFloorplates||layers.floorplates)
  const [ghosted,setGhosted]=useState<Set<number>>(()=>new Set())
  useEffect(()=>setGhosted(new Set()),[project.anchor])
  const [nearby,setNearby]=useState<{anchor:Project['anchor'];data:ContextData;status:'loading'|'ready'|'unavailable'}>()
  const [contextAttempt,retryContext]=useState(0)
  const {anchor}=project
  const showContext=layers.context||layers.streets
  const contextStatus=nearby&&nearby.anchor?.lat===anchor?.lat&&nearby.anchor?.lon===anchor?.lon?nearby:undefined
  useEffect(()=>{
    if(!showContext||!anchor)return
    const controller=new AbortController()
    setNearby({anchor,data:emptyContext,status:'loading'})
    loadContext(anchor,controller.signal).then(data=>{
      if(!controller.signal.aborted){setNearby({anchor,data,status:'ready'});setGhosted(new Set())}
    }).catch(()=>{
      if(!controller.signal.aborted)setNearby({anchor,data:emptyContext,status:'unavailable'})
    })
    return()=>controller.abort()
  },[showContext,anchor,contextAttempt])
  const [imagery,setImagery]=useState<{anchor:NonNullable<Project['anchor']>;tiles:AerialTile[];status:'loading'|'ready'|'unavailable'}>()
  const aerial=layers.aerial&&imagery?.anchor===anchor?imagery:undefined
  useEffect(()=>{
    if(!layers.aerial||!anchor||!mapboxToken)return
    const controller=new AbortController()
    let tiles:AerialTile[]=[]
    setImagery({anchor,tiles,status:'loading'})
    loadAerial(anchor,controller.signal).then(result=>{
      if(controller.signal.aborted){result.forEach(tile=>tile.image.close());return}
      tiles=result
      setImagery({anchor,tiles,status:tiles.length?'ready':'unavailable'})
    })
    return()=>{
      controller.abort()
      tiles.forEach(tile=>tile.image.close())
    }
  },[layers.aerial,anchor,contextAttempt])
  const [opacity,setOpacity]=useState(1)
  const [draft,setDraft]=useState<Point[]>([])
  const [pointer,setPointer]=useState<Point|null>(null)
  const [preview,setPreview]=useState<Project|null>(null)
  const [menu,setMenu]=useState<'view'|'help'|'settings'|null>(null)
  useEffect(()=>{
    const disclosure=menu??(toolsOpen?'tools':null)
    if(!disclosure)return
    const scope=toolbarRef.current?.querySelector<HTMLElement>('[data-disclosure="'+disclosure+'"]')
    const trigger=scope?.querySelector<HTMLButtonElement>('button[data-disclosure-trigger]')
    function close(keepTools=false){
      if(scope?.contains(document.activeElement))trigger?.focus()
      setMenu(null)
      if(!keepTools)setToolsOpen(false)
    }
    function outside(event:globalThis.PointerEvent){
      if(!(event.target instanceof Element)||scope?.contains(event.target))return
      close(menu==='help'&&!!event.target.closest('[data-disclosure="tools"]'))
    }
    function escape(event:KeyboardEvent){
      if(event.key!=='Escape'||event.defaultPrevented)return
      event.preventDefault()
      close(menu==='help')
      trigger?.focus()
    }
    document.addEventListener('pointerdown',outside)
    document.addEventListener('keydown',escape)
    return ()=>{
      document.removeEventListener('pointerdown',outside)
      document.removeEventListener('keydown',escape)
    }
  },[menu,toolsOpen])
  const [latitude,setLatitude]=useState(String(project.anchor?.lat??defaultAddress.anchor.lat))
  const [longitude,setLongitude]=useState(String(project.anchor?.lon??defaultAddress.anchor.lon))
  const [notice,setNotice]=useState('')
  const [stored,setStored]=useState(site.project)
  const [saveError,setSaveError]=useState('')
  const [retry,setRetry]=useState(0)
  const [saving,setSaving]=useState(false)
  const saved=stored===project&&!saving
  const persisted=useRef(site.project)
  const lastSave=useRef(Promise.resolve())
  const revision=useRef(site.revision)
  const [snap,setSnap]=useState(true)
  const [guide,setGuide]=useState<SnapGuide>()
  const edges=useMemo(()=>snapEdges(project,plan?floor:0),[project,plan,floor])
  const setbackEdges=useMemo(()=>selectedFloor?snapEdges(project,selectedFloor):[],[project,selectedFloor])
  const [size,setSize]=useState(0)
  const canvas=useRef<HTMLCanvasElement>(null)
  const scene=useRef<ReturnType<typeof draw>>({legend:[],pick:()=>null,pickContext:()=>undefined,pickGhost:()=>undefined,handles:[],setbackHandles:[],pickFloor:()=>0,heightAt:()=>false,terraceAt:()=>undefined})
  const drag=useRef<Drag|null>(null)
  const touches=useRef(new Map<number,Point>())
  const pinch=useRef<{camera:Camera;centre:Point;distance:number}|null>(null)
  const [activeHandle,setActiveHandle]=useState<number|'height'|TerraceHandle|null>(null)
  const pickedHandle=useRef(false)
  const pendingGeometry=useRef<Project|null>(null)
  function updatePreview(next:Project|null){
    pendingGeometry.current=next
    setPreview(next)
  }
  function cancelPickedHandle(){
    if(!pickedHandle.current)return
    pickedHandle.current=false
    drag.current=null
    setActiveHandle(null)
    updatePreview(null)
    setGuide(undefined)
  }
  useLayoutEffect(()=>{
    cancelPickedHandle()
  },[project,camera,selection,plan,selectedFloor,tool,showSchedule])
  const drawingClick=useRef<Point|null>(null)
  const totals=useMemo(()=>development(project),[project])
  const settings=apartmentSettings(project)
  const targetMix=balanceMix(settings.mix)
  const selectedLayout=selected?apartmentLayout(selected,project):undefined
  const studentSettings=pbsaSettings(project)
  const selectedPbsa=selected?pbsaLayout(selected,project):undefined
  const unitType=selected?.type==='house'||selected?.type==='apartment'||selected?.type==='pbsa'?selected.type:overviewUnitType
  const selectedUnits=selectedLayout?.ok?selectedLayout.floors.flatMap(f=>f.units):[]
  const summary=useMemo(()=>selected?development({...project,blocks:[selected]}):totals,[selected,project,totals])
  const storyCount=Math.max(1,...project.blocks.map(floors))
  const reportSave=useEffectEvent((savedSite:Site)=>onSaved(savedSite))
  useEffect(()=>{
    let active=true
    setSaving(true)
    setSaveError('')
    lastSave.current=lastSave.current.then(async()=>{
      if(!active)return
      try{
        if(project!==persisted.current){
          const receipt=await saveSite(site.id,revision.current,project)
          revision.current=receipt.revision
          persisted.current=project
          reportSave({...site,...receipt,project})
          setStored(project)
        }
      }catch(error){
        if(active)setSaveError(error instanceof Error?error.message:'Cloud save failed.')
      }finally{
        if(active)setSaving(false)
      }
    })
    return()=>{active=false}
  },[project,site,retry])
  useEffect(()=>{
    if(saved&&!saveError)return
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
    window.addEventListener('beforeunload',warn)
    return()=>window.removeEventListener('beforeunload',warn)
  },[saved,saveError])
  useLayoutEffect(()=>{if(canvas.current&&site.project.boundary.length)fitModel()},[])
  useEffect(()=>{if(!notice)return;const id=setTimeout(()=>setNotice(''),4800);return()=>clearTimeout(id)},[notice])
  useLayoutEffect(()=>{
    if(!canvas.current)return
    const ro=new ResizeObserver(()=>setSize(s=>s+1))
    ro.observe(canvas.current)
    return()=>ro.disconnect()
  },[])
  useLayoutEffect(()=>{
    if(!canvas.current||showSchedule)return
    scene.current=draw(canvas.current,{activeHandle,showFloorplates,camera,plan,floor:Math.min(floor,storyCount-1),editFloor:selectedFloor,project:preview??project,selected:selection,draft,pointer,guide,layers,opacity,editFrontage:tool==='select',drawBuilding:isBuildingTool(tool),editBoundary:tool==='vertices',context:contextStatus?.data??emptyContext,aerial:aerial?.tiles??[],ghosted})

  },[showSchedule,activeHandle,showFloorplates,camera,plan,floor,selectedFloor,project,preview,selection,draft,pointer,guide,size,layers,opacity,tool,contextStatus,aerial,ghosted])
  function commit(next:Project,trimUpper=false){
    for(const block of next.blocks){
      const studentLayout=pbsaLayout(block,next)
      if(studentLayout&&!studentLayout.ok){
        setNotice(block.name+' · '+studentLayout.reason)
        return false
      }
      const layout=apartmentLayout(block,next)
      if(!layout||layout.ok)continue
      const truncated=trimUpper&&layout.floor!==undefined&&layout.floor>0?resizeStoreys(block,layout.floor):null
      if(truncated&&apartmentLayout(truncated,next)?.ok){
        next={...next,blocks:next.blocks.map(b=>b===block?truncated:b)}
        setNotice(block.name+' · Floor '+layout.floor+' and above removed. '+layout.reason)
      }else{
        setNotice(block.name+' · '+layout.reason)
        return false
      }
    }
    setHistory(h=>JSON.stringify(next)===JSON.stringify(h.current)?h:{past:[...h.past.slice(-49),h.current],current:next,future:[]})
    return true
  }
  function undo(){setHistory(h=>h.past.length?{past:h.past.slice(0,-1),current:h.past.at(-1)!,future:[h.current,...h.future]}:h)}
  function redo(){setHistory(h=>h.future.length?{past:[...h.past,h.current],current:h.future[0],future:h.future.slice(1)}:h)}
  function choose(next:Tool){
    setAddingVertex(false);setDraft([]);setGuide(undefined);setNotice('');setTool(next);setMenu(null)
    if(next!=='select')setEditFloor(0)
    if(next==='boundary'||isBuildingTool(next)||next==='measure'||next==='vertices')setFloor(0)
  }
  function switchView(next:boolean,focusFloor?:number){
    setPlan(next)
    if(focusFloor!==undefined)setFloor(focusFloor)
    else if(!showFloorplates)setFloor(next?selectedFloor:0)
    if(draft.length||tool==='vertices')choose('select')
  }
  function setOption(next:typeof menu){setMenu(m=>m===next?null:next)}
  function updateBlock(block:Block){
    if(!footprintSatisfies(block,project.targets)){setNotice('The frontage and depth must create a valid footprint.');return false}
    return commit({...project,blocks:project.blocks.map(b=>b.id===block.id?block:b)})
  }
  function changeBlockType(block:Block,type:BlockType){
    if(type===block.type)return
    const defaults=blockTypes[type]
    const fromHouse=block.type==='house'
    const toHouse=type==='house'
    const minimumHeight=type==='apartment'?minimumDwellingStoreyHeight:2.5
    const heights=fromHouse?houseHeights:block
    const next:Block={
      ...block,type,
      depth:fromHouse||toHouse?defaults.depth:block.depth,
      floors:toHouse?houseStoreys(block):floors(block),
      ground:toHouse?houseHeights.ground:Math.max(minimumHeight,heights.ground),
      upper:toHouse?houseHeights.upper:Math.max(minimumHeight,heights.upper),
      setbacks:toHouse?undefined:block.setbacks,
      apartmentLayout:undefined,
      pbsaSubdivision:undefined
    }
    if(!updateBlock(next))return
    setEditFloor(level=>toHouse?0:Math.min(level,floors(next)-1))
    setFloor(level=>Math.min(level,floors(next)-1))
  }
  function applyPbsaSubdivision(block:Block){
    const next={...block,pbsaSubdivision:true}
    const pbsaSettings=project.pbsaSettings??{...studentSettings,commercial:50,communal:50}
    const layout=pbsaLayout(next,{pbsaSettings})
    if(!layout?.ok){
      if(layout)setNotice(layout.reason)
      return
    }
    if(!block.pbsaSubdivision&&!commit({...project,pbsaSettings,blocks:project.blocks.map(b=>b.id===block.id?next:b)}))return
    if(!plan)setRevealedBlock(block.id)
    setNotice(block.name+' · '+format(layout.counts.studios)+' studios · '+format(layout.counts.clusterBedrooms)+' cluster bedrooms')
  }
  function subdivide(block:Block){
    const mode=block.depth<14?'single':'double'
    if(commit({...project,blocks:project.blocks.map(b=>b===block?{...b,apartmentLayout:{...defaultApartmentOptions,mode,mix:{...targetMix}}}:b)})){
      if(!plan){setRevealedBlock(block.id);setFloor(0)}
    }
  }
  function updateLayout(block:Block,options:Partial<ApartmentOptions>){
    return updateBlock({...block,apartmentLayout:{...block.apartmentLayout!,...options}})
  }
  function finish(){
    if(tool==='boundary'){
      if(!validPolygon(draft)){setNotice('Draw at least three corners without crossing the boundary.');return}
      commit({...project,boundary:draft});setSelection(null)
    }else if(isBuildingTool(tool)){
      if(draft.length<2){setNotice('Add at least two frontage points.');return}
      const block=newBlock(project,tool,draft)
      if(tool==='house')block.floors=drawHouseStoreys
      if(!footprintSatisfies(block,project.targets)){setNotice(tool==='house'?'Use a frontage of at least '+houseFrontage(drawHouseStoreys)+' m and avoid overlapping house segments.':'The frontage creates an invalid footprint. Try a wider turn.');return}
      commit({...project,blocks:[...project.blocks,block]});setSelection(block.id)
    }else return
    choose('select')
  }
  function duplicate(source:Block){
    const {id,name}=newBlock(project,source.type,source.line)
    const next={...source,id,name,line:source.line.map(([x,y]):Point=>[x+8,y+8])}
    commit({...project,blocks:[...project.blocks,next]});setSelection(next.id)
    setNotice(next.name+' created 8 m east and 8 m south.')
  }
  function remove(){
    if(!selected)return
    if(commit({...project,blocks:project.blocks.filter(b=>b.id!==selected.id)}))setSelection(null)
  }
  const deleteFromKeyboard=useEffectEvent((event:KeyboardEvent)=>{
    if(showSchedule||event.defaultPrevented)return
    if(event.key==='Escape'&&pickedHandle.current){cancelPickedHandle();return}
    if(event.key==='Escape'&&addingVertex){setAddingVertex(false);return}
    if(event.key!=='Delete'&&event.key!=='Backspace')return
    if(event.defaultPrevented||event.repeat||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return
    if(!selected||addingVertex||drag.current||menu||(tool!=='select'&&tool!=='move'&&tool!=='rotate'))return
    const target=event.target
    if(target instanceof HTMLElement&&(target.isContentEditable||target.closest('input, textarea, select, [role="textbox"], [role="spinbutton"]')))return
    event.preventDefault()
    remove()
  })
  useEffect(()=>{
    const onKeyDown=(event:KeyboardEvent)=>deleteFromKeyboard(event)
    window.addEventListener('keydown',onKeyDown)
    return()=>window.removeEventListener('keydown',onKeyDown)
  },[])
  function viewPoint(event:PointerEvent):Point{
    const rect=canvas.current!.getBoundingClientRect()
    return [event.clientX-rect.left,event.clientY-rect.top]
  }
  function geometry(c:Camera=camera){
    return projection(canvas.current!.clientWidth,canvas.current!.clientHeight,c,plan)
  }
  function drawingPoint(screen:Point){
    const {project:toScreen,invert}=geometry()
    const point=invert(screen)
    const anchor=draft.at(-1)
    const result=snap?snapPoint(point,edges,toScreen,anchor?[anchor]:[]):{point,guide:undefined}
    setGuide(result.guide)
    return result.point
  }
  function navigationAction(buttons:number){
    const pan=(buttons&1)!==0&&(buttons&2)===0
    return plan||pan?'pan':'orbit'
  }
  function touchPair(){
    const [a,b]=touches.current.values()
    if(!b)return
    return {centre:[(a[0]+b[0])/2,(a[1]+b[1])/2] as Point,distance:Math.max(1,length(a,b))}
  }
  function releaseTouch(e:PointerEvent<HTMLCanvasElement>){
    if(e.pointerType!=='touch')return false
    touches.current.delete(e.pointerId)
    if(!pinch.current)return false
    if(!touches.current.size)pinch.current=null
    else if(touches.current.size>=2)pinch.current={camera,...touchPair()!}
    return true
  }
  function start(e:PointerEvent<HTMLCanvasElement>){
    drawingClick.current=null
    setToolsOpen(false)
    if(e.pointerType==='touch'){
      touches.current.set(e.pointerId,viewPoint(e))
      if(touches.current.size>1||pinch.current){
        e.currentTarget.setPointerCapture(e.pointerId)
        if(touches.current.size===2)pinch.current={camera,...touchPair()!}
        cancelPickedHandle()
        setActiveHandle(null)
        drag.current=null
        updatePreview(null)
        setGuide(undefined)
        setPointer(null)
        return
      }
    }
    if(e.button>2)return
    if(pickedHandle.current&&e.button===0){
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    cancelPickedHandle()
    setActiveHandle(null)
    if(e.button!==0)e.preventDefault()
    setMenu(null)
    const screen=viewPoint(e),point=geometry().invert(screen)
    const clicked=scene.current.pick(screen)
    const touch=e.pointerType==='touch'
    const background:Drag['action']=touch?(plan?'draw':'orbit'):navigationAction(e.buttons)
    let action:Drag['action']=touch?background:'draw',id=selection,vertex=-1
    let terrace:TerraceHandle|undefined
    if(e.button!==0){action=navigationAction(e.buttons)}
    else if(tool==='ghost'||tool==='show')action=background
    else if((tool==='move'||tool==='rotate')&&(!touch||clicked)){id=clicked??selection;action=tool;if(clicked)setSelection(clicked)}
    else if(!addingVertex&&(tool==='select'||tool==='vertices')){
      let distance=12
      const {handles,setbackHandles}=scene.current
      const grips=setbackHandles.length?setbackHandles:handles
      grips.forEach((handle,i)=>{
        const next=length(screen,handle)
        if(next<distance){distance=next;vertex=i}
      })
      if(vertex<0)terrace=scene.current.terraceAt(screen)
      action=vertex>=0?(setbackHandles.length?'setback':'vertices'):(terrace||scene.current.heightAt(screen,touch))?'height':background
      if(tool==='vertices')id=null
    }
    if(vertex>=0)setActiveHandle(vertex)
    else if(action==='height')setActiveHandle(terrace??'height')
    drag.current={screen,point,camera,project,id,action,vertex,changed:false,last:screen,navigation:e.button!==0,floor:selectedFloor,terrace}
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e:PointerEvent<HTMLCanvasElement>){
    const screen=viewPoint(e)
    if(e.pointerType==='touch'&&touches.current.has(e.pointerId)){
      touches.current.set(e.pointerId,screen)
      if(pinch.current){
        const pair=touchPair(),initial=pinch.current
        if(pair)setCamera(zoomCamera(initial.camera,pair.distance/initial.distance,initial.centre,pair.centre))
        return
      }
    }
    const d=drag.current
    if(drawTool||tool==='measure'){
      if(!(e.buttons&6))setPointer(drawingPoint(screen))
    }
    if(d&&(e.buttons&6)){
      d.navigation=true
      setActiveHandle(null)
      setGuide(undefined)
      const navigation=navigationAction(e.buttons)
      if(d.action!==navigation){
        d.screen=d.last
        d.camera=camera
        d.action=navigation
        d.changed=true
        updatePreview(null)
      }
    }else if(d&&(d.action==='orbit'||d.action==='pan')&&d.navigation){
      d.last=screen
      return
    }
    if(d)d.last=screen
    e.currentTarget.style.cursor=(d?d.action==='height':(scene.current.terraceAt(screen)||scene.current.heightAt(screen)))?'ns-resize':''
    if(!d||length(screen,d.screen)<3&&!d.changed)return
    d.changed=true
    const offset=pointDiff(screen,d.screen)
    if(d.action==='height'){
      const pixelsPerMetre=geometry(d.camera).s*Math.sqrt(1-d.camera.tilt**2)
      updatePreview({...d.project,blocks:d.project.blocks.map(b=>{
        if(b.id!==d.id)return b
        const delta=Math.round(-offset[1]/(pixelsPerMetre*b.upper))
        if(d.terrace)return resizeSetbackTerrace(b,d.terrace.level,d.terrace.end,delta)
        const floors=Math.min(blockStoreys.max,Math.max(blockStoreys.min,b.floors+delta))
        return resizeStoreys(b,floors)
      })})
      return
    }
    if(d.action==='setback'){
      const block=d.project.blocks.find(b=>b.id===d.id)
      if(!block)return
      const {project:toScreen}=geometry(d.camera)
      const direction=endDirection(block,d.vertex)
      const [x,y]=pointDiff(toScreen(direction),toScreen([0,0]))
      const squared=x*x+y*y
      if(squared<.0625)return
      const movement=(offset[0]*x+offset[1]*y)/squared
      const step=snap?.5:0
      const origin=d.vertex?block.line.at(-1)!:block.line[0]
      const inset=endInset(block,d.floor)[d.vertex]
      const start:Point=[origin[0]+direction[0]*inset,origin[1]+direction[1]*inset]
      const match=snap?snapAlong(start,direction,movement,setbackEdges.filter(edge=>edge.block!==block.id),toScreen):undefined
      const delta=match?.movement??(step?Math.round(movement/step)*step:movement)
      const updated=adjustSetback(block,d.project.targets,d.floor,d.vertex,delta,match?0:step)
      const updatedOrigin=d.vertex?updated.line.at(-1)!:updated.line[0]
      const [dx,dy]=pointDiff(updatedOrigin,origin)
      const applied=dx*direction[0]+dy*direction[1]+endInset(updated,d.floor)[d.vertex]-inset
      const heights=levels(block)
      const level=plan?0:block.level+(stackView?heights[d.floor]:(heights[d.floor-1]+heights[d.floor])/2)
      setGuide(match&&Math.abs(applied-delta)<1e-6?{...match.guide,level}:undefined)
      updatePreview({...d.project,blocks:d.project.blocks.map(b=>b===block?updated:b)})
      return
    }
    if(d.action==='orbit'){
      const pivot:Point=[canvas.current!.clientWidth/2,canvas.current!.clientHeight/2]
      const anchor=geometry(d.camera).invert(pivot)
      const touch=e.pointerType==='touch'
      const next={...d.camera,
        angle:d.camera.angle-offset[0]*.004,
        tilt:Math.min(touch?.99:.94,Math.max(.24,d.camera.tilt+offset[1]*(touch?.003:.0025)))
      }
      const [dx,dy]=pointDiff(pivot,geometry(next).project(anchor))
      setCamera({...next,pan:[next.pan[0]+dx,next.pan[1]+dy]})
    }
    if(d.action==='pan')setCamera({...d.camera,pan:[d.camera.pan[0]+offset[0],d.camera.pan[1]+offset[1]]})
    if(d.action!=='vertices'&&d.action!=='move'&&d.action!=='rotate')return
    const {project:toScreen,invert}=geometry(d.camera)
    const block=d.project.blocks.find(b=>b.id===d.id)
    const references=edges.filter(edge=>!block||edge.block!==block.id)
    const level=plan?0:block?.level??0
    if(d.action==='vertices'){
      const line=block?.line??d.project.boundary
      const origin=line[d.vertex]
      const [x,y]=toScreen(origin)
      const raw=invert([x+offset[0],y+offset[1]])
      const anchors=[line[d.vertex-1]??(!block?line.at(-1):undefined),line[d.vertex+1]??(!block?line[0]:undefined)].filter((p):p is Point=>!!p)
      const result=snap?snapPoint(raw,references,toScreen,anchors):{point:raw,guide:undefined}
      setGuide(result.guide&&{...result.guide,level})
      const updated=line.map((p,i)=>i===d.vertex?result.point:p)
      updatePreview(block?{...d.project,blocks:d.project.blocks.map(b=>b===block?editGroundFrontage(b,updated):b)}:{...d.project,boundary:updated})
      return
    }
    if(!block)return
    let line:Point[]
    if(d.action==='move'){
      let delta=pointDiff(invert(screen),d.point)
      let guide:SnapGuide|undefined
      if(snap){
        let best=Infinity,anchor:Point|undefined
        for(const [x,y] of footprints(block,d.project.targets).flat()){
          const raw:Point=[x+delta[0],y+delta[1]]
          const target=snapPoint(raw,references,toScreen).guide
          if(!target)continue
          const dist=length(toScreen(raw),toScreen(target.point))
          if(dist<best){best=dist;guide=target;anchor=[x,y]}
        }
        if(guide&&anchor)delta=pointDiff(guide.point,anchor)
        else delta=delta.map(n=>Math.round(n*2)/2) as Point
      }
      setGuide(guide&&{...guide,level})
      line=block.line.map(([x,y])=>[x+delta[0],y+delta[1]])
    }else{
      const [x,y]=block.line[0],other=block.line[1]
      const heading=Math.atan2(other[1]-y,other[0]-x)
      const raw=offset[0]*.012
      const match=snap?snapAngle(heading+raw,references):undefined
      const angle=match?match.angle-heading:raw
      line=block.line.map(([px,py])=>[x+(px-x)*Math.cos(angle)-(py-y)*Math.sin(angle),y+(px-x)*Math.sin(angle)+(py-y)*Math.cos(angle)])
      setGuide(match&&{...match,point:line[1],anchor:line[0],level})
    }
    updatePreview({...d.project,blocks:d.project.blocks.map(b=>b===block?{...b,line}:b)})
  }
  function end(e:PointerEvent<HTMLCanvasElement>){
    if(releaseTouch(e))return
    const d=drag.current
    if(!d)return
    const placing=pickedHandle.current
    if(placing){
      move(e)
      pickedHandle.current=false
    }else if(!d.changed&&e.button===0&&(d.vertex>=0||
      d.action==='height'&&(d.terrace||scene.current.heightAt(d.screen,true)))){
      pickedHandle.current=true
      return
    }
    drag.current=null
    setActiveHandle(null)
    setGuide(undefined)
    if(d.changed){
      const next=pendingGeometry.current
      if(next){
        if((!next.boundary.length||validPolygon(next.boundary))&&next.blocks.every(b=>footprintSatisfies(b,next.targets)))commit(next,d.action==='setback')
        else setNotice('This edit would create invalid geometry. The previous shape was restored.')
        updatePreview(null)
      }
      return
    }
    if(placing||e.button!==0||d.navigation)return
    if(tool==='select'){drawingClick.current=d.screen;return}
    if(d.action==='vertices'||d.action==='setback')return
    if(d.action==='height'&&!scene.current.pick(d.screen))return
    if(tool==='ghost'||tool==='show'){
      const hiding=tool==='ghost'
      const index=hiding?scene.current.pickContext(d.screen):scene.current.pickGhost(d.screen)
      if(index!==undefined)setGhosted(previous=>{
        const next=new Set(previous)
        if(hiding)next.add(index)
        else next.delete(index)
        return next
      })
      return
    }
    if(tool==='vertices'){choose('select');setSelection(null);return}
    if(drawTool)drawingClick.current=d.screen
    else if(tool==='measure')placePoint(d.screen)
  }
  function placePoint(screen:Point){
    const point=drawingPoint(screen)
    setGuide(undefined)
    if(tool==='measure'&&draft.length===2){setDraft([point]);return}
    if(draft.length&&length(draft.at(-1)!,point)<.05)return
    setDraft([...draft,point])
    setPointer(null)
  }
  function chooseFloor(next:number){
    setEditFloor(next)
    if(plan||stackView)setFloor(next)
  }
  function revealBlock(id:string|null){
    setSelection(id)
    setRevealedBlock(id)
  }
  function addFrontageVertex(block:Block,screen:Point){
    const {project:toScreen}=geometry()
    const elevation=plan?0:block.level
    let closest=16
    let insertion:{index:number;point:Point}|undefined
    for(let i=1;i<block.line.length;i++){
      const a=block.line[i-1],b=block.line[i]
      const from=toScreen(a,elevation),to=toScreen(b,elevation)
      const [dx,dy]=pointDiff(to,from)
      const squared=dx*dx+dy*dy
      if(squared<1e-7)continue
      const t=((screen[0]-from[0])*dx+(screen[1]-from[1])*dy)/squared
      if(t<=0||t>=1)continue
      const distance=length(screen,[from[0]+t*dx,from[1]+t*dy])
      if(distance>=closest||Math.min(t,1-t)*length(a,b)<.1)continue
      closest=distance
      insertion={index:i,point:[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]}
    }
    if(!insertion){setNotice('Tap a frontage edge away from an existing vertex.');return}
    const line=[...block.line]
    line.splice(insertion.index,0,insertion.point)
    if(updateBlock(editGroundFrontage(block,line))){
      setAddingVertex(false)
      setNotice('')
    }
  }
  function clickCanvas(e:MouseEvent<HTMLCanvasElement>){
    const screen=drawingClick.current
    drawingClick.current=null
    if(!screen)return
    if(addingVertex&&selected){addFrontageVertex(selected,screen);return}
    if(tool==='select'){
      const handle=scene.current.handles.some(p=>length(p,screen)<12)||scene.current.setbackHandles.some(p=>length(p,screen)<12)
      if(handle)return
      const hit=scene.current.pick(screen)
      const block=project.blocks.find(b=>b.id===hit)
      let hitFloor=0
      if(block&&hit===selection&&block.type!=='house'){
        const clickedFloor=plan?shownFloor:scene.current.pickFloor(screen)
        if(plan||selectedFloor>0)hitFloor=clickedFloor
        else if(clickedFloor>0){
          const firstSetback=block.setbacks?.findIndex(([start,end],i)=>i>0&&i<block.floors&&(start>0||end>0))??-1
          hitFloor=Math.max(1,firstSetback)
        }
      }
      revealBlock(hit)
      setEditFloor(hitFloor)
      if(hit&&!plan)setFloor(hit===selection&&stackView?hitFloor:0)
      return
    }
    if(!drawTool)return
    // The first click already placed the final vertex.
    if(e.detail===2)finish()
    else if(e.detail<2)placePoint(screen)
  }
  function zoomCamera(c:Camera,delta:number,anchor?:Point,destination=anchor):Camera{
    const zoom=Math.min(4,Math.max(Math.min(.38,c.zoom),c.zoom*delta))
    const next={...c,zoom}
    if(!anchor||!destination)return next
    const {clientWidth:w,clientHeight:h}=canvas.current!
    const world=projection(w,h,c,false).invert(anchor)
    const screen=projection(w,h,next,false).project(world)
    return {...next,pan:[c.pan[0]+destination[0]-screen[0],c.pan[1]+destination[1]-screen[1]]}
  }
  function zoom(delta:number,anchor?:Point){
    setCamera(c=>zoomCamera(c,delta,anchor))
  }
  function fitModel(view=camera){
    const {clientWidth,clientHeight}=canvas.current!
    setCamera(fitCamera(clientWidth,clientHeight,view,plan,project))
  }
  useEffect(()=>{
    const node=canvas.current
    const wheel=(e:WheelEvent)=>{
      e.preventDefault()
      if(!e.deltaY)return
      const rect=node!.getBoundingClientRect()
      const pixels=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?node!.clientHeight:1)
      const factor=Math.exp(-Math.max(-180,Math.min(180,pixels))*.002)
      zoom(factor,[e.clientX-rect.left,e.clientY-rect.top])
    }
    node?.addEventListener('wheel',wheel,{passive:false})
    return()=>node?.removeEventListener('wheel',wheel)
  },[])
  function locate(){
    const lat=Number(latitude),lon=Number(longitude)
    if(!latitude.trim()||!longitude.trim()||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>80||Math.abs(lon)>180){
      setNotice('Use a latitude between −80° and 80° and longitude between −180° and 180°.')
      return
    }
    commit({...project,anchor:{lat,lon}});setCamera(home);setMenu(null)
  }
  function download(kind:'csv'|'json'){
    const blob=new Blob([kind==='csv'?csv(project):JSON.stringify(project,null,2)],{type:kind==='csv'?'text/csv;charset=utf-8':'application/json'})
    const url=URL.createObjectURL(blob),a=document.createElement('a')
    a.href=url;a.download=site.name+(kind==='csv'?' - Development schedule.csv':'.json');a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
    setMenu(null)
  }
  const drawTool=tool==='boundary'||isBuildingTool(tool)
  const frontageHint='Click along the frontage. Double-click the last point to finish. The block extends to the right.'
  const actions:Partial<Record<Tool,string>>={boundary:'Click each boundary corner. Double-click the last corner to finish.',house:'Click along the frontage. Double-click the last point to finish. Houses extend to the right.',apartment:frontageHint,office:frontageHint,pbsa:frontageHint,move:'Drag a block to move it across the site.',rotate:'Drag a block left or right to rotate it about its first frontage point.',measure:'Click two points to measure the distance.',vertices:'Drag a vertex to edit the geometry.',ghost:'Click an existing building to ghost it.',show:'Click a dotted building to show it.'}
  const s=selected?blockStats(selected,project):null
  const scale=canvas.current?geometry().s:4
  const scaleMetres=scale*20<65?50:scale*20>150?10:20
  const shownFloor=Math.min(floor,storyCount-1)
  return <>
  <div className={showSchedule?"app schedule-hidden-model":"app"} inert={showSchedule}>
    <div className="workspace-panels" ref={toolbarRef}>
    <div className="workspace-panel project-identity" data-disclosure="settings">
      <button className="project-back" type="button" onClick={()=>{
        if(saved&&!saveError||saveError&&window.confirm('Return to Projects and leave unsaved changes behind?'))close()
      }} disabled={!saved&&!saveError}><Icon name="right" size={15}/><span>Projects</span></button>
      <strong className="project-panel-name" title={site.name}>{site.name}</strong>
      {saveError?<button className="project-save save-failed" title={saveError} onClick={()=>setRetry(count=>count+1)}><Icon name="warning" size={15}/>Retry save</button>:
        <span className="project-save" role="status" title={saved?'Saved to cloud':'Saving…'}><Icon name={saved?'check':'download'} size={15}/><span className="sr-only">{saved?'Saved to cloud':'Saving…'}</span></span>}
      <button className="project-settings" type="button" data-disclosure-trigger aria-label="Project settings" title="Project settings"
        aria-expanded={menu==='settings'} onClick={()=>{setToolsOpen(false);setOption('settings')}}><Icon name="settings" size={17}/></button>
      {menu==='settings'&&<div className="popover project-settings-menu">
        <form onSubmit={e=>{e.preventDefault();locate()}}>
          <strong>Map origin</strong>
          {location&&<p>Site location {location.lat.toFixed(5)}°, {location.lon.toFixed(5)}°</p>}
          <label>Latitude <input inputMode="decimal" value={latitude} onChange={e=>setLatitude(e.target.value)}/></label>
          <label>Longitude <input inputMode="decimal" value={longitude} onChange={e=>setLongitude(e.target.value)}/></label>
          <p>The redline determines the site location. Changing the map origin moves the drawing to new coordinates.</p>
          <button type="submit">Go to coordinates</button>
          {!atDefault&&<button type="button" onClick={()=>{
            const anchor={...defaultAddress.anchor}
            setLatitude(String(anchor.lat));setLongitude(String(anchor.lon))
            commit({...project,anchor});setCamera(home);setMenu(null)
          }}>Use Bradford Street coordinates</button>}
        </form>
        <button className="settings-download" type="button" onClick={()=>download('json')}>Download project <small>JSON</small></button>
      </div>}
    </div>
    <div data-disclosure="tools" className={'workspace-panel tools-panel'+(toolsOpen?' tools-expanded':'')}>
      <button type="button" className="tools-disclosure" data-disclosure-trigger aria-expanded={toolsOpen} aria-controls="design-tools"
        onClick={()=>{setMenu(null);setToolsOpen(open=>!open)}}>
        <Icon name="settings" size={16}/><span>{tool==='select'?'Tools':tools.find(item=>item.id===tool)?.name??(tool==='vertices'?'Boundary':tool==='ghost'?'Ghost':'Show')}</span><Icon name="chevron" size={14}/>
      </button>
      <section id="design-tools" className="toolbar" aria-label="Creation tools">
        <div className="toolset creation-site" aria-label="Site tools">
          {tools.filter(item=>item.id==='select'||item.id==='boundary'||item.id==='measure').map(item=>
            <Button key={item.id} icon={item.icon} kind="tool" title={item.name}
              active={tool===item.id||(item.id==='boundary'&&tool==='vertices')}
              onClick={()=>{choose(item.id);setToolsOpen(false)}}><span>{item.name}</span></Button>)}
        </div>
        <div className="toolset creation-buildings" aria-label="Building creation tools">
          {tools.filter(item=>isBuildingTool(item.id)).map(item=>
            <Button key={item.id} icon={item.icon} kind="tool" title={item.name}
              active={tool===item.id} onClick={()=>{choose(item.id);setToolsOpen(false)}}><span>{item.name}</span></Button>)}
        </div>
        <div className="tool-divider history"><Button icon="undo" kind="square" title="Undo" disabled={!history.past.length} onClick={undo}/><Button icon="redo" kind="square" title="Redo" disabled={!history.future.length} onClick={redo}/></div>
      <div className="tool-preferences"><label className="snap" title="Snapping"><input aria-label="Snapping" type="checkbox" checked={snap} onChange={e=>{setSnap(e.target.checked);setGuide(undefined)}}/><span>Snapping</span></label>
      <span className="foot-divider"/><div className="menu-anchor help" data-disclosure="help"><button type="button" className="square" aria-label="Workspace help"
        title="Workspace help" data-disclosure-trigger aria-expanded={menu==='help'} onClick={()=>setOption('help')}><Icon name="help"/></button>
        {menu==='help'&&<div className="popover help-menu"><strong>Workspace controls</strong><p>Left-drag away from editing handles in Select to pan. Right-drag or middle-drag to orbit in 3D. Hold left and middle together to pan. In Plan, navigation drags pan. Roll the mouse wheel to zoom around the cursor. On touch screens, drag one finger on the scene to orbit in 3D, or start on a handle to edit. Drag two fingers to pan and pinch to zoom. Snapping follows building faces and angles, with a 0.5 m grid elsewhere.</p><p>Selecting a building opens its ground-floor frontage. Click above ground to select the lowest setback, then click a specific floor to edit it. Blue shading starts at the active floor and extends upwards. Drag a terrace height handle to raise or lower that setback. Click or tap a handle to pick it up, then click or tap again to place it. You can also drag a handle directly. Click empty space to finish. Press Delete or Backspace to delete the selected block.</p><p>Use Boundary → Edit boundary to adjust the redline. Use the toolbar to undo or redo and the selected building actions to duplicate or delete.</p><a href="https://www.openstreetmap.org/#map=19/52.4749/-1.889077" target="_blank" rel="noreferrer">Open UK map reference ↗</a></div>}
      </div>
      </div>
    </section>
    </div>
    {selected&&<div className="workspace-panel selected-actions" role="group" aria-label={selected.name+' actions'}>
      <button type="button" className={tool==='move'?'active':''} aria-pressed={tool==='move'} onClick={()=>choose(tool==='move'?'select':'move')}><Icon name="move" size={15}/><span>Move</span></button>
      <button type="button" className={tool==='rotate'?'active':''} aria-pressed={tool==='rotate'} onClick={()=>choose(tool==='rotate'?'select':'rotate')}><Icon name="rotate" size={15}/><span>Rotate</span></button>
      <button type="button" onClick={()=>{
        cancelPickedHandle()
        choose('select')
        setFloor(0)
        setEditFloor(0)
        setShowInspector(false)
        setAddingVertex(true)
      }}><Icon name="plus" size={15}/><span>Add vertex</span></button>
      <button type="button" onClick={()=>duplicate(selected)}><Icon name="copy" size={15}/><span>Duplicate</span></button>
      <button type="button" onClick={remove}><Icon name="trash" size={15}/><span>Delete</span></button>
    </div>}
        <div className="menu-anchor workspace-layers" data-disclosure="view">
          <button type="button" className="layer-button" data-disclosure-trigger aria-expanded={menu==='view'} onClick={()=>{setToolsOpen(false);setOption('view')}}>
            <Icon name="layers" size={17}/>View<Icon name="chevron" size={13}/>
          </button>
          {menu==='view'&&<div className="popover layers-menu">
            <div className="segmented" role="group" aria-label="Model view">
              <button type="button" aria-pressed={!plan} className={!plan?'active':''} onClick={()=>{if(plan)switchView(false);setMenu(null)}}><Icon name="cube"/>3D</button>
              <button type="button" aria-pressed={plan} className={plan?'active':''} onClick={()=>{if(!plan)switchView(true);setMenu(null)}}><Icon name="plan"/>Plan</button>
            </div>
            <strong>Layers</strong>
            {([['context','Existing buildings'],['aerial','Aerial imagery'],['streets','Street names'],['travel','Travel distances'],['floorplates','All floorplates'],['grid','10 m grid']] as const).filter(([id])=>id==='aerial'?!!(anchor&&mapboxToken):id!=='context'&&id!=='streets'||!!anchor).map(([id,label])=><label key={id}><input type="checkbox" checked={layers[id]} onChange={e=>{
              if(id==='aerial'&&!e.target.checked)setImagery(undefined)
              setLayers({...layers,[id]:e.target.checked})
              if(id==='context'&&!e.target.checked&&(tool==='ghost'||tool==='show'))choose('select')
            }}/>{label}</label>)}
            {ghosted.size>0&&<button type="button" onClick={()=>setGhosted(new Set())}>Restore all existing buildings</button>}
            <label className="range">Massing opacity<input aria-label="Massing opacity" type="range" min=".25" max="1" step=".05" value={opacity} onChange={e=>setOpacity(Number(e.target.value))}/></label>
            <button className="reset-view" type="button" onClick={()=>{fitModel(home);setMenu(null)}}>Reset view</button>
          </div>}
        </div>
        <ProjectViews current="model" onChange={()=>{setMenu(null);setToolsOpen(false);setShowSchedule(true)}}/>
    </div>
    <main className="model-layout">
      <section className="workspace" aria-label="Site workspace">
        <canvas ref={canvas} aria-label="Interactive site model" className={tool==='select'?'':tool==='move'?'moving':'drawing'}
          onPointerDown={start} onPointerMove={move} onPointerUp={end} onClick={clickCanvas} onPointerCancel={e=>{setActiveHandle(null);if(releaseTouch(e))return;pickedHandle.current=false;drag.current=null;updatePreview(null);setGuide(undefined)}} onPointerLeave={()=>{if(!drag.current)setGuide(undefined)}}
          onAuxClick={e=>{if(e.button===1)e.preventDefault()}} onContextMenu={e=>e.preventDefault()}/>
        <div className="map-right">
          <button className="compass" type="button" title="Reset view to north" onClick={()=>setCamera({...home,angle:0})}>
            <span>N</span><i style={{transform:'rotate('+(plan?0:camera.angle)+'rad)'}}/>
          </button>

        </div>
        {plan&&<label className="floor-picker">Floor
          <select value={shownFloor} onChange={e=>{
            const next=Number(e.target.value)
            setFloor(next)
            setEditFloor(selected&&selected.type!=='house'&&next<floors(selected)?next:0)
          }}>
            {Array.from({length:storyCount},(_,i)=><option key={i} value={i}>{i===0?'Ground':i}</option>)}
          </select>
        </label>}
        {addingVertex&&<div className="draw-message">
          <span>Tap the blue frontage to add a vertex.</span>
          <Button icon="close" kind="square" title="Cancel adding vertex" onClick={()=>setAddingVertex(false)}/>
        </div>}
        {actions[tool]&&<div className="draw-message">
          <span>{tool==='measure'&&draft.length===2?format(length(...draft as [Point,Point]),2)+' m':actions[tool]}</span>
          {tool==='house'&&<label className="house-storeys">Storeys <select value={drawHouseStoreys} onChange={e=>setDrawHouseStoreys(Number(e.target.value) as HouseStoreys)}><option value={2}>2 · 5.5 m</option><option value={3}>3 · 4.5 m</option></select></label>}
          {drawTool&&<button className="primary" onClick={finish}>Finish</button>}
          {tool==='ghost'&&ghosted.size>0&&<button className="primary" onClick={()=>choose('show')}>Show</button>}
          {tool==='show'&&<button className="primary" onClick={()=>choose('ghost')}>Ghost</button>}
          {tool==='boundary'&&!draft.length&&project.boundary.length>0&&<button className="primary" onClick={()=>{setSelection(null);choose('vertices')}}>Edit boundary</button>}
          <Button icon="close" kind="square" title="Exit tool" onClick={()=>choose('select')}/>
        </div>}
        {notice&&<div className="notice" role="status">{notice}<Button icon="close" kind="square" title="Dismiss" onClick={()=>setNotice('')}/></div>}
        {anchor&&(showContext||aerial)&&<>
          {showContext&&(contextStatus?.status!=='ready'||!(layers.context&&contextStatus.data.buildings.length||layers.streets&&contextStatus.data.streetNames.length))
            ?<div className="context-status" role="status">
              {contextStatus?.status==='unavailable'?<>Map context unavailable <button type="button" onClick={()=>retryContext(n=>n+1)}>Retry</button></>:
                contextStatus?.status==='ready'?'No map context found':'Loading map context…'}
            </div>:null}
          {aerial?.status==='unavailable'&&<div className="aerial-status" role="status">Aerial imagery unavailable <button type="button" onClick={()=>retryContext(n=>n+1)}>Retry</button></div>}
          {(aerial?.tiles.length||layers.context&&contextStatus?.data.provider==='mapbox')?<a className="mapbox-logo" href="https://www.mapbox.com/" target="_blank" rel="noreferrer"><img src="./mapbox-logo.svg" alt="Mapbox"/></a>:null}
          <div className="attribution" title="Indicative building heights">
            {showContext&&<><a href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>
            {' · '}<a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a>{' · '}</>}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
            {(aerial?.tiles.length||layers.context&&contextStatus?.data.provider==='mapbox')?<>
              {' · '}<a href="https://www.mapbox.com/about/maps/" target="_blank" rel="noreferrer">© Mapbox</a>
              {!!aerial?.tiles.length&&<>{' · '}<a href="https://www.maxar.com/" target="_blank" rel="noreferrer">© Maxar</a></>}
              {' · '}<a href={`https://apps.mapbox.com/feedback/#/${anchor.lon}/${anchor.lat}/17`} target="_blank" rel="noreferrer">Improve this map</a>
            </>:null}
          </div>
        </>}
        <div className="map-scale"><span>{scaleMetres} m</span><i style={{width:scaleMetres*scale}}/></div>
      </section>
      <aside className={'sidebar'+(showInspector?' inspector-expanded':'')} aria-label="Project inspector">
        <div className="overview">
          <div className="heading"><div className="overview-title"><h1>{selected?.name??'Overview'}</h1>{selected&&<p className="block-typology">{blockTypes[selected.type].label}{selectedLayout?.ok&&selectedLayout.hrb?' (HRB)':''}</p>}</div>{selected&&<div className="block-selection-actions">
            <button type="button" className="secondary" onClick={()=>{choose('select');revealBlock(null);setEditFloor(0)}}>Clear selection</button>

          </div>}

          </div>
          <dl className="overview-metrics" aria-live="polite">
            <div><dt>Units</dt><dd>{summary.units===null?'—':format(summary.units)}</dd></div>
            <div><dt>GIA</dt><dd>{summary.gia===null?'—':<>{format(summary.gia)} <small>m²</small></>}</dd></div>
            <div>
              <dt title="Dwellings per hectare of the site">Density</dt>
              <dd>{summary.site&&summary.density!==null?<>{format(summary.density,1)} <small>dph</small></>:'—'}</dd>
            </div>
            <div>
              <dt title="Level 1 and above: net internal area divided by gross internal area">Efficiency (L1+)</dt>
              <dd>{summary.efficiency===null?'—':<>{format(summary.efficiency,1)}<small>%</small></>}</dd>
            </div>
          </dl>
        </div>
        <div className="inspector-details" id="inspector-details">
          <div className="overview-details">
          {(!selected||selected.type==='house'||selected.type==='apartment')&&<p className="summary-note">{format(summary.houses)} houses · {summary.estimatedApartments===null?'Apartment estimate unavailable':format(summary.estimatedApartments??0)+' estimated apartments'}{summary.generatedApartments>0?' · '+format(summary.generatedApartments)+' subdivided apartments':''}</p>}
          {(!selected||selected.type==='apartment'&&!selectedLayout?.ok)&&<div className="yield-setting">
            <NumberField label="Apartment GIA per home" value={totals.apartmentAreaPerHome} min={1} step={.1} unit="m²"
              update={apartmentAreaPerHome=>{
                if(apartmentAreaPerHome!==totals.apartmentAreaPerHome)commit({...project,apartmentAreaPerHome})
              }}/>
          </div>}
          {!selected&&summary.studentBeds>0&&<p className="summary-note">{format(summary.studentBeds)} student beds</p>}
          <h2 className="gia-heading">GIA by use</h2>
          <dl className="gia-breakdown" aria-live="polite">
            {(['house','apartment','office','pbsa'] as const).map(type=><div key={type}>
              <dt>{blockTypes[type].legend}</dt>
              <dd>{summary.giaByUse[type]===null?'—':format(summary.giaByUse[type])+' m²'}</dd>
            </div>)}
          </dl>
        </div>
        {selected&&s&&<Panel title={selected.name+' properties'} icon="settings" open={propertiesOpen} onToggle={()=>setPropertiesOpen(open=>!open)}>
          <div className="properties" key={selected.id}>
            <label className="field property-type"><span>Building type</span>
              <select value={selected.type} onChange={event=>changeBlockType(selected,event.target.value as BlockType)}>
                {(Object.keys(blockTypes) as BlockType[]).map(type=><option key={type} value={type}>{blockTypes[type].label}</option>)}
              </select>
            </label>
            <div className="property-grid">
              {selected.type!=='house'?<>
                <NumberField label="Building depth" value={selected.depth} min={3} max={80} step={.1} update={depth=>updateBlock({...selected,depth})}/>
                <NumberField label="Storeys" value={selected.floors} min={blockStoreys.min} max={blockStoreys.max} unit="" update={floors=>{if(!updateBlock(resizeStoreys(selected,floors)))return false;setFloor(f=>Math.min(f,floors-1));setEditFloor(f=>Math.min(f,floors-1))}}/>
                <NumberField label="Ground floor height" value={selected.ground} min={selected.type==='apartment'?minimumDwellingStoreyHeight:2.5} max={12} step={.1} update={ground=>updateBlock({...selected,ground})}/>
                <NumberField label="Upper floor height" value={selected.upper} min={selected.type==='apartment'?minimumDwellingStoreyHeight:2.5} max={12} step={.1} update={upper=>updateBlock({...selected,upper})}/>
              </>:<>
                <label className="field"><span>House storeys</span><select value={houseStoreys(selected)} onChange={e=>{
                  const storeys=Number(e.target.value) as HouseStoreys
                  const block={...selected,floors:storeys}
                  if(!footprintSatisfies(block,project.targets)){
                    setNotice('A '+storeys+'-storey house needs at least '+houseFrontage(storeys)+' m frontage and a footprint without overlaps.')
                    return
                  }
                  updateBlock(block)
                }}><option value={2}>2 · 5.5 m frontage</option><option value={3}>3 · 4.5 m frontage</option></select></label>
                <label className="field"><span>House type</span><select value={selected.houseType} onChange={e=>updateBlock({...selected,houseType:e.target.value as Block['houseType']})}><option>3B5P</option><option>3B6P</option></select></label>
                <div className="readout"><span>Complete houses</span><strong>{s.houses}</strong></div>
              </>}
              <NumberField label="Ground level" value={selected.level} min={-30} max={60} step={.1} update={level=>updateBlock({...selected,level})}/>
              <div className="readout"><span>Frontage length</span><strong>{format(frontage(selected.line),1)} m</strong></div>
            </div>
            {tool==='select'&&selected.type!=='house'&&selected.floors>1&&
              <label className={'field setback-picker'+(selectedFloor?' editing':'')}><span>Setback floor</span>
                <select value={selectedFloor} onChange={e=>chooseFloor(Number(e.target.value))}>
                  {Array.from({length:selected.floors},(_,i)=><option key={i} value={i}>{i===0?'Ground':`Floor ${i}`}</option>)}
                </select>
              </label>}
            {selected.type==='pbsa'&&<div className="subdivision">
              {selected.pbsaSubdivision?<>
                <div className="subdivision-actions">
                  <button type="button" className="secondary" onClick={()=>switchView(true,selectedFloor)}>View PBSA plan</button>
                  <button type="button" className="secondary" onClick={()=>updateBlock({...selected,pbsaSubdivision:undefined})}>Remove subdivision</button>
                </div>
                {selectedPbsa?.ok&&<p className="summary-note">{format(selectedPbsa.counts.studios)} studios · {format(selectedPbsa.counts.clusterBedrooms)} cluster bedrooms in {format(selectedPbsa.counts.clusters)} clusters</p>}
              </>:<button type="button" className="primary" onClick={()=>applyPbsaSubdivision(selected)}>Subdivide PBSA</button>}
            </div>}
            {selected.type==='apartment'&&<div className="subdivision">
              {selected.apartmentLayout?<>
                <div className="subdivision-actions">
                  <button type="button" className="secondary" onClick={()=>switchView(true,stackView?Math.min(floor,floors(selected)-1):selectedFloor)}>View apartment plan</button>
                  <button type="button" className="secondary" onClick={()=>updateBlock({...selected,apartmentLayout:undefined})}>Remove subdivision</button>
                </div>
                <p className="summary-note">{selectedUnits.length} apartments · {selectedUnits.filter(u=>u.area+1e-7>=u.target).length} meet target area</p>
                <div className="property-grid">
                  <label className="field"><span>Corridor layout</span><select value={selected.apartmentLayout.mode} onChange={e=>updateLayout(selected,{mode:e.target.value as ApartmentOptions['mode']})}><option value="single">Single-loaded</option><option value="double">Double-loaded</option></select></label>
                  {selectedLayout?.ok&&selectedLayout.cornerCores?<p className="summary-note">Cores are placed automatically at inside corners.</p>:<>
                  <label className="field"><span>Core side</span><select value={selected.apartmentLayout.coreSide} onChange={e=>updateLayout(selected,{coreSide:e.target.value as ApartmentOptions['coreSide']})}><option value="front">Front</option><option value="rear">Rear</option></select></label>
                  <NumberField label="Core position" value={selected.apartmentLayout.corePosition??50} min={0} max={100} unit="%" update={corePosition=>updateLayout(selected,{corePosition})}/>
                  </>}
                  {selectedLayout?.ok&&selectedLayout.hrb&&<label className="field"><span>Higher-risk core</span><select value={selected.apartmentLayout.hrbCores} onChange={e=>updateLayout(selected,{hrbCores:Number(e.target.value) as 1|2})}><option value={1}>1 × 70 m²</option><option value={2}>2 × 50 m²</option></select></label>}
                  <NumberField label="Ground floor commercial" value={selected.apartmentLayout.commercial??0} min={0} max={100-(selected.apartmentLayout.communal??0)} unit="%" update={commercial=>updateLayout(selected,{commercial})}/>
                  <NumberField label="Ground floor communal" value={selected.apartmentLayout.communal??0} min={0} max={100-(selected.apartmentLayout.commercial??0)} unit="%" update={communal=>updateLayout(selected,{communal})}/>
                </div>
                <p className="summary-note">Ground floor uses are shares of the bays after core and corridor space. Homes count complete units.</p>
                <button type="button" className="secondary" onClick={()=>updateLayout(selected,{mix:{...targetMix}})}>Apply target mix to this block</button>
              </>:<button type="button" className="primary" onClick={()=>subdivide(selected)}>Subdivide into apartments</button>}
            </div>}
            {tool==='select'&&<p className="vertex-hint">{selectedFloor?'Drag either end to adjust this floor':selected.type!=='house'&&selected.floors>1?'Drag ground handles or click an upper floor for setbacks':'Drag frontage handles to edit'}</p>}
          </div>
        </Panel>}
        <Panel title="Unit types" icon="settings" open={dwellingTypesOpen} onToggle={()=>setDwellingTypesOpen(open=>!open)}>
          {!selected&&<div className="unit-type-picker" role="group" aria-label="Unit type">
            {(['house','apartment','pbsa'] as const).map(type=><button key={type} type="button"
              aria-pressed={unitType===type} className={unitType===type?'active':''}
              onClick={()=>setOverviewUnitType(type)}>{type==='pbsa'?'PBSA':type==='house'?'Houses':'Apartments'}</button>)}
          </div>}
          {unitType==='pbsa'?<section className="properties dwelling-settings" aria-labelledby="pbsa-types">
            <h3 id="pbsa-types">PBSA types</h3>
            <div className="property-grid">
              <NumberField label="Ground floor commercial" value={studentSettings.commercial} min={0} max={100-studentSettings.communal} unit="%" update={commercial=>
                commit({...project,pbsaSettings:{...studentSettings,commercial}})}/>
              <NumberField label="Ground floor communal" value={studentSettings.communal} min={0} max={100-studentSettings.commercial} unit="%" update={communal=>
                commit({...project,pbsaSettings:{...studentSettings,communal}})}/>
            </div>
            <NumberField label="Target studios" value={studentSettings.studioShare} min={0} max={100} unit="%" update={studioShare=>
              commit({...project,pbsaSettings:{...studentSettings,studioShare}})}/>
            <table className="mix-table"><thead><tr><th>Type</th><th>Target area</th><th>In block</th></tr></thead>
              <tbody>
                <tr><th scope="row"><span className="unit-colour studio-colour"/>Studio</th><td><NumberField label="Studio target area" value={studentSettings.studioArea} min={12} max={35} step={.1} unit="m²" update={studioArea=>
                  commit({...project,pbsaSettings:{...studentSettings,studioArea}})}/></td><td>{selectedPbsa?.ok?format(selectedPbsa.counts.studios):'—'}</td></tr>
                <tr><th scope="row"><span className="unit-colour cluster-colour"/>Cluster bedroom</th><td><NumberField label="Cluster bedroom target area" value={studentSettings.bedroomArea} min={10} max={25} step={.1} unit="m²" update={bedroomArea=>
                  commit({...project,pbsaSettings:{...studentSettings,bedroomArea}})}/></td><td>{selectedPbsa?.ok?format(selectedPbsa.counts.clusterBedrooms):'—'}</td></tr>
                <tr><th scope="row"><span className="unit-colour living-colour"/>Cluster living / kitchen</th><td>2 bays</td><td>{selectedPbsa?.ok?format(selectedPbsa.counts.clusters):'—'}</td></tr>
              </tbody>
            </table>
            {selected?.type==='pbsa'&&<button type="button" className="secondary" onClick={()=>applyPbsaSubdivision(selected)}>
              {selected.pbsaSubdivision?'Recalculate PBSA layout':'Subdivide PBSA'}
            </button>}
            <p className="summary-note">Six bedrooms per cluster. Rooms line both sides of the corridor.</p>
          </section>:unitType==='apartment'?<section className="properties dwelling-settings" aria-labelledby="apartment-types">
            <div className="mix-heading"><h3 id="apartment-types">Apartment types</h3><span aria-live="polite">Target mix total <strong>{format(dwellingTypes.reduce((sum,type)=>sum+targetMix[type],0))}%</strong></span></div>
            <div className="property-grid">
              <NumberField label="Clear corridor width" value={settings.corridor} min={1} step={.1} update={corridor=>commit({...project,apartmentSettings:{...settings,corridor}})}/>
              <NumberField label="Non-HRB travel limit" value={settings.nonHrbTravel} min={1} step={.1} update={nonHrbTravel=>commit({...project,apartmentSettings:{...settings,nonHrbTravel}})}/>
              <NumberField label="HRB travel limit" value={settings.hrbTravel} min={1} step={.1} update={hrbTravel=>commit({...project,apartmentSettings:{...settings,hrbTravel}})}/>
              <NumberField label="Between cores limit" value={settings.betweenCoreTravel} min={1} step={.1} update={betweenCoreTravel=>commit({...project,apartmentSettings:{...settings,betweenCoreTravel}})}/>
              {settings.frontages.map((value,i)=><NumberField key={i} label={`Min frontage · ${i+1} bed`} value={value} min={1} step={.1} update={next=>{
                const frontages=[...settings.frontages] as typeof settings.frontages
                frontages[i]=next
                commit({...project,apartmentSettings:{...settings,frontages}})
              }}/>)}
            </div>
            <table className="mix-table"><thead><tr><th>Type</th><th>Target mix</th><th>Actual mix</th><th>Target area</th></tr></thead>
              <tbody>{dwellingTypes.map(type=><tr key={type}><th scope="row"><label className="dwelling-colour">
                <input type="color" aria-label={type+' apartment colour'} value={settings.colours?.[type]??ndss[type].colour}
                  onChange={e=>commit({...project,apartmentSettings:{...settings,colours:{...settings.colours,[type]:e.target.value}}})}/>{type}
              </label></th>
                <td><NumberField label={type+' mix'} value={targetMix[type]} min={0} max={100} unit="%" update={value=>commit({...project,apartmentSettings:{...settings,mix:balanceMix(settings.mix,type,value)}})}/></td>
                <td>{totals.apartmentMix[type]}{totals.generatedApartments>0&&<small> {format(100*(totals.apartmentMix[type])/totals.generatedApartments,0)}%</small>}</td>
                <td>{type==='3B5P'||type==='3B6P'?<span>{format(areaTarget(type,project),1)} m²</span>:
                  <NumberField label={type+' apartment target area'} value={areaTarget(type,project)} min={ndss[type].areas[0]} step={.1} unit="m²" update={value=>
                    commit({...project,apartmentSettings:{...settings,targets:{...settings.targets,[type]:value}}})}/>}
                </td></tr>)}</tbody>
            </table>
            <button type="button" className="secondary" disabled={!totals.generatedApartments} onClick={()=>commit({...project,blocks:project.blocks.map(b=>b.apartmentLayout?{...b,apartmentLayout:{...b.apartmentLayout,mix:{...targetMix}}}:b)})}>Apply target mix to all subdivisions</button>
          </section>:<section className="properties dwelling-settings" aria-labelledby="house-types">
            <h3 id="house-types">House types</h3>
            <div className="property-grid">
              <NumberField label="Ground floor height" value={houseHeights.ground} min={minimumDwellingStoreyHeight} max={12} step={.1} update={ground=>commit({...project,houseHeights:{...houseHeights,ground}})}/>
              <NumberField label="Upper floor height" value={houseHeights.upper} min={minimumDwellingStoreyHeight} max={12} step={.1} update={upper=>commit({...project,houseHeights:{...houseHeights,upper}})}/>
            </div>
            <p className="summary-note">Heights apply to all houses. Houses and apartments allow 0.3 m for floor and ceiling construction, giving 2.3 m estimated clear height at a 2.6 m storey height.</p>
            <table className="mix-table"><thead><tr><th>Type</th><th>2-storey area</th><th>3-storey target</th><th>Actual</th></tr></thead>
              <tbody>{(['3B5P','3B6P'] as const).map(type=><tr key={type}><th scope="row">{type}</th>
                <td>{ndss[type].areas[1]} m²</td><td><NumberField label={type+' three-storey house target area'} value={project.targets[type]} min={ndss[type].areas[2]} max={220} step={.1} unit="m²" update={value=>{
                  const targets={...project.targets,[type]:value}
                  if(project.blocks.every(b=>footprintSatisfies(b,targets)))return commit({...project,targets})
                  setNotice('That target creates overlapping house footprints.')
                  return false
                }}/></td><td>{totals.houseMix[type]}</td></tr>)}</tbody>
            </table>
            <p className="summary-note">Three-storey area targets are shared with apartments. Two-storey terraces use their own NDSS area minimums.</p>
          </section>}
        </Panel>
        </div>
        <button type="button" className="inspector-toggle" aria-expanded={showInspector} aria-controls="inspector-details"
          onPointerDown={event=>{
            sheetSwiped.current=false
            sheetStart.current=event.pointerType==='touch'?event.clientY:null
            if(sheetStart.current!==null)event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerUp={event=>{
            const start=sheetStart.current
            sheetStart.current=null
            if(start===null||Math.abs(event.clientY-start)<24)return
            sheetSwiped.current=true
            setShowInspector(event.clientY<start)
          }}
          onPointerCancel={()=>{sheetStart.current=null;sheetSwiped.current=false}}
          onClick={event=>{
            if(event.detail===0||!sheetSwiped.current)setShowInspector(open=>!open)
            sheetSwiped.current=false
          }}><span>{showInspector?'Hide details':'Show details'}</span><Icon name="chevron" size={16}/></button>
      </aside>
    </main>

  </div>
  {showSchedule&&<SchedulePage name={site.name} project={project} totals={totals} onCsv={()=>download('csv')} onBack={()=>setShowSchedule(false)}/>}
  </>
}
createRoot(document.getElementById('root')!).render(<SiteWorkspace editor={(site,close,saved)=><App key={site.id} site={site} close={close} onSaved={saved}/>}/>)
