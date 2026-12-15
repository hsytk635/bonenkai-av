import { isVisual, message, theme, type Media } from './model'
import { Mixer } from './mixer'
import type { FadeCurve } from './fade'

export class Output {
  win: Window | null = null
  video!: HTMLVideoElement
  private image!: HTMLImageElement
  private stage!: HTMLElement
  private waiting!: HTMLElement
  private inline: HTMLElement | null = null
  private frame?: HTMLElement
  private detach?: () => void
  private detachFullscreen?: () => void
  private request = 0
  private watchdog = 0
  private timeout = 0
  media: Media | null = null
  status = '未接続'
  error = ''
  sound = false
  constructor(private mixer: Mixer, private resolve:(m:Media)=>Promise<string>, private standby:()=>Media | undefined, private changed:()=>void) {}
  get connected() { return !!this.inline?.isConnected || (!!this.win && !this.win.closed) }
  open() {
    if (this.win && !this.win.closed) { this.win.focus(); return }
    const win = window.open('','bonenkai-projector','popup,width=960,height=540')
    if (!win) throw new Error('別画面を開けません。映像カードを押すと、この画面で再生できます')
    if (this.connected) this.clear(false)
    this.disconnect()
    this.win = win
    const doc = win.document
    doc.title = '忘年会 AV / 映像出力'
    doc.documentElement.lang = 'ja'
    doc.body.replaceChildren()
    doc.body.style.cssText = 'margin:0;background:#000;color:#fff;font-family:system-ui;overflow:hidden'
    this.mount(doc.body)
    win.addEventListener('keydown', e => {
      if (e.key === 'f' && !doc.fullscreenElement) this.frame?.querySelector('button')?.click()
    })
    this.watchdog = window.setInterval(() => { if (!this.connected) this.disconnect() }, 700)
    win.addEventListener('pagehide', () => { if (this.win === win) this.disconnect() }, {once:true})
  }
  openInline(host:HTMLElement) {
    if (this.inline === host) return
    const win=this.win
    if (this.connected) this.clear(false)
    this.disconnect()
    win?.close()
    this.inline=host
    this.mount(host)
  }
  private mount(host:HTMLElement) {
    const doc=host.ownerDocument
    this.frame=doc.createElement('div')
    this.frame.style.cssText=this.inline?'position:relative;aspect-ratio:16/9;background:#000;color:#fff':'position:fixed;inset:0'
    this.stage = doc.createElement('main')
    this.stage.style.cssText = 'position:absolute;inset:0;background:black;display:grid;place-items:center'
    const full = doc.createElement('button')
    full.textContent = '全画面にする'
    full.title = '投影と動画再生の準備'
    full.style.cssText = 'position:absolute;right:16px;bottom:16px;z-index:2;padding:12px;cursor:pointer'
    const updateFullscreen=()=>{full.hidden=doc.fullscreenElement===this.frame}
    doc.addEventListener('fullscreenchange',updateFullscreen)
    this.detachFullscreen=()=>doc.removeEventListener('fullscreenchange',updateFullscreen)
    full.onclick = () => {
      this.fullscreen()
    }
    this.video = doc.createElement('video')
    this.video.playsInline = true
    this.video.crossOrigin = 'anonymous'
    this.video.preload = 'auto'
    this.image = doc.createElement('img')
    for (const element of [this.video,this.image]) element.style.cssText = 'width:100%;height:100%;position:absolute;inset:0;object-fit:contain;display:none'
    this.waiting = doc.createElement('div')
    this.waiting.textContent = theme
    this.waiting.style.cssText = 'font-size:clamp(24px,5vw,80px);text-align:center;padding:5vw'
    this.stage.append(this.video,this.image,this.waiting)
    this.frame.append(this.stage,full)
    host.append(this.frame)
    try { this.detach = this.mixer.attach(this.video,()=>this.media?.media_type==='video' ? this.media : null) }
    catch (e) { this.close(); throw e }
    this.video.onplaying = () => {
      if (!this.media || this.video.paused) return
      window.clearTimeout(this.timeout)
      this.status = '再生中'
      if (this.sound) this.mixer.videoPlaying(this.media)
      this.changed()
    }
    this.video.onwaiting = () => {
      if (!this.media || this.video.paused) return
      this.status = '読み込み中'; this.mixer.videoPlaying(null); this.arm(); this.changed()
    }
    this.video.oncanplay = () => {
      if (this.media?.media_type === 'video' && this.status === '読み込み中') { this.status = '再生準備完了'; this.changed() }
    }
    this.video.onpause = () => {
      if (this.media?.media_type !== 'video' || !this.video.paused || this.video.ended) return
      this.status = '一時停止'; this.mixer.videoPlaying(null); this.changed()
    }
    this.video.onended = () => {
      if (!this.media || !this.video.ended) return
      this.mixer.videoPlaying(null)
      this.exitInlineFullscreen()
      if (this.media.end_action === 'hold') { this.status = '再生終了'; this.changed() }
      else if (this.media.end_action === 'black') this.clear(false)
      else void this.showStandby()
    }
    this.video.onerror = () => { if (this.video.error && this.media?.media_type === 'video') this.fail('動画を開けません。形式、通信、ファイルを確認してください') }
    this.status = this.inline ? '画面内で出力' : '接続済み'
    this.error = ''
    this.changed()
  }
  private fullscreen() {
    const frame=this.frame
    if (!frame || frame.ownerDocument.fullscreenElement===frame) return
    void frame.requestFullscreen().then(()=>{if(this.frame===frame){this.error='';this.changed()}}).catch(()=>{
      if (this.frame !== frame) return
      this.error='自動で全画面にできませんでした。映像側の「全画面にする」を押してください'
      this.changed()
    })
  }
  exitInlineFullscreen() {
    const doc=this.inline?.ownerDocument
    if (doc?.fullscreenElement===this.frame && doc?.fullscreenElement) void doc.exitFullscreen().catch(()=>{})
  }
  private disconnect() {
    this.request++
    window.clearInterval(this.watchdog)
    window.clearTimeout(this.timeout)
    this.detach?.()
    this.detach = undefined
    this.detachFullscreen?.()
    this.detachFullscreen = undefined
    this.win = null
    this.inline = null
    this.frame?.remove()
    this.frame = undefined
    this.media = null
    this.mixer.muteVideo()
    this.status = '切断'
    this.error = '映像出力が切断されました。出力画面を開き直してください'
    this.changed()
  }
  close() { const win = this.win; if (this.connected) this.clear(false); this.disconnect(); win?.close() }
  clear(waiting:boolean) {
    this.request++
    window.clearTimeout(this.timeout)
    this.media = null
    this.error = ''
    this.sound = false
    this.mixer.muteVideo()
    if (this.connected) {
      this.video.pause()
      this.video.removeAttribute('src')
      this.video.load()
      this.image.removeAttribute('src')
      this.video.style.display = this.image.style.display = 'none'
      this.waiting.style.display = waiting ? '' : 'none'
    }
    this.status = '停止中'
    this.changed()
  }
  private fail(reason:string) { this.exitInlineFullscreen(); this.clear(false); this.error = reason; this.status = 'エラー'; this.changed() }
  private arm() {
    window.clearTimeout(this.timeout)
    this.timeout = window.setTimeout(() => this.fail('映像の応答がありません。読み込みや投影接続を確認してください'), 20000)
  }
  async showStandby() {
    this.clear(true)
    const media = this.standby()
    if (media && this.connected) await this.play({...media,loop_enabled:true},true)
  }
  async play(media:Media, silent=false, fullscreen=false) {
    if (!this.connected) throw new Error('映像出力画面を開いてください')
    if (!isVisual(media)) return
    this.clear(false)
    this.media = media
    this.status = '読み込み中'
    if (fullscreen) this.fullscreen()
    const request = this.request
    this.arm()
    this.changed()
    try {
      const url = await this.resolve(media)
      if (request !== this.request || !this.connected) return
      if (media.media_type === 'image') {
        this.image.src = url
        await this.image.decode()
        if (request !== this.request) return
        this.image.style.display = ''
        this.status = '表示中'
        window.clearTimeout(this.timeout)
        this.changed()
        return
      }
      this.sound = !silent
      this.video.muted = silent
      this.video.loop = media.loop_enabled
      this.video.src = url
      this.video.style.display = ''
      if (this.sound) this.mixer.videoPlaying(null, false)
      await this.video.play()
      if (request === this.request && this.sound) this.mixer.videoPlaying(media,true)
    } catch (e) {
      if (request !== this.request) return
      const error = e && typeof e === 'object' && 'name' in e && e.name === 'NotAllowedError'
        ? '自動再生がブロックされました。投影ウィンドウをクリックして再試行してください' : message(e)
      this.fail(error)
    }
  }
  async transport(action:'toggle'|'restart') {
    if (!this.connected || this.media?.media_type !== 'video' || !this.video.src) return
    if (action === 'toggle' && !this.video.paused) { this.video.pause(); return }
    if (action === 'restart') this.video.currentTime = 0
    const request = this.request
    try { await this.video.play() } catch (e) { if (request === this.request) this.fail(message(e)) }
  }
  seek(position:number) {
    if (this.connected && this.media?.media_type === 'video' && Number.isFinite(this.video.duration)) this.video.currentTime = position
  }
  mute(ms = 10, curve:FadeCurve='smooth') { this.sound = false; this.mixer.muteVideo(ms,curve) }
  updateMediaSettings(media:readonly Media[]) {
    const next=media.find(item=>item.id===this.media?.id)
    if(this.media && next) this.media={...this.media,fade_out_ms:next.fade_out_ms,fade_out_curve:next.fade_out_curve}
  }
  draw(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#030508'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    if (!this.connected || !this.media) return
    const video = this.media.media_type === 'video'
    const el = video ? this.video : this.image
    const w = video ? this.video.videoWidth : this.image.naturalWidth
    const h = video ? this.video.videoHeight : this.image.naturalHeight
    if (!w || !h || (video && this.video.readyState < 2)) return
    const scale=Math.min(canvas.width/w,canvas.height/h)
    ctx.drawImage(el,(canvas.width-w*scale)/2,(canvas.height-h*scale)/2,w*scale,h*scale)
  }
}
