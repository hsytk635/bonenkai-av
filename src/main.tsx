import { createRoot } from 'react-dom/client'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type CSSProperties } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Administration, Editor, Reorder, removeMedia, roles } from './admin'
import { Assets, db, inviteSetup, loadLibrary, installSchedule, saveScheduleCategory, loadPublicLibrary, probe, profile, signed, sharedLinkCode, openSharedSession, forgetSharedLink } from './data'
import { demoCategories, makeDemo } from './demo'
import { Mixer } from './mixer'
import { fadeMilliseconds, type FadeCurve } from './fade'
import { Output } from './output'
import { orderCue, useCueDrag, type CueDrop } from './cue-drag'
import { accessCode } from './access-link'
import { categoryDisplay, defaults, isVisual, kinds, labels, message, theme, time, type Category, type Kind, type Media, type Profile } from './model'
import './style.css'
type Library = Awaited<ReturnType<typeof loadLibrary>>
const empty:Library = {media:[],categories:[],settings:defaults}
const demoUser:Profile={user_id:'demo',display_name:'動作確認',role:'viewer'}
const levelsDefault={bgm:40,entrance:75,effect:75,video:75,master:70}
const levelLabels={bgm:'BGM',entrance:'登場曲',effect:'効果音',video:'動画',master:'マスター'}

