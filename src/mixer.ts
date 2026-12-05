import { defaults, type Media, type Settings } from './model'
type Bus = 'bgm' | 'entrance' | 'effect' | 'video'
type Voice = { media:Media; buffer:AudioBuffer; source:AudioBufferSourceNode; gain:GainNode; started:number; offset:number; stopping:boolean }
type Track = {media:Media; player:HTMLAudioElement; node:MediaElementAudioSourceNode; gain:GainNode}
export class Mixer {
  readonly ctx = new AudioContext()
  readonly master = this.ctx.createGain()
  readonly duck = this.ctx.createGain()
  readonly videoGain = this.ctx.createGain()
  readonly videoGate = this.ctx.createGain()
  readonly buses = { bgm:this.ctx.createGain(), entrance:this.ctx.createGain(), effect:this.ctx.createGain(), video:this.ctx.createGain() }
  readonly voices = new Set<Voice>()
  private buffers = new Map<string, Promise<AudioBuffer>>()
  private pending = new Map<string,symbol>()
  private bgmRequest = 0
  private generation = 0
  private bgm: Track | null = null
  private tracks = new Map<string,Promise<Track>>()
  private stopTimer?: number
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
    this.videoGain.connect(this.videoGate).connect(this.buses.video)
    this.videoGate.gain.value = 0
  }
  private ramp(param: AudioParam, value: number, ms: number) {
    const now = this.ctx.currentTime
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now)
    else { param.cancelScheduledValues(now); param.setValueAtTime(param.value,now) }
    param.linearRampToValueAtTime(value, now + Math.max(ms, 5)/1000)
  }
  levels(values: Record<Bus | 'master',number>) {
    for (const bus of Object.keys(this.buses) as Bus[]) this.ramp(this.buses[bus].gain,values[bus]/100,30)
    this.ramp(this.master.gain,values.master/100,30)
  }
  settings(config:Settings) { this.config = config; this.updateDuck(true) }
  private updateDuck(force = false) {
    const active = this.config.duck && (!!this.video?.ducking_enabled ||
      Array.from(this.voices).some(v => v.media.media_type !== 'bgm' && v.media.ducking_enabled))
    if (!force && active === this.ducked) return
    this.ducked = active
    this.ramp(this.duck.gain, active ? 1-this.config.reduction/100 : 1, active ? this.config.attack : this.config.release)
  }
  attach(video:HTMLVideoElement) {
    const node = this.ctx.createMediaElementSource(video)
    node.connect(this.videoGain)
    return () => node.disconnect()
  }
  videoPlaying(media:Media | null, restore = false) {
    this.video = media
    if (media) {
      this.ramp(this.videoGain.gain,media.volume/100,media.fade_in_ms)
      if (restore) this.ramp(this.videoGate.gain,1,10)
    }
    this.updateDuck()
  }
  muteVideo(ms=10) { this.ramp(this.videoGate.gain,0,ms); this.videoPlaying(null) }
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
      gain.gain.value = 0
      node.connect(gain).connect(this.buses.bgm)
      const track = {media,player,node,gain}
      player.onended = () => { if (this.bgm === track) this.bgm = null }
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
  }
  private finishBgm() {
    clearTimeout(this.stopTimer)
    this.bgm?.player.pause()
    this.bgm = null
  }
  isActive(id:string) {
    return this.pending.has(id) || this.bgm?.media.id===id ||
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
      const track = await this.prepareBgm(media,resolve,staged)
      await activation
      if (!current() || gen !== this.generation || request !== this.bgmRequest) return
      this.finishBgm()
      this.bgm = track
      track.media = media
      track.player.loop = media.loop_enabled
      track.player.currentTime = 0
      track.gain.gain.cancelScheduledValues(this.ctx.currentTime)
      track.gain.gain.setValueAtTime(media.fade_in_ms ? 0 : media.volume/100,this.ctx.currentTime)
      if (media.fade_in_ms) track.gain.gain.linearRampToValueAtTime(media.volume/100,this.ctx.currentTime+media.fade_in_ms/1000)
      try { await track.player.play() }
      catch (error) {
        if (this.bgm === track && request === this.bgmRequest && gen === this.generation) {
          this.finishBgm()
          throw error
        }
      }
      return
    }
    const buffer = await (this.buffers.get(media.storage_path) ?? this.preload(media,resolve))
    await activation
    if (!current() || gen !== this.generation || this.voices.size >= 32) return
    this.start(media,buffer,0)
  }
  private start(media:Media, buffer:AudioBuffer, offset:number, fadeIn = media.fade_in_ms) {
    const source = this.ctx.createBufferSource()
    const gain = this.ctx.createGain()
    gain.gain.value = 0
    source.buffer = buffer
    source.loop = media.loop_enabled
    source.connect(gain).connect(this.buses[media.media_type as Bus])
    const voice:Voice = {media,buffer,source,gain,offset,started:this.ctx.currentTime,stopping:false}
    this.voices.add(voice)
    source.onended = () => {
      this.voices.delete(voice)
      source.disconnect()
      gain.disconnect()
      this.updateDuck()
    }
    this.updateDuck()
    this.ramp(gain.gain,media.volume/100,fadeIn)
    source.start(0,offset)
  }
  private end(voice:Voice, ms:number) {
    if (voice.stopping && ms > 10) return
    voice.stopping = true
    this.ramp(voice.gain.gain,0,ms)
    voice.source.stop(this.ctx.currentTime + Math.max(5,ms)/1000)
  }
  stopMedia(id:string) {
    this.pending.delete(id)
    if (this.bgm?.media.id===id) this.finishBgm()
    for (const voice of this.voices) if (voice.media.id===id) this.end(voice,0)
  }
  stop(ms?:number) {
    this.pending.clear()
    this.generation++
    const track = this.bgm
    if (track) {
      const fade = ms ?? track.media.fade_out_ms
      clearTimeout(this.stopTimer)
      if (!fade || track.player.paused) this.finishBgm()
      else {
        this.ramp(track.gain.gain,0,fade)
        this.stopTimer = window.setTimeout(()=>this.finishBgm(),fade)
      }
    }
    for (const voice of this.voices) this.end(voice,ms ?? voice.media.fade_out_ms)
  }
  toggleBgm() {
    this.bgmRequest++
    const track = this.bgm
    if (!track) return
    if (!track.player.paused) track.player.pause()
    else {
      this.ramp(track.gain.gain,track.media.volume/100,track.media.fade_in_ms)
      return track.player.play()
    }
  }
  seekBgm(seconds:number) {
    if (this.bgm && Number.isFinite(seconds)) this.bgm.player.currentTime = Math.max(0,Math.min(seconds,this.duration))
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
