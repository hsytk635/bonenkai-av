import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { isVisual, type Media } from './model'

export interface CueDrop { category: string | null; before: string | null }

// Reorder only the destination lane; leave hidden media and other lanes in place.
export function orderCue(media:Media[], source:Media, drop:CueDrop) {
  const lane=media.filter(m=>m.category_id===source.category_id && isVisual(m)===isVisual(source))
  const ids=lane.map(m=>m.id).filter(id=>id!==source.id)
  if(drop.before===source.id)return media.map(m=>m.id)
  const index=drop.before===null ? ids.length : ids.indexOf(drop.before)
  if(index<0)throw new Error('移動先の曲が変更されました。もう一度操作してください。')
  ids.splice(index,0,source.id)
  let cursor=0
  return media.map(m=>lane.some(item=>item.id===m.id)?ids[cursor++]:m.id)
}

export function useCueDrag(enabled:boolean, move:(source:Media, drop:CueDrop)=>Promise<void>) {
  const [source,setSource]=useState<Media|null>(null)
  const [target,setTarget]=useState<CueDrop|null>(null)
  const active=useRef<{source:Media;pointer:number;x:number;y:number;started:boolean}|null>(null)
  const cancel=()=>{active.current=null;setSource(null);setTarget(null)}
  useEffect(()=>{
    if(!enabled)cancel()
  },[enabled])
  useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')cancel()}
    window.addEventListener('keydown',escape)
    window.addEventListener('blur',cancel)
    return ()=>{window.removeEventListener('keydown',escape);window.removeEventListener('blur',cancel)}
  },[])
  function hit(x:number,y:number,media:Media):CueDrop|null {
    const element=document.elementFromPoint(x,y)
    const lane=element?.closest<HTMLElement>('[data-cue-lane]')
    if(!lane || lane.dataset.cueLane!==(isVisual(media)?'visual':'audio'))return null
    const category=lane.dataset.category || null
    // Cross-program moves append, with a single atomic metadata update.
    if(category!==media.category_id)return {category,before:null}
    const cards=Array.from(lane.querySelectorAll<HTMLElement>('[data-cue-id]'))
    const before=cards.find(card=>y<card.getBoundingClientRect().top+card.getBoundingClientRect().height/2)
    return {category,before:before?.dataset.cueId ?? null}
  }
  function start(e:PointerEvent<HTMLButtonElement>,media:Media) {
    if(!enabled || active.current || !e.isPrimary || e.button!==0)return
    e.preventDefault()
    e.currentTarget.focus()
    e.currentTarget.setPointerCapture(e.pointerId)
    active.current={source:media,pointer:e.pointerId,x:e.clientX,y:e.clientY,started:false}
  }
  function hover(e:PointerEvent<HTMLButtonElement>) {
    const current=active.current
    if(!current || current.pointer!==e.pointerId)return
    if(!current.started && Math.hypot(e.clientX-current.x,e.clientY-current.y)<6)return
    current.started=true
    setSource(current.source)
    setTarget(hit(e.clientX,e.clientY,current.source))
  }
  // Continue scrolling near the viewport edges even while the pointer is still.
  const point=useRef({x:0,y:0})
  useEffect(()=>{
    if(!source)return
    const timer=window.setInterval(()=>{
      const {x,y}=point.current
      const delta=y<80?-18:y>window.innerHeight-120?18:0
      if(delta){window.scrollBy(0,delta);setTarget(hit(x,y,source))}
    },40)
    return ()=>window.clearInterval(timer)
  },[source])
  function finish(e:PointerEvent<HTMLButtonElement>) {
    const current=active.current
    const drop=current?.started?hit(e.clientX,e.clientY,current.source):null
    cancel()
    if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId)
    if(enabled && current && drop)void move(current.source,drop)
  }
  return {source,target,handle:(media:Media)=>({
    onPointerDown:(e:PointerEvent<HTMLButtonElement>)=>start(e,media),
    onPointerMove:(e:PointerEvent<HTMLButtonElement>)=>{point.current={x:e.clientX,y:e.clientY};hover(e)},
    onPointerUp:finish,onPointerCancel:cancel,onLostPointerCapture:cancel,
    onDragStart:(e:React.DragEvent)=>e.preventDefault(),
  })}
}