function SignIn({session,passwordSetup,onDone,embedded=false}:{session:Session|null;passwordSetup:boolean;onDone:()=>void;embedded?:boolean}) {
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();setError('');setBusy(true)
    const f=new FormData(e.currentTarget)
    const email=String(f.get('email')??'')
    const password=String(f.get('password'))
    try {
      const result=passwordSetup && session ? await db!.auth.updateUser({password}) : await db!.auth.signInWithPassword({email,password})
      if (result.error) throw result.error
      onDone()
    } catch (e) {setError(message(e))}
    finally {setBusy(false)}
  }
  const form=<form onSubmit={submit}>
      {!passwordSetup && <label>メールアドレス<input name="email" type="email" autoComplete="username" required/></label>}
      <label>{passwordSetup?'新しいパスワード（8文字以上）':'パスワード'}<input name="password" type="password" autoComplete={passwordSetup?'new-password':'current-password'} minLength={passwordSetup?8:1} required/></label>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{passwordSetup?'パスワードを設定':'ログイン'}</button>
    </form>
  if(embedded)return form
  return <main className="login"><div className="panel login-card"><span className="eyebrow">2026.12.17 · 広島東支部 南③地区会</span><h1>忘年会 AVコントローラー</h1><p>{theme}</p>{form}</div></main>
}
function CommitteeEntry({error,onOpen,onAccount}:{error:string;onOpen:(code:string)=>void;onAccount:()=>void}) {
  const [validation,setValidation]=useState('')
  return <main className="login"><div className="panel login-card committee-entry">
    <span className="eyebrow">2026.12.17 · 広島東支部 南③地区会</span>
    <h1>忘年会 AVコントローラー</h1>
    <h2>実行委員専用リンクで開く</h2>
    <p>メールアドレス・パスワードの設定は不要です。受け取った専用リンクを開くと、そのまま操作画面へ進めます。</p>
    <form onSubmit={event=>{
      event.preventDefault();setValidation('')
      try {
        const code=accessCode(String(new FormData(event.currentTarget).get('accessLink') ?? ''),location.href)
        event.currentTarget.reset();onOpen(code)
      } catch(e) {setValidation(message(e))}
    }}>
      <label>専用リンクを貼り付けて開く<input name="accessLink" type="password" autoComplete="off" spellCheck={false} placeholder="受け取ったリンクをそのまま貼り付け" required/></label>
      {(validation || error) && <p role="alert">{validation || error}</p>}
      <button className="primary">操作画面へ進む</button>
    </form>
    <p className="entry-note">専用リンクが分からない場合は、発行した担当者に確認してください。リンクには編集権限が含まれるため、公開しないでください。</p>
    <details><summary>アカウントを設定済みの方</summary><SignIn session={null} passwordSetup={false} onDone={onAccount} embedded/></details>
  </div></main>
}
function Gate() {
  const [session,setSession]=useState<Session|null>(null)
  const [member,setMember]=useState<Profile|null>(null)
  const [loading,setLoading]=useState(!!db)
  const [error,setError]=useState('')
  const [setup,setSetup]=useState(inviteSetup)
  const [link,setLink]=useState(sharedLinkCode)
  const [linkStatus,setLinkStatus]=useState('')
  const [linkAttempt,setLinkAttempt]=useState(0)
  useEffect(()=>{
    if (!db) return
    const {data}=db.auth.onAuthStateChange((event,s)=>{
      if (event==='PASSWORD_RECOVERY') setSetup(true)
      setSession(s);setLoading(false)
    })
    return ()=>data.subscription.unsubscribe()
  },[])
  useEffect(()=>{
    if (!loading && !session && !link) setLink(sharedLinkCode())
  },[loading,session,link])
  useEffect(()=>{
    if (!db || !link || loading) return
    setLinkStatus('')
    let cancelled=false
    async function openSharedLink() {
      await openSharedSession(link!)
      if (!cancelled) setLink(null)
    }
    void openSharedLink().catch(e=>{if(!cancelled)setLinkStatus(message(e))})
    return ()=>{cancelled=true}
  },[link,loading,linkAttempt])
  const userId=session?.user.id
  useEffect(()=>{
    if (!userId) {setMember(null);return}
    let active=true
    void profile(userId).then(p=>{if(active){setMember(p);setError(p?'':'このアカウントに共有ライブラリの権限がありません')}}).catch(e=>{if(active)setError(message(e))})
    return ()=>{active=false}
  },[userId])
  if (!db) return <PublicBoard/>
  if (loading) return <p className="loading">認証を確認しています…</p>
  if (link && !linkStatus) return <main className="login"><div className="panel login-card"><h1>忘年会 AVコントローラー</h1><p role="status">共有ライブラリに接続しています…</p></div></main>
  if (setup) return <SignIn session={session} passwordSetup={!!session} onDone={()=>setSetup(false)}/>
  if (!session || linkStatus) return <CommitteeEntry error={linkStatus} onOpen={code=>{setLinkStatus('');setLink(code);setLinkAttempt(n=>n+1)}} onAccount={()=>{forgetSharedLink();setLink(null);setLinkStatus('')}}/>
  if (!member || member.user_id!==userId) return <main className="login"><div className="panel login-card"><p>{error || 'メンバー権限を確認しています…'}</p><button onClick={()=>void (forgetSharedLink(),db!.auth.signOut({scope:'local'}))}>ログアウト</button></div></main>
  return <Board key={member.user_id} actor={member} onSignOut={async()=>{forgetSharedLink();return db!.auth.signOut({scope:'local'})}}/>
}
function PublicBoard() {
  const [catalog,setCatalog]=useState<Library|null>(null)
  const [error,setError]=useState('')
  useEffect(()=>{
    void loadPublicLibrary().then(setCatalog).catch(e=>setError(message(e)))
  },[])
  if (error) return <p className="alert" role="alert">{error}</p>
  if (!catalog) return <p className="loading">公開素材一覧を読み込み中…</p>
  return <Board actor={catalog.media.length?{...demoUser,display_name:'公開素材'}:demoUser}
    demo={!catalog.media.length} publicCatalog={catalog}/>
}
function Thumbnail({media,local}:{media:Media;local:Map<string,string>}) {
  const [src,setSrc]=useState('')
  useEffect(()=>{
    let active=true
    setSrc(local.get(media.storage_path)??'')
    if(db && media.thumbnail_path) void signed(media.thumbnail_path).then(url=>{if(active)setSrc(url)}).catch(()=>{})
    return ()=>{active=false}
  },[media.thumbnail_path,media.storage_path,local])
  return src ? <img className="thumb" src={src} alt="" loading="lazy"/> : <div className="placeholder" aria-hidden>{media.media_type==='video'?'▶':media.media_type==='image'?'▧':media.media_type==='effect'?'✦':'♪'}</div>
}
function Preview({media,url,close}:{media:Media;url:string;close:()=>void}) {
  const player=useRef<HTMLMediaElement>(null)
  const [devices,setDevices]=useState<MediaDeviceInfo[]>([])
  const [error,setError]=useState('')
  async function headphones(id:string) {
    const el=player.current
    if (!el) return
    el.pause();el.muted=true;setError('')
    if(!id)return
    try {
      await el.setSinkId(id)
      el.muted=false
      await el.play()
    } catch (e) {el.muted=true;setError('音声出力先を切り替えられません — '+message(e))}
  }
  return <dialog open className="panel dialog"><h2>素材プレビュー</h2><p>{media.title} · 投影から独立</p>
    {media.media_type==='image'?<img className="preview-media" src={url} alt={media.title}/>:media.media_type==='video'?<video className="preview-media" src={url} muted autoPlay playsInline ref={el=>{player.current=el}}/>:<audio src={url} muted ref={el=>{player.current=el}}/>}
    {media.media_type!=='image' && <><p>初期状態は消音です。試聴には会場送りと別系統のヘッドホンを接続し、出力先を確認してください。</p>
      <button onClick={()=>void navigator.mediaDevices?.enumerateDevices().then(items=>setDevices(items.filter(d=>d.kind==='audiooutput' && d.deviceId && d.deviceId!=='default' && d.deviceId!=='communications' && d.label))).catch(e=>setError(message(e)))}>試聴用デバイスを確認</button>
      {devices.length>0 && <label>ヘッドホンを選んで試聴<select onChange={e=>void headphones(e.target.value)}><option value="">消音</option>{devices.map(d=><option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}</select></label>}
      {media.media_type==='video' && <button onClick={()=>{const el=player.current;if(el?.paused)void el.play().catch(e=>setError(message(e)));else el?.pause()}}>プレビュー再生／一時停止</button>}
    </>}
    {error && <p role="alert">{error}</p>}<button onClick={close}>閉じる</button>
  </dialog>
}

function PlaybackTimeline({label,kind,position,duration,paused,seek,toggle}:{
  label:string;kind:string;position:number;duration:number;paused:boolean;seek:(seconds:number)=>void;toggle:()=>void
}) {
  const [draft,setDraft]=useState<number|null>(null)
  const isDragging=useRef(false)
  const draftValue=useRef(position)
  const end=Number.isFinite(duration)?duration:0
  const value=Math.max(0,Math.min(draft ?? (Number.isFinite(position)?position:0),end))
  const action=paused ? '再生' : '一時停止'
  return <div className="playback-timeline">
    <span className="timeline-label">{label}</span>
    <span className="timeline-track">
      <span aria-hidden="true">{time(value)}</span>
      <input type="range" aria-label={label} aria-valuetext={time(value)+' / '+time(duration)} min={0} max={end}
        step={0.1} value={value} disabled={!end}
        onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);isDragging.current=true;draftValue.current=value;setDraft(value)}}
        onChange={e=>{
          const next=e.currentTarget.valueAsNumber
          if(isDragging.current){draftValue.current=next;setDraft(next)}
          else seek(next)
        }}
        onPointerUp={()=>{
          if (!isDragging.current) return
          isDragging.current=false
          seek(draftValue.current)
          setDraft(null)
        }}
        onPointerCancel={()=>{isDragging.current=false;setDraft(null)}}
        onLostPointerCapture={()=>{isDragging.current=false;setDraft(null)}}
        onBlur={()=>{isDragging.current=false;setDraft(null)}}/>
      <span aria-hidden="true">{time(duration)}</span>
      <button type="button" className="transport-toggle" aria-label={kind+action} disabled={!end} onClick={toggle}>{action}</button>
    </span>
  </div>
}
function Board({actor,demo=false,publicCatalog,onSignOut}:{actor:Profile;demo?:boolean;publicCatalog?:Library;onSignOut?:()=>Promise<unknown>}) {
  const assets=useMemo(()=>new Assets(),[])
  const [library,setLibrary]=useState<Library>(()=>demo?{...empty,categories:demoCategories,media:makeDemo(assets.local)}:publicCatalog ?? empty)
  const scheduleAttempted=useRef(false)
  const [frozen,setFrozen]=useState<Library|null>(null)
  const shown=frozen ?? library
  const [levels,setLevels]=useState(levelsDefault)
  const [fadeSeconds,setFadeSeconds]=useState('5.0')
  const [fadeCurve,setFadeCurve]=useState<FadeCurve>('smooth')
  const [fadeMode,setFadeMode]=useState<'all'|'media'>('media')
  const fadeMs=fadeMilliseconds(fadeSeconds)
  const [duck,setDuck]=useState<boolean|null>(null)
  const [online,setOnline]=useState(navigator.onLine)
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const [readiness,setReadiness]=useState<Record<string,'読み込み中'|'準備完了'|'読み込み失敗'>>({})
  const [retry,setRetry]=useState(0)
  const [ready,setReady]=useState(false)
  const [prepare,setPrepare]=useState(false)
  const [tab,setTab]=useState<Kind|'all'>('all')
  const [reorder,setReorder]=useState(false)
  const [moving,setMoving]=useState<Media|null>(null)
  const [scheduleEdit,setScheduleEdit]=useState<Category|null|undefined>(undefined)
  const [scheduleBusy,setScheduleBusy]=useState(false)
  const [scheduleError,setScheduleError]=useState('')
  const [reusing,setReusing]=useState(false)
  const [savingMove,setSavingMove]=useState(false)
  const moveBusy=useRef(false)
  const [moveStatus,setMoveStatus]=useState('')
  const [registration,setRegistration]=useState<'audio'|'visual'>('audio')
  const [edit,setEdit]=useState<Media|null|undefined>(undefined)
  const [admin,setAdmin]=useState(false)
  const [preview,setPreview]=useState<{media:Media;url:string}|null>(null)
  const [checked,setChecked]=useState(false)
  const [backup,setBackup]=useState(false)
  const [clock,setClock]=useState(0)
  const inlineOutput=useRef<HTMLDivElement>(null)
  const canvas=useRef<HTMLCanvasElement>(null)
  const engine=useRef<{mixer:Mixer;output:Output}|null>(null)
  const latest=useRef(shown)
  latest.current=shown
  const canRegister=demo && !frozen && !prepare
  const canEdit=!!db && !demo && actor.role!=='viewer' && !frozen && !prepare
  const refresh=useCallback(async()=>{
    if(!db || demo)return
    try {
      const current=await loadLibrary()
      if(moveBusy.current)return
      if (!current.categories.length && actor.role!=='viewer' && !scheduleAttempted.current) {
        scheduleAttempted.current=true
        try {
          await installSchedule()
          setLibrary(await loadLibrary())
          return
        } catch (e) { setError('進行表を共有保存できませんでした。'+message(e)) }
      }
      setLibrary(current)
    } catch(e){setError(message(e))}
  },[demo,actor.role])
  useEffect(()=>{
    if(!db || demo)return
    void refresh()
    const interval=window.setInterval(()=>{if(navigator.onLine)void refresh()},12000)
    const channel=db!.channel('av-library').on('postgres_changes',{event:'*',schema:'public'},()=>void refresh()).subscribe()
    return ()=>{clearInterval(interval);void db!.removeChannel(channel)}
  },[demo,refresh])
  useEffect(()=>{
    const net=()=>setOnline(navigator.onLine)
    window.addEventListener('online',net);window.addEventListener('offline',net)
    const timer=window.setInterval(()=>{
      setClock(v=>v+1)
      if(canvas.current && engine.current)engine.current.output.draw(canvas.current)
    },200)
    const unload=()=>engine.current?.output.close()
    window.addEventListener('pagehide',unload)
    return ()=>{
      clearInterval(timer);window.removeEventListener('online',net);window.removeEventListener('offline',net);window.removeEventListener('pagehide',unload)
      engine.current?.output.close();engine.current?.mixer.clearBuffers();void engine.current?.mixer.ctx.close();void assets.clear()
      for (const url of assets.local.values())URL.revokeObjectURL(url)
    }
  },[assets])
  const {mixer,output}=engine.current ?? {}
  useEffect(()=>{mixer?.levels(levels)},[mixer,levels])
  useEffect(()=>{mixer?.settings({...shown.settings,duck:duck ?? shown.settings.duck})},[mixer,shown.settings,duck])
  useEffect(()=>{output?.updateMediaSettings(shown.media);mixer?.updateMediaSettings(shown.media)},[mixer,output,shown.media])
  function getEngine() {
    if(!engine.current) {
      const mixer=new Mixer(setError)
      mixer.levels(levels);mixer.settings({...shown.settings,duck:duck ?? shown.settings.duck})
      const output=new Output(mixer,m=>assets.resolve(m),()=>latest.current.media.find(m=>m.id===latest.current.settings.standby),()=>setClock(v=>v+1))
      engine.current={mixer,output}
    }
    return engine.current
  }
  const audioPaths=JSON.stringify(shown.media.filter(m=>!isVisual(m)).map(m=>[m.storage_path,m.media_type].join(':')).sort())
  useEffect(()=>{
    if (frozen || prepare) return
    let cancelled=false
    const tracks=latest.current.media.filter(m=>!isVisual(m))
    if (!tracks.length) {setReadiness({});return}
    const {mixer}=getEngine()
    const set=(path:string,state:typeof readiness[string])=>{
      if(!cancelled)setReadiness(values=>({...values,[path]:state}))
    }
    setReadiness(Object.fromEntries(tracks.map(m=>[m.storage_path,'読み込み中'])))
    mixer.retainAudio(new Set(tracks.map(m=>m.storage_path)))
    async function warm() {
      const bgm=tracks.find(m=>m.media_type==='bgm')
      const short=tracks.filter(m=>m.media_type!=='bgm')
      const preload=async(m:Media)=>{
        try {
          if (m.media_type==='bgm') await mixer.prepareBgm(m,()=>assets.resolve(m))
          else await mixer.preload(m,()=>assets.resolve(m))
          set(m.storage_path,'準備完了')
        } catch {set(m.storage_path,'読み込み失敗')}
      }
      const first=bgm ? preload(bgm) : Promise.resolve()
      for(const m of short) {
        if(cancelled)break
        await preload(m)
      }
      await first
      for(const m of tracks) {
        if (cancelled) break
        if (m.media_type==='bgm' && m!==bgm) await preload(m)
      }
    }
    void warm()
    return ()=>{cancelled=true}
  },[assets,audioPaths,retry,frozen,prepare])
  async function run(action:()=>unknown) {
    setError('')
    try {await action()} catch(e){setError(message(e))}
  }
  async function activate() {
    const {mixer}=getEngine()
    await mixer.ctx.resume();setClock(v=>v+1)
  }
  function cueActive(media:Media) {
    const mixer=engine.current?.mixer
    const output=engine.current?.output
    if (isVisual(media)) return output?.media?.id===media.id &&
      !(media.media_type==='video' && output.video.ended)
    return mixer?.isActive(media.id) ?? false
  }
  function play(media:Media) {
    void run(async()=>{
      const {mixer,output}=getEngine()
      if (cueActive(media)) {
        if (isVisual(media)) output.clear(false)
        else mixer.stopMedia(media.id)
        setClock(v=>v+1)
        return
      }
      if(isVisual(media)) {
        if (!output.connected && inlineOutput.current) output.openInline(inlineOutput.current)
        void mixer.ctx.resume().catch(e=>setError(message(e)))
        await output.play(media)
      }
      else {
        try {
          const playback=mixer.play(media,()=>assets.resolve(media),!!frozen)
          setClock(v=>v+1)
          await playback
          setReadiness(values=>({...values,[media.storage_path]:'準備完了'}))
        } catch (e) {
          setReadiness(values=>({...values,[media.storage_path]:'読み込み失敗'}))
          throw new Error(media.title+' の再生に失敗しました。'+message(e))
        }
      }
    })
  }
  function deleteCue(media:Media) {
    if(moveBusy.current)return
    if (!confirm(media.title+' を進行表から削除しますか？')) return
    void run(async()=>{
      if (demo) {
        mixer?.stopMedia(media.id)
        if (output?.media?.id===media.id) output.clear(false)
        const url=assets.local.get(media.storage_path)
        if (!library.media.some(item=>item.id!==media.id && item.storage_path===media.storage_path)) {
          if (url) URL.revokeObjectURL(url)
          assets.local.delete(media.storage_path)
        }
        setLibrary(previous=>({...previous,media:previous.media.filter(item=>item.id!==media.id)}))
        return
      }
      try {
        await removeMedia(media)
        mixer?.stopMedia(media.id)
        if (output?.media?.id===media.id) output.clear(false)
      } finally { await refresh() }
    })
  }
  async function moveCue(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!moving || savingMove) return
    const category=String(new FormData(event.currentTarget).get('destination') ?? '') || null
    const id=moving.id
    setSavingMove(true)
    await run(async()=>{
      if (reusing) {
        if (demo) {
          setLibrary(previous=>({...previous,media:[...previous.media,{...moving,id:crypto.randomUUID(),category_id:category}]}))
        } else {
          const {data,error}=await db!.rpc('reuse_audio_cue',{source_id:id,destination_id:category})
          if (error?.code==='PGRST202') throw new Error('曲の再利用には共有データベースの更新が必要です。')
          if (error) throw error
          if (!data) throw new Error('元の曲が見つからないか、編集権限がありません。')
          await refresh()
        }
        setMoving(null)
        return
      }
      if (!demo && category!==moving.category_id) {
        const {error}=await db!.from('media').update({category_id:category}).eq('id',id).select('id').single()
        if (error) throw error
      }
      setLibrary(previous=>({...previous,media:previous.media.map(item=>item.id===id?{...item,category_id:category}:item)}))
      setMoving(null)
      if (!demo) void refresh()
    })
    setSavingMove(false)
  }
  async function dropCue(source:Media,drop:CueDrop) {
    if(!(canEdit || canRegister) || moveBusy.current || savingMove)return
    const current=library.media.find(m=>m.id===source.id)
    if(!current || current.category_id!==source.category_id){setError('曲の移動先が変更されました。もう一度操作してください。');return}
    if(drop.category!==null && !library.categories.some(c=>c.id===drop.category))return
    moveBusy.current=true
    setSavingMove(true);setError('');setMoveStatus('移動を保存中…')
    try {
      if(drop.category!==source.category_id) {
        const order=Math.max(0,...library.media.map(m=>m.sort_order))+1
        if(!Number.isSafeInteger(order) || order>2147483647)throw new Error('並び順の上限です。並べ替えモードで順番を保存してから、もう一度移動してください。')
        if(!demo) {
          let query=db!.from('media').update({category_id:drop.category,sort_order:order}).eq('id',source.id).eq('sort_order',current.sort_order)
          query=source.category_id===null?query.is('category_id',null):query.eq('category_id',source.category_id)
          const {error}=await query.select('id').single()
          if(error)throw error
        }
        setLibrary(previous=>({...previous,media:previous.media.filter(m=>m.id!==source.id).concat({...current,category_id:drop.category,sort_order:order})}))
      } else {
        const original=library.media.map(m=>m.id)
        const ordered=orderCue(library.media,current,drop)
        if(ordered.some((id,index)=>id!==original[index])) {
          if(!demo) {
            const {error}=await db!.rpc('reorder_media',{original_ids:original,ordered_ids:ordered})
            if(error)throw error
          }
          setLibrary(previous=>({...previous,media:ordered.map((id,index)=>({...previous.media.find(m=>m.id===id)!,sort_order:index+1}))}))
        }
      }
      setMoveStatus(source.title+'を移動しました'+(demo?'（動作確認モード・この画面内のみ）':''))
    } catch(e) {setError('移動を保存できませんでした。'+message(e));setMoveStatus('')}
    finally {moveBusy.current=false;setSavingMove(false);if(!demo)void refresh()}
  }
  const cueDrag=useCueDrag((canEdit || canRegister) && !savingMove && !reorder && !moving && edit===undefined && !admin && !preview && scheduleEdit===undefined,dropCue)
  async function saveSchedule(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (scheduleEdit===undefined || scheduleBusy) return
    const form=new FormData(event.currentTarget)
    setScheduleBusy(true)
    setScheduleError('')
    try {
      await saveScheduleCategory(scheduleEdit,form,scheduleEdit?.color ?? '#ffca50')
      await refresh()
      setScheduleEdit(undefined)
    } catch (error) { setScheduleError(message(error)) }
    finally { setScheduleBusy(false) }
  }
  function editSchedule(category:Category|null) {
    setScheduleError('')
    setScheduleEdit(category)
  }
  async function stage() {
    const {mixer}=getEngine()
    if(edit!==undefined || admin || preview || reorder || moving || scheduleEdit!==undefined || moveBusy.current || cueDrag.source)throw new Error('編集やプレビューを閉じてから準備してください')
    if(!shown.media.length)throw new Error('ライブラリに素材を登録してください')
    setPrepare(true);setReady(false);setStatus('事前読み込みを開始…')
    try {
      await assets.prepare(shown.media,(m,u)=>{
        if (isVisual(m)) return probe(u,m.media_type)
        if (m.media_type==='bgm') return mixer.prepareBgm(m,()=>Promise.resolve(u),true)
        return mixer.preload(m,()=>Promise.resolve(u))
      },
        (n,total)=>setStatus('事前読み込み '+n+' / '+total))
      setReady(true);setFrozen(shown);setStatus('本番モード · '+shown.media.length+' 件を準備済み')
    } catch (e) {mixer.clearStaged();setStatus('事前読み込みに失敗');throw e}
    finally {setPrepare(false)}
  }
  async function endShow() {
    mixer?.stop(0);output?.clear(true);mixer?.clearStaged()
    await assets.clear();setReady(false);setFrozen(null);setStatus('')
    void refresh()
  }
  const categories=db && !demo && !shown.categories.length ? demoCategories : shown.categories
  const rows=shown.media.filter(m=>tab==='all' || m.media_type===tab)
  const renderCue=(m:Media)=>{
    const cat=shown.categories.find(c=>c.id===m.category_id)
    return <><Thumbnail media={m} local={assets.local}/><span className="cueText"><small>{labels[m.media_type]}{cat?' / '+categoryDisplay(cat).name:''}</small><strong>{m.title}</strong></span></>
  }
  const video=output?.connected && output.media?.media_type==='video'?output.video:null
  const duration=video?.duration ?? NaN
  const signal=output?.connected ? output.status : '未接続'
  const audio=mixer?.ctx.state==='running'
  return <main className="console" data-tick={clock%2}>
    <header className="top"><div><span className="eyebrow">広島東支部 南③地区会　/　2026.12.17</span><h1>忘年会 AVコントローラー</h1></div>
      <div className="header-actions"><span className="user">{actor.display_name} · {roles[actor.role]}</span>{canEdit && <button onClick={()=>setAdmin(true)}>共有設定</button>}{onSignOut && <button disabled={!!frozen || prepare} onClick={()=>void run(onSignOut)}>ログアウト</button>}</div></header>
    {demo && <p className="demo">動作確認モード · 進行・素材は仮データです。共有機能は Supabase 設定後に利用できます</p>}
    <div className="statusbar"><span className={audio?'ok':''}>● 音声 {audio?'有効':'未有効'}</span><span className={output?.connected?'ok':''}>● 映像 {signal}</span><span className={online?'ok':'warn'}>● {online?'オンライン':'オフライン'}</span><button onClick={()=>void run(activate)}>音声を有効化</button><button onClick={()=>void run(()=>getEngine().output.open())}>映像出力画面を開く</button></div>
    {(error || output?.error) && <div className="alert" role="alert">{error || output?.error}</div>}
    <div className="workspace">
      <section className="library panel">
        {reorder ? <Reorder media={shown.media} kind={tab} renderCue={renderCue} done={async()=>{await refresh();setReorder(false)}} cancel={()=>{setReorder(false);void refresh()}}/> : <>
        <div className="sectionHead"><h2>進行スケジュール</h2>{canEdit && <button onClick={()=>editSchedule(null)}>＋ 進行項目を追加</button>}{(canEdit || canRegister) && <div className="row">{canEdit && rows.length>1 && <button onClick={()=>setReorder(true)}>並べ替えモード</button>}
          <button className="primary" onClick={()=>{setRegistration('audio');setEdit(null)}}>＋ 曲を登録</button>
          <button className="primary" onClick={()=>{setRegistration('visual');setEdit(null)}}>＋ 映像を登録</button></div>}</div>
        <nav className="tabs" aria-label="メディア種別">{(['all',...kinds] as const).map(k=><button key={k} aria-pressed={tab===k} onClick={()=>setTab(k)}>{k==='all'?'すべて':labels[k]}</button>)}</nav>
        {(canEdit || canRegister) && <p className="cue-move-help">曲の「⠿」をドラッグして移動。同じ項目内は順番変更、別の項目へは末尾に追加します。持ち手の↑↓キーでも順番を変更できます。</p>}
        <p className="cue-move-status" role="status">{cueDrag.source?'移動先で離してください。Escでキャンセル。':moveStatus}</p>
        <div className="schedule-columns" aria-hidden="true"><span>時刻</span><span>プログラム</span><span>音響PC</span><span>映像PC</span></div>
        {[...categories.map(c=>({id:c.id,name:categoryDisplay(c).name,scheduledTime:categoryDisplay(c).time})),{id:null,name:'未分類',scheduledTime:null}].map(group=>{
          const cues=rows.filter(m=>(shown.categories.some(c=>c.id===m.category_id)?m.category_id:null)===group.id)
          if(group.id===null && !cues.length && !cueDrag.source)return null
          if(!cues.length && !(canEdit || canRegister) && (tab!=='all' || group.id===null))return null
          return <section className="schedule-step" key={group.id ?? 'uncategorized'}>
          <div className="schedule-time">{group.scheduledTime ? <time>{group.scheduledTime.slice(0,5)}</time> : <span>—</span>}</div>
          <h3>{group.name}{canEdit && shown.categories.some(category=>category.id===group.id) &&
            <button className="schedule-edit" type="button" aria-label={group.name+'の時刻・項目を編集'} onClick={()=>{
              const category=shown.categories.find(item=>item.id===group.id)
              if(category)editSchedule(category)
            }}>時刻・項目を編集</button>}</h3>
          {([false,true] as const).map(visual=>{
            const lane=cues.filter(m=>isVisual(m)===visual)
            const dropTarget=!!cueDrag.source && isVisual(cueDrag.source)===visual && cueDrag.target?.category===group.id
            return <div data-cue-lane={visual?'visual':'audio'} data-category={group.id ?? ''} className={'cue-lane '+(visual?'visual-lane':'audio-lane')+(dropTarget?' cue-drop-lane':'')} key={String(visual)} aria-label={visual?'映像PC':'音響PC'}>
            {lane.length===0 && <span className="lane-empty" aria-label="登録素材なし">—</span>}
            {lane.map(m=>{
          const active=cueActive(m)
          return <article data-cue-id={m.id} className={'cue'+(active?' active':'')+(cueDrag.source?.id===m.id?' cue-dragging':'')+(dropTarget && cueDrag.target?.before===m.id?' cue-drop-before':'')} key={m.id} style={{'--cue':m.color} as CSSProperties}>
            <button disabled={!isVisual(m) && !frozen && readiness[m.storage_path]==='読み込み中'} className="cuePlay" aria-label={m.title+'を本番出力'} aria-pressed={active} title={active?'停止':'先頭から再生'} onClick={()=>play(m)}><span className="playIcon" aria-hidden>{active?'■':'▶'}</span><span className="cueText"><strong>{m.title}</strong></span></button>
            <div className="cueActions">{!isVisual(m) && <span>{frozen?'準備完了':readiness[m.storage_path] ?? '未準備'}</span>}{active && <span className="ok">{m.media_type==='bgm' && mixer?.isPaused?'一時停止':isVisual(m)?signal:'再生中'}</span>}
              {(canEdit || canRegister) && <button type="button" className="cue-move-handle" disabled={savingMove} aria-label={m.title+'をドラッグして移動'} title="ドラッグして移動（↑↓キーで順番変更）" {...cueDrag.handle(m)} onKeyDown={e=>{
                const step=e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:0
                if(!step)return
                e.preventDefault()
                const index=lane.findIndex(item=>item.id===m.id)
                if(!lane[index+step])return
                void dropCue(m,{category:m.category_id,before:step<0?lane[index-1].id:lane[index+2]?.id ?? null})
              }}>⠿</button>}
              <button onClick={()=>void run(async()=>setPreview({media:m,url:await assets.resolve(m)}))}>確認</button>
              {(canEdit || canRegister) && <><button onClick={()=>{setReusing(false);setError('');setMoving(m)}}>移動</button>{!isVisual(m) && <button onClick={()=>{setReusing(true);setError('');setMoving(m)}}>再利用</button>}<button className="cue-delete" onClick={()=>deleteCue(m)}>削除</button></>}
              {(canEdit || canRegister) && <button onClick={()=>setEdit(m)}>編集</button>}
              {active && m.media_type!=='image' && (!isVisual(m) || output?.sound) && <button aria-label={m.title+'をフェード停止'} onClick={()=>{if(isVisual(m))output?.mute(m.fade_out_ms,m.fade_out_curve ?? 'smooth');else mixer?.fadeMedia(m.id,m);setClock(v=>v+1)}}>フェード停止</button>}
            </div></article>
        })}{dropTarget && cueDrag.target?.before===null && <span className="cue-drop-end">ここに移動（末尾）</span>}</div>
          })}</section>
        })}
        {!rows.length && <p className="empty">表示できるメディアがありません。</p>}
        </>}
      </section>
      <aside className="side">
        <section className="panel monitor"><div className="sectionHead"><h2>映像出力</h2><span className={output?.connected?'ok':'muted'}>{signal}</span></div>
          <div className="inline-output" ref={inlineOutput}/>
          <canvas ref={canvas} width="480" height="270" aria-label="現在の投影映像"/>
          <p>{output?.media?.title ?? '投影素材なし'}</p>
          <div className="row"><button disabled={!video} onClick={()=>void output?.transport('restart')}>頭出し</button></div>
          {video && <PlaybackTimeline key={output?.media?.id} label="動画の再生位置" kind="動画" paused={video.paused} toggle={()=>void output?.transport('toggle')} position={video.currentTime} duration={duration} seek={seconds=>{output?.seek(seconds);setClock(v=>v+1)}}/>}
          <div className="row"><button disabled={!output?.connected} onClick={()=>void run(()=>output?.showStandby())}>待機画面</button><button disabled={!output?.connected} onClick={()=>output?.clear(false)}>黒画面</button></div>
        </section>
        <section className="panel prep"><div className="sectionHead"><h2>本番準備</h2><span className={frozen?'ok':'muted'}>{frozen?'本番モード':'準備モード'}</span></div>
          <ul><li>{audio?'✓':'○'} 音声を有効化</li><li>{output?.connected?'✓':'○'} 投影ウィンドウを接続</li><li>{ready?'✓':'○'} 素材読み込み{ready?'済み':'未実施'}</li><li>{online?'✓':'○'} インターネット接続</li></ul>
          <label className="inline"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>必要な素材を確認</label>
          <label className="inline"><input type="checkbox" checked={backup} onChange={e=>setBackup(e.target.checked)}/>予備素材・機材を準備</label>
          <button className={frozen?'':'primary'} disabled={prepare} onClick={()=>void run(frozen?endShow:stage)}>{frozen?'本番モードを終了':prepare?'準備中…':'事前読み込み・本番モード開始'}</button>
          {!frozen && <p role="status">音声準備 {shown.media.filter(m=>!isVisual(m) && readiness[m.storage_path]==='準備完了').length} / {shown.media.filter(m=>!isVisual(m)).length}</p>}
          {!frozen && Object.values(readiness).includes('読み込み失敗') && <button onClick={()=>setRetry(n=>n+1)}>音声の読み込みを再試行</button>}
          {status && <p role="status">{status}</p>}
        </section>
      </aside>
    </div>
    <footer className="mixer panel"><div className="mixerHead"><div><h2>オーディオミキサー</h2></div>
      <div className="row"><button onClick={()=>setDuck(!(duck??shown.settings.duck))}>ダッキング {(duck??shown.settings.duck)?'ON':'OFF'}</button></div></div>
      <details className="fade-settings"><summary>フェード設定 · {fadeMode==='media'?'曲ごとの設定':`${fadeMs===undefined?'時間を確認':`${fadeMs/1000}秒`} · ${fadeCurve==='smooth'?'なめらか':'一定の割合'}`}</summary>
        <div className="fade-fields">
          <label>フェード設定の使い分け<select value={fadeMode} onChange={e=>setFadeMode(e.target.value as 'all'|'media')}><option value="all">一括設定を使う</option><option value="media">曲ごとの設定を使う</option></select></label>
          <label>フェード時間（秒）<input disabled={fadeMode==='media'} type="number" min="0.1" max="30" step="0.1" inputMode="decimal" value={fadeSeconds} aria-invalid={fadeMode==='all' && fadeMs===undefined} aria-describedby="fade-help" onChange={e=>setFadeSeconds(e.target.value)}/></label>
          <label>音量の下がり方<select disabled={fadeMode==='media'} value={fadeCurve} onChange={e=>setFadeCurve(e.target.value as FadeCurve)}><option value="smooth">なめらか（始めと終わりを緩やかに）</option><option value="linear">一定の割合（直線的に下げる）</option></select></label>
          <button onClick={()=>{setFadeSeconds('5.0');setFadeCurve('smooth');setFadeMode('media')}}>初期値に戻す</button>
        </div>
        <p id="fade-help">一括設定は0.1〜30秒を0.1秒単位で指定。「曲ごとの設定」は登録・編集で保存した値を使います。下の「フェードアウト」は動画音声を含む全音声が対象です。映像は続きます。初期値は「曲ごとの設定」です。再読み込みでも曲ごとの設定に戻ります。</p>
        {fadeMode==='all' && <p role="status">一括設定を使用中：下の「フェードアウト」は曲に保存した設定より、ここで指定した時間・変化を優先します。</p>}
        {fadeMode==='all' && fadeMs===undefined && <p role="alert">時間を0.1〜30秒の範囲で、小数第1位まで入力してください。</p>}
      </details>
      <section className="now-playing" aria-label="BGMプレーヤー">
        <strong>{mixer?.current?.title ?? 'BGM 停止中'}</strong>
        <PlaybackTimeline key={mixer?.current?.id} label="BGMの再生位置" kind="BGM"
          paused={mixer?.isPaused ?? true} toggle={()=>void run(async()=>{await mixer?.toggleBgm();setClock(v=>v+1)})}
          position={mixer?.position ?? 0} duration={mixer?.duration ?? 0}
          seek={seconds=>{mixer?.seekBgm(seconds);setClock(v=>v+1)}}/>
      </section>
      <div className="mixer-controls">
      <div className="levels">{(Object.keys(levels) as (keyof typeof levels)[]).map(k=><label key={k}><span>{levelLabels[k]} <b>{levels[k]}%</b></span><input type="range" min={0} max={100} value={levels[k]} onChange={e=>setLevels({...levels,[k]:+e.target.value})}/></label>)}</div>
      <div className="row stops"><button disabled={fadeMode==='all' && fadeMs===undefined} onClick={()=>{if(fadeMode==='media'){const media=shown.media.find(m=>m.id===output?.media?.id) ?? output?.media;mixer?.stop(undefined,undefined,shown.media);output?.mute(media?.fade_out_ms ?? 5000,media?.fade_out_curve ?? 'smooth')}else if(fadeMs!==undefined){mixer?.stop(fadeMs,fadeCurve);output?.mute(fadeMs,fadeCurve)}}}>フェードアウト</button><button className="danger" onClick={()=>{mixer?.stop(0);output?.mute()}}>全音声停止</button><button className="danger" onClick={()=>output?.clear(false)}>映像停止</button><button className="danger solid" onClick={()=>{mixer?.stop(0);output?.clear(false)}}>全停止</button></div>
      </div>
    </footer>
    {(canEdit || canRegister) && edit!==undefined && <Editor item={edit} registration={edit?undefined:registration}
      onLocal={demo ? (media,url)=>{
        if(url) assets.local.set(media.storage_path,url)
        setLibrary(previous=>({...previous,media:previous.media.some(m=>m.id===media.id)?previous.media.map(m=>m.id===media.id?media:m):[...previous.media,media]}))
      } : undefined} actor={actor} categories={shown.categories} nextOrder={shown.media.reduce((top,m)=>Math.max(top,m.sort_order),0)+1} done={warning=>{setEdit(undefined);if(warning)setError(warning);void refresh()}} cancel={()=>setEdit(undefined)}/>}
    {(canEdit || canRegister) && moving && <dialog open className="panel dialog">
      <form onSubmit={event=>void moveCue(event)}>
        <h2>{reusing?'曲を別の進行項目にも追加':'素材を移動'}</h2>
        <p>{moving.title}</p>
        <label>{reusing?'追加先':'移動先'}<select name="destination" defaultValue={moving.category_id ?? ''} disabled={savingMove}>
          {shown.categories.map(category=><option key={category.id} value={category.id}>
            {categoryDisplay(category).time?.slice(0,5)} {categoryDisplay(category).name}
          </option>)}
          <option value="">未分類</option>
        </select></label>
        {error && <p role="alert">{error}</p>}
        <div className="row"><button className="primary" disabled={savingMove}>{reusing?'追加する':'移動する'}</button>
          <button type="button" disabled={savingMove} onClick={()=>setMoving(null)}>閉じる</button></div>
      </form>
    </dialog>}
    {canEdit && scheduleEdit!==undefined && <dialog open className="panel dialog">
      <form onSubmit={event=>void saveSchedule(event)}>
        <h2>{scheduleEdit?'進行項目を編集':'進行項目を追加'}</h2>
        <fieldset className="fields" disabled={scheduleBusy}>
          <label className="wide">進行項目名<input name="name" defaultValue={scheduleEdit ? categoryDisplay(scheduleEdit).name : ''} required maxLength={114}/></label>
          <label>開始時刻<input name="scheduledTime" type="time" defaultValue={scheduleEdit ? categoryDisplay(scheduleEdit).time?.slice(0,5) ?? '' : ''}/></label>
          <label>表示順<input name="order" type="number" step={1} defaultValue={scheduleEdit?.sort_order ?? shown.categories.reduce((top,category)=>Math.max(top,category.sort_order),-1)+1} required/></label>
        </fieldset>
        <p>表示順の数字が小さい項目から並びます。</p>
        {scheduleError && <p role="alert">{scheduleError}</p>}
        <div className="row"><button className="primary" disabled={scheduleBusy}>保存</button>
          <button type="button" disabled={scheduleBusy} onClick={()=>setScheduleEdit(undefined)}>閉じる</button></div>
      </form>
    </dialog>}
    {canEdit && admin && <Administration actor={actor} settings={shown.settings} categories={shown.categories} media={shown.media} refresh={()=>void refresh()} close={()=>setAdmin(false)}/>}
    {preview && <Preview {...preview} close={()=>setPreview(null)}/>}
  </main>
}
const demoRequested = new URLSearchParams(location.search).get('demo') === '1'
createRoot(document.getElementById('root')!).render(demoRequested ? <Board actor={demoUser} demo/> : <Gate/>)
