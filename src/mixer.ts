import { defaults, type Media, type Settings } from './model'
import { fadeGain, holdGain, rampGain, type FadeCurve } from './fade'
import { MediaEndFade, scheduleEndFade } from './auto-fade'
type Bus = 'bgm' | 'entrance' | 'effect' | 'video'
type Voice = { media:Media; buffer:AudioBuffer; source:AudioBufferSourceNode; gain:GainNode; endGain:GainNode; started:number; offset:number; stopping:boolean }
type Track = {media:Media; player:HTMLAudioElement; node:MediaElementAudioSourceNode; gain:GainNode; endGain:GainNode; endFade?:MediaEndFade}
export class Mixer {
  readonly ctx = new AudioContext()
  readonly master = this.ctx.createGain()
  readonly duck = this.ctx.createGain()
  readonly videoGain = this.ctx.createGain()
  readonly videoGate = this.ctx.createGain()
  readonly videoEndGain = this.ctx.createGain()
  private videoEndFade?:MediaEndFade
  readonly buses = { bgm:this.ctx.createGain(), entrance:this.ctx.createGain(), effect:this.ctx.createGain(), video:this.ctx.createGain() }
  readonly voices = new Set<Voice>()
  private buffers = new Map<string, Promise<AudioBuffer>>()
  private pending = new Map<string,symbol>()
  private bgmRequest = 0
  private generation = 0
  private bgm: Track | null = null
  private tracks = new Map<string,Promise<Track>>()
  private stopTimer?: number
  private bgmFading = false
  private videoFadeUntil = 0
  private video: Media | null = null
  private ducked = false
  private config = defaults
  constructor(private onError:(message:string)=>void = ()=>{}) {
    const limiter = this.ctx.createDynamicsCompressor()
    limiter.threshold.value = -6
    limiter.ratio.value = 16
    this.master.connect(limiter).connect(this.ctx.destination)
    this.buses.bgm.connect(this.duck).connect(this.master)
    this.buses.entrance.connect(this.master)
    this.buses.effect.connect(this.master)
    this.buses.video.connect(this.master)
    this.videoGain.connect(this.videoEndGain).connect(this.videoGate).connect(this.buses.video)
    this.videoGate.gain.value = 0
  }
  private ramp(param: AudioParam, value: number, ms: number) {
    const now = this.ctx.currentTime
    holdGain(param,now)
    param.linearRampToValueAtTime(value, now + Math.max(ms, 5)/1000)
  }
  levels(values: Record<Bus | 'master',number>) {
    for (const bus of Object.keys(this.buses) as Bus[]) this.ramp(this.buses[bus].gain,values[bus]/100,30)
    this.ramp(this.master.gain,values.master/100,30)
  }
  settings(config:Settings) { this.config = config; this.updateDuck(true) }
  private updateDuck(force = false) {
    // Releasing ducking while BGM is fading would make it swell back up.
    const track=this.bgm
    const automatic=track && !track.player.loop && track.media.fade_out_ms>0 && Number.isFinite(track.player.duration) &&
      track.player.currentTime>=Math.max(0,track.player.duration-track.media.fade_out_ms/1000)
    if (this.bgmFading || automatic) return
    const active = this.config.duck && (!!this.video?.ducking_enabled ||
      Array.from(this.voices).some(v => v.media.media_type !== 'bgm' && v.media.ducking_enabled))
    if (!force && active === this.ducked) return
    this.ducked = active
    this.ramp(this.duck.gain, active ? 1-this.config.reduction/100 : 1, active ? this.config.attack : this.config.release)
  }
  attach(video:HTMLVideoElement, media:()=>Media|null = ()=>this.video) {
    const node = this.ctx.createMediaElementSource(video)
    node.connect(this.videoGain)
    this.videoEndFade?.dispose()
    const endFade=new MediaEndFade(this.ctx,video,this.videoEndGain.gain,media)
    this.videoEndFade=endFade
    return () => { node.disconnect();endFade.dispose();if(this.videoEndFade===endFade)this.videoEndFade=undefined }
  }
  videoPlaying(media:Media | null, restore = false) {
    this.video = media
    if (media) {
      if(restore) {
        this.videoGain.gain.cancelScheduledValues(this.ctx.currentTime)
        this.videoGain.gain.setValueAtTime(media.fade_in_ms ? 0 : media.volume/100,this.ctx.currentTime)
      }
      rampGain(this.videoGain.gain,this.ctx.currentTime,media.volume/100,media.fade_in_ms,media.fade_in_curve ?? 'linear',restore ? (media.fade_in_ms ? 0 : media.volume/100) : undefined)
      if (restore) { this.videoFadeUntil = 0; this.ramp(this.videoGate.gain,1,10) }
    }
    this.updateDuck()
  }
  muteVideo(ms=10, curve:FadeCurve='smooth') {
    if (ms > 10 && this.videoFadeUntil > this.ctx.currentTime) return
    this.videoFadeUntil = fadeGain(this.videoGate.gain,this.ctx.currentTime,ms,curve)
    this.videoPlaying(null)
  }
  preload(media:Media, resolve:string | (()=>Promise<string>)) {
    const cached = this.buffers.get(media.storage_path)
    if (cached) return cached
    const pending = Promise.resolve().then(()=>typeof resolve==='string'?resolve:resolve()).then(url=>fetch(url,{signal:AbortSignal.timeout(30000)})).then(r => {
      if (!r.ok) throw new Error('音声を取得できません')
      return r.arrayBuffer()
    }).then(bytes => this.ctx.decodeAudioData(bytes))
    if (media.media_type === 'effect' || media.media_type === 'entrance') {
      this.buffers.set(media.storage_path,pending)
      void pending.catch(() => {
        if (this.buffers.get(media.storage_path) === pending) this.buffers.delete(media.storage_path)
      })
    }
    return pending
  }
  prepareBgm(media:Media, resolve:() => Promise<string>, staged=false) {
    const key = (staged ? 'staged:' : 'live:') + media.storage_path
    const existing = this.tracks.get(key)
    if (existing) return existing
    const pending = resolve().then(url => {
      const player = new Audio()
      player.crossOrigin = 'anonymous'
      player.preload = 'auto'
      const node = this.ctx.createMediaElementSource(player)
      const gain = this.ctx.createGain()
      const endGain = this.ctx.createGain()
      gain.gain.value = 0
      node.connect(gain).connect(endGain).connect(this.buses.bgm)
      const track:Track = {media,player,node,gain,endGain}
      track.endFade=new MediaEndFade(this.ctx,player,endGain.gain,()=>this.bgm===track ? track.media : null)
      player.onended = () => { if (this.bgm === track) this.finishBgm() }
      return new Promise<Track>((accept,reject) => {
        const cleanup = () => {
          clearTimeout(timer)
          player.removeEventListener('loadeddata',ready)
          player.removeEventListener('error',failed)
        }
        const ready = () => { cleanup(); accept(track) }
        const failed = () => {
          cleanup()
          this.dispose(track)
          reject(new Error(media.title+' のBGMを読み込めません'))
        }
        const timer = window.setTimeout(failed,20000)
        player.addEventListener('loadeddata',ready)
        player.addEventListener('error',failed)
        player.src = url
      })
    })
    this.tracks.set(key,pending)
    void pending.then(track => {
      track.player.onerror = () => {
        if (this.tracks.get(key) === pending) this.tracks.delete(key)
        this.dispose(track)
        this.onError(media.title+' のBGMを読み込めません。もう一度再生してください。')
      }
    },() => { if (this.tracks.get(key) === pending) this.tracks.delete(key) })
    return pending
  }
  private dispose(track:Track) {
    if (this.bgm === track) this.finishBgm()
    track.player.onerror = null
    track.player.pause()
    track.player.removeAttribute('src')
    track.player.load()
    track.node.disconnect()
    track.gain.disconnect()
    track.endFade?.dispose()
    track.endGain.disconnect()
  }
  private finishBgm() {
    clearTimeout(this.stopTimer)
    this.bgm?.player.pause()
    this.bgm = null
    this.bgmFading = false
    this.updateDuck()
  }
  isPending(id:string) { return this.pending.has(id) }
  isActive(id:string) {
    return this.bgm?.media.id===id ||
      Array.from(this.voices).some(voice=>voice.media.id===id && !voice.stopping)
  }
  async play(media:Media, resolve:() => Promise<string>, staged=false) {
    const token=Symbol()
    this.pending.set(media.id,token)
    const current=()=>this.pending.get(media.id)===token
    try { await this.startPlayback(media,resolve,staged,current) }
    catch (error) { if (current()) throw error }
    finally { if (current()) this.pending.delete(media.id) }
  }
  private async startPlayback(media:Media, resolve:()=>Promise<string>, staged:boolean, current:()=>boolean) {
    const gen = this.generation
    const request = media.media_type === 'bgm' ? ++this.bgmRequest : 0
    const activation = this.ctx.state==='running' ? Promise.resolve() : this.ctx.resume()
    void activation.catch(()=>{})
    if (request) {
      const load=()=>this.prepareBgm(media,resolve,staged)
      const track = await load().catch(error=>{if (!current()) throw error; return load()})
      await activation
      if (!current() || gen !== this.generation || request !== this.bgmRequest) return
      this.finishBgm()
      this.bgm = track
      track.media = media
      track.player.loop = media.loop_enabled
      track.player.currentTime = 0
      track.gain.gain.cancelScheduledValues(this.ctx.currentTime)
      track.gain.gain.setValueAtTime(media.fade_in_ms ? 0 : media.volume/100,this.ctx.currentTime)
      if (media.fade_in_ms) rampGain(track.gain.gain,this.ctx.currentTime,media.volume/100,media.fade_in_ms,media.fade_in_curve ?? 'linear',0)
      track.endFade?.sync(true)
      try { await track.player.play();track.endFade?.sync(true) }
      catch (error) {
        if (this.bgm === track && request === this.bgmRequest && gen === this.generation) {
          this.finishBgm()
          throw error
        }
      }
      return
    }
    const load=()=>this.preload(media,resolve)
    const buffer = await load().catch(error=>{if (!current()) throw error; return load()})
    await activation
    if (!current() || gen !== this.generation || this.voices.size >= 32) return
    this.start(media,buffer,0)
  }
  private start(media:Media, buffer:AudioBuffer, offset:number, fadeIn = media.fade_in_ms) {
    const source = this.ctx.createBufferSource()
    const gain = this.ctx.createGain()
    const endGain = this.ctx.createGain()
    gain.gain.value = 0
    source.buffer = buffer
    source.loop = media.loop_enabled
    source.connect(gain).connect(endGain).connect(this.buses[media.media_type as Bus])
    const voice:Voice = {media,buffer,source,gain,endGain,offset,started:this.ctx.currentTime,stopping:false}
    this.voices.add(voice)
    source.onended = () => {
      this.voices.delete(voice)
      source.disconnect()
      gain.disconnect()
      endGain.disconnect()
      this.updateDuck()
    }
    this.updateDuck()
    rampGain(gain.gain,this.ctx.currentTime,media.volume/100,fadeIn,media.fade_in_curve ?? 'linear')
    scheduleEndFade(endGain.gain,voice.started,offset,buffer.duration,media.loop_enabled ? null : media)
    source.start(voice.started,offset)
  }
  updateMediaSettings(media:readonly Media[]) {
    const updated=(current:Media)=>{
      const next=media.find(item=>item.id===current.id)
      return next ? {...current,fade_out_ms:next.fade_out_ms,fade_out_curve:next.fade_out_curve} : current
    }
    if(this.bgm) { this.bgm.media=updated(this.bgm.media);this.bgm.endFade?.sync() }
    for(const voice of this.voices) {
      const next=updated(voice.media)
      if(!voice.stopping && (next.fade_out_ms!==voice.media.fade_out_ms || next.fade_out_curve!==voice.media.fade_out_curve)) {
        voice.media=next
        scheduleEndFade(voice.endGain.gain,this.ctx.currentTime,voice.offset+this.ctx.currentTime-voice.started,voice.buffer.duration,voice.source.loop ? null : next)
      }
    }
    this.videoEndFade?.sync()
    this.updateDuck()
  }
  private end(voice:Voice, ms:number, curve:FadeCurve='smooth') {
    if (voice.stopping && ms > 10) return
    voice.stopping = true
    const end = fadeGain(voice.gain.gain,this.ctx.currentTime,ms,curve)
    voice.source.stop(end)
  }
  stopMedia(id:string) {
    this.pending.delete(id)
    if (this.bgm?.media.id===id) this.finishBgm()
    for (const voice of this.voices) if (voice.media.id===id) this.end(voice,0)
  }
  private fadeBgm(ms?:number, curve?:FadeCurve) {
    const track = this.bgm
    if (track) {
      const fade = ms ?? track.media.fade_out_ms
      if (!fade || track.player.paused) this.finishBgm()
      else if (!this.bgmFading) {
        this.bgmFading = true
        holdGain(this.duck.gain,this.ctx.currentTime)
        const end = fadeGain(track.gain.gain,this.ctx.currentTime,fade,curve ?? track.media.fade_out_curve ?? 'smooth')
        const finish = () => {
          if (this.bgm !== track || !this.bgmFading) return
          const remaining = (end-this.ctx.currentTime)*1000
          if (remaining > 0) this.stopTimer = window.setTimeout(finish,Math.max(20,remaining))
          else this.finishBgm()
        }
        this.stopTimer = window.setTimeout(finish,Math.max(5,fade))
      }
    }
  }
  fadeMedia(id:string, settings?:Pick<Media,'fade_out_ms'|'fade_out_curve'>) {
    this.pending.delete(id)
    if(this.bgm?.media.id===id) this.fadeBgm(settings?.fade_out_ms,settings?.fade_out_curve)
    for(const voice of this.voices) if(voice.media.id===id) this.end(voice,settings?.fade_out_ms ?? voice.media.fade_out_ms,settings?.fade_out_curve ?? voice.media.fade_out_curve ?? 'smooth')
  }
  stop(ms?:number, curve?:FadeCurve, mediaSettings:readonly Media[] = []) {
    this.pending.clear()
    this.generation++
    const bgmSettings = mediaSettings.find(media=>media.id===this.bgm?.media.id)
    this.fadeBgm(ms ?? bgmSettings?.fade_out_ms,curve ?? bgmSettings?.fade_out_curve)
    for (const voice of this.voices) {
      const settings = mediaSettings.find(media=>media.id===voice.media.id) ?? voice.media
      this.end(voice,ms ?? settings.fade_out_ms,curve ?? settings.fade_out_curve ?? 'smooth')
    }
  }
  toggleBgm() {
    this.bgmRequest++
    const track = this.bgm
    if (!track) return
    if (!track.player.paused) track.player.pause()
    else {
      clearTimeout(this.stopTimer)
      this.bgmFading = false
      this.updateDuck()
      rampGain(track.gain.gain,this.ctx.currentTime,track.media.volume/100,track.media.fade_in_ms,track.media.fade_in_curve ?? 'linear')
      return track.player.play()
    }
  }
  seekBgm(seconds:number) {
    if (this.bgm && Number.isFinite(seconds)) {
      this.bgm.player.currentTime = Math.max(0,Math.min(seconds,this.duration))
      this.updateDuck()
    }
  }
  get duration() { return this.bgm?.player.duration ?? 0 }
  get position() { return this.bgm?.player.currentTime ?? 0 }
  get current() { return this.bgm?.media }
  get isPaused() { return this.bgm?.player.paused ?? false }
  retainAudio(paths:Set<string>) {
    for (const path of this.buffers.keys()) if (!paths.has(path)) this.buffers.delete(path)
    for (const [key,pending] of this.tracks) {
      if (paths.has(key.slice(key.indexOf(':')+1))) continue
      this.tracks.delete(key)
      void pending.then(track=>this.dispose(track),()=>{})
    }
  }
  clearStaged() {
    for (const [key,pending] of this.tracks) {
      if (!key.startsWith('staged:')) continue
      this.tracks.delete(key)
      void pending.then(track=>this.dispose(track),()=>{})
    }
  }
  clearBuffers() {
    this.buffers.clear()
    for (const pending of this.tracks.values()) void pending.then(track=>this.dispose(track),()=>{})
    this.tracks.clear()
  }
}
