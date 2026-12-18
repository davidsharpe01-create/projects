import {apartmentLayout} from './apartment'
import {pbsaLayout} from './pbsa'
import {area,blockStats,blockTypes,type Project} from './model'
import {dwellingTypes} from './ndss'
import {Icon} from './icons'

const number=new Intl.NumberFormat('en-GB',{maximumFractionDigits:1})
const format=(value:number|null)=>value===null?'—':number.format(value)

type Measures={gea:number;gia:number|null;units:number;nia:number|null;commercial:number;communal:number;core:number;corridor:number; beds:number; studios:number; clusterBedrooms:number; clusters:number}
const empty:Measures={gea:0,gia:0,units:0,nia:null,commercial:0,communal:0,core:0,corridor:0,beds:0,studios:0,clusterBedrooms:0,clusters:0}
function sum(rows:Measures[]):Measures {
  return rows.reduce((a,b)=>({
    gea:a.gea+b.gea,gia:a.gia===null||b.gia===null?null:a.gia+b.gia,
    units:a.units+b.units,nia:a.nia===null&&b.nia===null?null:(a.nia??0)+(b.nia??0),commercial:a.commercial+b.commercial,
    communal:a.communal+b.communal,core:a.core+b.core,corridor:a.corridor+b.corridor,
    beds:a.beds+b.beds,studios:a.studios+b.studios,clusterBedrooms:a.clusterBedrooms+b.clusterBedrooms,clusters:a.clusters+b.clusters
  }),empty)
}

export function scheduleBlocks(project:Project){
  return project.blocks.map(block=>{
    const stats=blockStats(block,project)
    const layout=apartmentLayout(block,project)
    const studentLayout=pbsaLayout(block,project)
    const byLevel=stats.floorAreas.map((measure,i):Measures=>{
      const plate=layout?.ok?layout.floors[i]:undefined
      const student=studentLayout?.ok?studentLayout.floors[i]:undefined
      return {...measure,
        units:student?.counts.beds??plate?.units.length??(i===0?stats.houses:0),
        commercial:plate?.uses.filter(use=>use.kind==='commercial').reduce((total,use)=>total+area(use.outline),0)??student?.uses.filter(use=>use.kind==='commercial').reduce((total,use)=>total+area(use.outline),0)??0,
        communal:plate?.uses.filter(use=>use.kind==='communal').reduce((total,use)=>total+area(use.outline),0)??student?.uses.filter(use=>use.kind==='communal').reduce((total,use)=>total+area(use.outline),0)??0,
        core:plate?.coreArea??student?.coreArea??0,corridor:plate?.corridorArea??student?.corridorArea??0,
        beds:student?.counts.beds??0,studios:student?.counts.studios??0,
        clusterBedrooms:student?.counts.clusterBedrooms??0,clusters:student?.counts.clusters??0
      }
    })
    return {block,byLevel,total:sum(byLevel)}
  })
}

const columns:{key:keyof Measures;label:string;unit:string}[]=[
  {key:'gea',label:'GEA',unit:'m²'},{key:'gia',label:'GIA',unit:'m²'},
  {key:'nia',label:'NIA',unit:'m²'},{key:'commercial',label:'Commercial',unit:'m²'},
  {key:'communal',label:'Communal',unit:'m²'},{key:'core',label:'Cores',unit:'m²'},
  {key:'corridor',label:'Corridors',unit:'m²'},{key:'units',label:'Units',unit:'no.'},
  {key:'beds',label:'Student beds',unit:'no.'},{key:'studios',label:'Studios',unit:'no.'},
  {key:'clusterBedrooms',label:'Cluster bedrooms',unit:'no.'},{key:'clusters',label:'Clusters',unit:'no.'}
]

function ScheduleTable({label,heading,rows}:{label:string;heading:string;rows:{name:string;measures:Measures}[]}){
  const total=sum(rows.map(row=>row.measures))
  const shown=columns.filter(({key})=>key==='gea'||key==='gia'||key==='nia'||total[key]!==0)
  const cells=(measures:Measures)=>shown.map(({key})=><td key={key}>{format(measures[key])}</td>)
  return <div className="schedule-table-wrap"><table aria-label={label}>
    <thead><tr><th scope="col">{heading}</th>{shown.map(({key,label,unit})=><th scope="col" key={key}>{label}<small>{unit}</small></th>)}</tr></thead>
    <tbody>{rows.map(({name,measures},i)=><tr key={i}><th scope="row">{name}</th>{cells(measures)}</tr>)}
      <tr className="schedule-total"><th scope="row">Total</th>{cells(total)}</tr>
    </tbody>
  </table></div>
}
const levelName=(i:number)=>i===0?'Ground':`Level ${i}`

