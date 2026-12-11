import { holdGain, type FadeCurve } from './fade'

export type EndFadeSettings = {fade_out_ms:number; fade_out_curve?:FadeCurve}
const level = (progress:number, curve:FadeCurve) => curve==='smooth' ? (1+Math.cos(Math.PI*progress))/2 : 1-progress

// A separate envelope keeps natural endings independent of fade-in, volume and
// manual stop automation. Audio-clock ramps continue even in a background tab.
export function scheduleEndFade(param:AudioParam, now:number, position:number, duration:number, settings:EndFadeSettings | null, running=true, rate=1) {
  const length = Number.isFinite(duration) && duration>0 ? Math.min(duration,Math.max(0,settings?.fade_out_ms ?? 0)/1000) : 0
  const curve = settings?.fade_out_curve ?? 'smooth'
  holdGain(param,now)
  if (!length) { param.linearRampToValueAtTime(1,now+.005); return }
  const start = duration-length
  const progress = Math.max(0,Math.min(1,(position-start)/length))
  const remaining = Math.max(0,duration-position)/rate
  const bridge = running && remaining>0 ? Math.min(.005,remaining/2) : .005
  const nextPosition = position+(running ? bridge*rate : 0)
  param.linearRampToValueAtTime(level(Math.max(0,Math.min(1,(nextPosition-start)/length)),curve),now+bridge)
  if (!running || progress>=1) return
  if (start>nextPosition) param.setValueAtTime(1,now+(start-position)/rate)
  const steps = curve==='smooth' ? 256 : 1
  for (let i=1;i<=steps;i++) {
    const at = start+length*i/steps
    if (at>nextPosition) param.linearRampToValueAtTime(level(i/steps,curve),now+(at-position)/rate)
  }
}

export class MediaEndFade {
  private anchor?:{time:number; position:number; key:string}
  private waiting=false
  private events=['playing','pause','waiting','seeking','seeked','timeupdate','ratechange','durationchange','ended']
  constructor(private ctx:AudioContext, private player:HTMLMediaElement, private gain:AudioParam, private settings:()=>EndFadeSettings|null) {
    for(const event of this.events) player.addEventListener(event,this.changed)
  }
  private changed=(event:Event)=>{
    if(event.type==='waiting') this.waiting=true
    if(event.type==='playing' || (event.type==='timeupdate' && this.player.readyState>=3)) this.waiting=false
    this.sync(event.type==='seeked')
  }
  sync(force=false) {
    const player=this.player, settings=player.loop ? null : this.settings()
    const running=!player.paused && !player.ended && !player.seeking && !this.waiting && player.readyState>=3
    const rate=player.playbackRate>0 ? player.playbackRate : 1
    const key=[player.duration,settings?.fade_out_ms,settings?.fade_out_curve,running,rate].join(':')
    const now=this.ctx.currentTime, position=player.currentTime
    if(!force && this.anchor?.key===key && Math.abs(position-(this.anchor.position+(running ? (now-this.anchor.time)*rate : 0)))<.08) return
    scheduleEndFade(this.gain,now,position,player.duration,settings,running,rate)
    this.anchor={time:now,position,key}
  }
  dispose() {
    for(const event of this.events) this.player.removeEventListener(event,this.changed)
    this.gain.cancelScheduledValues(this.ctx.currentTime)
  }
}