export function ProjectViews({current,onChange}:{current:'model'|'schedule';onChange:()=>void}){
  return <nav className="project-views segmented" aria-label="Project views">
    <button type="button" aria-current={current==='model'?'page':undefined} className={current==='model'?'active':''}
      onClick={current==='schedule'?onChange:undefined}>Model</button>
    <button type="button" aria-current={current==='schedule'?'page':undefined} className={current==='schedule'?'active':''}
      onClick={current==='model'?onChange:undefined}>Schedule</button>
  </nav>
}

export function SchedulePage({name,project,totals,onBack,onCsv}:{name:string;project:Project;totals:ReturnType<typeof import('./model').development>;onBack:()=>void;onCsv:()=>void}){
  const blocks=scheduleBlocks(project)
  const levels=Array.from({length:Math.max(0,...blocks.map(block=>block.byLevel.length))},(_,i)=>({
    name:levelName(i),measures:sum(blocks.flatMap(block=>block.byLevel[i]?[block.byLevel[i]]:[]))
  }))
  const mix=dwellingTypes.filter(type=>totals.mix[type]>0)
  function print(){
    const title=document.title
    document.title=`${name} – Development schedule`
    try{window.print()}finally{document.title=title}
  }
  return <main className="schedule-page">
    <div className="schedule-actions">
      <ProjectViews current="schedule" onChange={onBack}/>
      <div className="schedule-downloads">
        <button type="button" onClick={onCsv}>Download CSV</button>
        <button type="button" className="schedule-print" onClick={print}><Icon name="download"/>Export PDF</button>
      </div>
    </div>
    <header className="schedule-heading"><p>{name}</p><h1>Development schedule</h1></header>
    <dl className="schedule-metrics">
      <div><dt>Units</dt><dd>{format(totals.units)}</dd></div>
      {totals.studentBeds>0&&<div><dt>Student beds</dt><dd>{format(totals.studentBeds)}</dd></div>}
      <div><dt>Density</dt><dd>{totals.site?format(totals.density):'—'} <small>dph</small></dd></div>
      <div><dt>Gross internal area</dt><dd>{format(totals.gia)} <small>m²</small></dd></div>
      <div><dt>Efficiency (L1+)</dt><dd>{totals.efficiency===null?'—':totals.efficiency.toFixed(1)+'%'}</dd></div>
      <div><dt>Site area</dt><dd>{totals.site?format(totals.site):'—'} <small>m²</small></dd></div>
    </dl>
    {!!totals.estimatedApartments&&<p className="schedule-estimate">Includes {format(totals.estimatedApartments)} estimated apartments.</p>}
    {!blocks.length?<p>Add buildings to populate the schedule.</p>:<>
      <section><h2>Area by use</h2><ScheduleTable label="Area by use" heading="Use" rows={
        (Object.keys(blockTypes) as (keyof typeof blockTypes)[]).flatMap(type=>{
          const items=blocks.filter(({block})=>block.type===type)
          return items.length?[{name:blockTypes[type].legend,measures:sum(items.map(item=>item.total))}]:[]
        })
      }/></section>
      <section><h2>Combined floor totals</h2><ScheduleTable label="Combined floor totals" heading="Level" rows={levels}/></section>
      {mix.length>0&&<section><h2>Dwelling mix</h2><div className="schedule-table-wrap"><table aria-label="Dwelling mix">
        <thead><tr><th scope="col">Type</th><th scope="col">Apartments</th><th scope="col">Houses</th><th scope="col">Homes</th><th scope="col">Share</th></tr></thead>
        <tbody>{mix.map(type=><tr key={type}><th scope="row">{type}</th><td>{format(totals.apartmentMix[type])}</td>
          <td>{format(totals.mix[type]-totals.apartmentMix[type])}</td><td>{format(totals.mix[type])}</td>
          <td>{format(totals.mix[type]*100/(totals.generatedApartments+totals.houses))}%</td></tr>)}</tbody>
      </table></div></section>}
      <section><h2>Building schedules</h2>
        {blocks.map(({block,byLevel})=><section className="schedule-block" key={block.id}>
          <h3>{block.name} <small>{blockTypes[block.type].label}</small></h3>
          <ScheduleTable label={block.name} heading="Level" rows={byLevel.map((measures,i)=>({name:levelName(i),measures}))}/>
        </section>)}
      </section>
    </>}
  </main>
}
