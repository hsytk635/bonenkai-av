import { useEffect, useRef, useState, type FormEvent, type PointerEvent, type ReactNode } from 'react'
import { bucket, db, fileFamily, inspect, probe, saveScheduleCategory, upload } from './data'
import { categoryDisplay, isVisual, kinds, labels, message, type Category, type Media, type Profile, type Settings } from './model'
import { mediaFadeMilliseconds, mediaFadeCurve } from './fade'
const roles = {admin:'実行委員',editor:'編集者',viewer:'閲覧者'}
export {roles}
const check = ({error}:{error:unknown}) => { if (error) throw error }
export function Editor({item,categories,actor,nextOrder,done,cancel,registration,onLocal}:{item:Media | null; categories:Category[];actor:Profile;nextOrder:number;done:(warning?:string)=>void;cancel:()=>void;registration?:'audio'|'visual';onLocal?:(media:Media,url?:string)=>void}) {
  const allowedKinds = kinds.filter(kind=>!registration || (registration==='visual')===(kind==='video' || kind==='image'))
  const [kind,setKind] = useState(item?.media_type ?? allowedKinds[0])
  const [busy,setBusy] = useState(false)
  const [progress,setProgress] = useState(0)
  const [error,setError] = useState('')
  const [title,setTitle] = useState(item?.title ?? '')
  function chooseFile(file?:File) {
    if(!file)return
    const family=fileFamily(file.name)
    if((family==='video' || family==='image') && allowedKinds.includes(family))setKind(family)
    if(family==='audio' && allowedKinds.includes('bgm'))setKind(value=>value==='video' || value==='image'?'bgm':value)
    setTitle(value=>value || file.name.replace(/\.[^.]+$/,'').slice(0,120))
    setError('')
  }
  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const file = f.get('file')
    const id = item?.id ?? crypto.randomUUID()
    const pending:string[]=[]
    let warning:string|undefined
    setBusy(true);setError('');setProgress(0)
    try {
      const fields = {title:String(f.get('title')).trim(),media_type:kind,category_id:f.get('category') || null,color:f.get('color'),volume:Number(f.get('volume')),sort_order:Number(f.get('order')),fade_in_ms:mediaFadeMilliseconds(f.get('fadeIn')),fade_out_ms:mediaFadeMilliseconds(f.get('fadeOut')),fade_in_curve:mediaFadeCurve(f.get('fadeInCurve')),fade_out_curve:mediaFadeCurve(f.get('fadeOutCurve')),loop_enabled:f.has('loop'),ducking_enabled:f.has('duck'),end_action:f.get('end')}
      if (!fields.title) throw new Error('表示名を入力してください')
      if (item && (!(file instanceof File) || !file.name)) {
        if(onLocal) onLocal({...item,...fields,category_id:fields.category_id ? String(fields.category_id) : null,color:String(fields.color),end_action:fields.end_action as Media['end_action'],updated_at:new Date().toISOString()})
        else check(await db!.from('media').update(fields).eq('id',id).select('id').single())
      }
      else {
        if (!(file instanceof File)) throw new Error('ファイルを選択してください')
        const {ext,mime,checksum}=await inspect(file,kind)
        if (onLocal) {
          const url=URL.createObjectURL(file)
          try {
            const {duration}=await probe(url,kind)
            const now=new Date().toISOString()
            onLocal({
              ...fields,id,category_id:fields.category_id ? String(fields.category_id) : null,
              color:String(fields.color),end_action:fields.end_action as Media['end_action'],
              storage_path:item ? crypto.randomUUID() : id,thumbnail_path:null,file_name:file.name,mime_type:mime,file_size:file.size,
              duration,created_by:actor.user_id,created_at:now,updated_at:now,checksum,
            },url)
          } catch (e) { URL.revokeObjectURL(url); throw e }
          done()
          return
        }
        const duplicate=await db!.from('media').select('title').eq('checksum',checksum).limit(1).maybeSingle()
        check(duplicate)
        if (duplicate.data) throw new Error('同じファイルが登録済みです — '+duplicate.data.title)
        const local = URL.createObjectURL(file)
        const media = await probe(local,kind,true).finally(()=>URL.revokeObjectURL(local))
        const prefix = actor.user_id+'/'+(item ? crypto.randomUUID() : id)
        const path = prefix+'/original.'+ext
        pending.push(path)
        await upload(path,file,mime,setProgress)
        let thumbnail:string | null=null
        if (media.blob) {
          thumbnail=prefix+'/thumb.jpg'
          pending.push(thumbnail)
          await upload(thumbnail,media.blob,'image/jpeg',()=>{})
        }
        const updated = {...fields,storage_path:path,thumbnail_path:thumbnail,file_name:file.name,mime_type:mime,file_size:file.size,duration:media.duration,checksum}
        if (item) {
          const result = await db!.from('media').update(updated).eq('id',id).eq('storage_path',item.storage_path).select('id').maybeSingle()
          check(result)
          if (!result.data) throw new Error('この素材は別の操作で変更されました。開き直してください。')
        } else check(await db!.from('media').insert({...updated,id,created_by:actor.user_id}))
        pending.length=0
        if (item) {
          const previous=[item.storage_path,...(item.thumbnail_path?[item.thumbnail_path]:[])]
          try {await removeUnusedFiles(previous)}
          catch {warning='差し替えは完了しました。旧ファイルの整理が必要です。'}
        }
      }
      done(warning)
    } catch (e) {
      const cleanup = pending.length ? await db!.storage.from(bucket).remove(pending) : null
      setError(message(e)+(cleanup?.error ? ' ／ 未使用ファイルの整理が必要です' : ''))
    } finally {setBusy(false)}
  }
  return <dialog open className="panel dialog"><form onSubmit={save}>
    <h2>{item?'メディア編集':registration==='visual'?'映像を登録':'曲を登録'}</h2>
    {onLocal && <p>デモに登録した素材は、このタブでのみ使えます。</p>}
    <fieldset disabled={busy} className="fields">
      <label>表示名<input name="title" required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)}/></label>
      <label>種別<select value={kind} disabled={!!item} onChange={e=>setKind(e.target.value as Media['media_type'])}>{allowedKinds.map(k=><option key={k} value={k}>{labels[k]}</option>)}</select></label>
      <label className="wide">{item?'差し替えファイル（任意・50 MBまで）':'ファイル（50 MBまで）'}<input name="file" type="file" required={!item} accept={item ? (kind==='video'?'.mp4,.webm':kind==='image'?'.png,.jpg,.jpeg,.webp':'.mp3,.wav,.m4a') : registration==='audio'?'.mp3,.wav,.m4a':'.mp4,.webm,.png,.jpg,.jpeg,.webp'} onChange={e=>{if(!item)chooseFile(e.target.files?.[0])}}/></label>
      {kind==='video' && <p className="wide">MP4は映像H.264・音声AACを推奨します。</p>}
      <label>進行項目<select name="category" defaultValue={item ? item.category_id ?? '' : categories[0]?.id ?? ''}><option value="">未分類</option>{categories.map(c=><option key={c.id} value={c.id}>{categoryDisplay(c).time?.slice(0,5)} {categoryDisplay(c).name}</option>)}</select></label>
      <label>表示色<input name="color" type="color" defaultValue={item?.color ?? '#65c5b1'}/></label>
      <label>音量（%）<input name="volume" type="number" min="0" max="100" defaultValue={item?.volume ?? 100} required/></label>
      <label>並び順<input name="order" type="number" defaultValue={item?.sort_order ?? nextOrder} required/></label>
      <label>フェードイン（秒）<input name="fadeIn" type="number" min="0" max="30" step="0.001" inputMode="decimal" defaultValue={(item?.fade_in_ms ?? 0)/1000} required/></label>
      <label>フェードインの変化<select name="fadeInCurve" defaultValue={item?.fade_in_curve ?? (item?'linear':'smooth')}><option value="smooth">なめらか</option><option value="linear">一定の割合</option></select></label>
      <label>フェードアウト（秒）<input name="fadeOut" type="number" min="0" max="30" step="0.001" inputMode="decimal" defaultValue={(item?.fade_out_ms ?? 5000)/1000} required/></label>
      <label>フェードアウトの変化<select name="fadeOutCurve" defaultValue={item?.fade_out_curve ?? 'smooth'}><option value="smooth">なめらか</option><option value="linear">一定の割合</option></select></label>
      <p className="wide">0〜30秒、小数第3位まで指定できます。フェードアウトは曲の終了前に自動で音量を下げます（例：5秒なら終了5秒前から）。0秒は自動フェードなし。自動フェードを使う場合は「ループ」をOFFにしてください。曲より長い秒数は曲全体でフェードします。動画は音声のみ対象です。保存したアウト設定は再生中にも反映し、イン設定は次の再生から適用します。「フェード停止」でも同じ設定を使えます。</p>
      <label>終了後<select name="end" defaultValue={item?.end_action ?? 'standby'}><option value="standby">待機画面</option><option value="hold">最終フレーム保持</option><option value="black">黒画面</option></select></label>
      <div><label className="inline"><input type="checkbox" name="loop" defaultChecked={item?.loop_enabled ?? kind==='bgm'}/>ループ</label><label className="inline"><input type="checkbox" name="duck" defaultChecked={item?.ducking_enabled ?? true}/>ダッキング対象</label></div>
    </fieldset>
    {busy && <p role="status">処理中 <progress value={progress} max={100}/> {progress}%</p>}{error && <p role="alert">{error}</p>}
    <div className="row"><button className="primary" disabled={busy}>保存</button><button type="button" disabled={busy} onClick={cancel}>閉じる</button></div>
  </form></dialog>
}
async function removeUnusedFiles(paths:string[]) {
  const available:string[]=[]
  for (const path of paths) {
    const result=await db!.from('media').select('id').or('storage_path.eq.'+path+',thumbnail_path.eq.'+path).limit(1)
    check(result)
    if (!result.data?.length) available.push(path)
  }
  if (available.length) check(await db!.storage.from(bucket).remove(available))
}
export async function removeMedia(m:Media) {
  check(await db!.from('media').delete().eq('id',m.id).select('id').single())
  await removeUnusedFiles([m.storage_path,...(m.thumbnail_path?[m.thumbnail_path]:[])])
}
export function Administration({actor,settings,media,categories,refresh,close}:{actor:Profile;settings:Settings;media:Media[];categories:Category[];refresh:()=>void;close:()=>void}) {
  const canManageMembers=actor.role==='admin'
  const [members,setMembers]=useState<Profile[]>([])
  const [status,setStatus]=useState('')
  const [busy,setBusy]=useState(false)
  const [category,setCategory]=useState<Category|null>(null)
  async function getMembers() {
    const result=await db!.from('profiles').select('*').order('display_name')
    check(result);setMembers(result.data as Profile[])
  }
  useEffect(()=>{if (canManageMembers) void getMembers().catch(e=>setStatus(message(e)))},[canManageMembers])
  async function run(job:()=>Promise<void>) {
    setBusy(true);setStatus('')
    try {await job();refresh();setStatus('設定を更新しました')}
    catch (e) {setStatus(message(e))}
    finally {setBusy(false)}
  }
  function values(e:FormEvent<HTMLFormElement>) {e.preventDefault();return new FormData(e.currentTarget)}
  return <dialog open className="panel dialog"><h2>共有設定</h2>
    <fieldset disabled={busy}>
    {canManageMembers && <>
      <form onSubmit={e=>{
        const f=values(e)
        const setting_value={duck:f.has('duck'),reduction:Number(f.get('reduction')),attack:Number(f.get('attack')),release:Number(f.get('release')),standby:String(f.get('standby') ?? '')}
        void run(async()=>check(await db!.from('settings').upsert({setting_key:'show',setting_value},{onConflict:'setting_key'}).select('setting_key').single()))
      }}>
        <h3>待機映像・ダッキング既定値</h3>
        <div className="fields">
          <label className="inline"><input name="duck" type="checkbox" defaultChecked={settings.duck}/>ダッキング有効</label>
          <label>低減率（%）<input type="number" name="reduction" min="0" max="100" defaultValue={settings.reduction} required/></label>
          <label>Attack（ms）<input type="number" name="attack" min="0" max="10000" defaultValue={settings.attack} required/></label>
          <label>Release（ms）<input type="number" name="release" min="0" max="10000" defaultValue={settings.release} required/></label>
          <label>待機映像<select name="standby" defaultValue={settings.standby}><option value="">イベントタイトル</option>{media.filter(isVisual).map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
        </div><button>共有設定を保存</button>
      </form>
      <h3>メンバー</h3>
      <form className="row" onSubmit={e=>{const f=values(e);void run(async()=>{const result=await db!.functions.invoke('invite-member',{body:{email:f.get('email'),display_name:f.get('name'),role:f.get('role'),redirectTo:new URL('.',location.href).href}});check(result); await getMembers()})}}>
        <input type="email" name="email" placeholder="メールアドレス" aria-label="招待先メール" required/><input name="name" placeholder="表示名" aria-label="表示名" required maxLength={120}/><select name="role" aria-label="招待する権限"><option value="viewer">閲覧者</option><option value="editor">編集者</option></select><button>招待メールを送る</button>
      </form>
      {members.map(p=><div className="row member" key={p.user_id}><span>{p.display_name}</span>{p.role==='admin'?<span>{roles.admin}</span>:<><select aria-label={p.display_name+'の権限'} value={p.role} onChange={e=>{const role=e.target.value;void run(async()=>{check(await db!.rpc('manage_member',{target:p.user_id,next_role:role}));await getMembers()})}}><option value="viewer">閲覧者</option><option value="editor">編集者</option></select><button type="button" className="danger" onClick={()=>{if(confirm(p.display_name+' のアクセスを取り消しますか？'))void run(async()=>{check(await db!.rpc('manage_member',{target:p.user_id,next_role:null}));await getMembers()})}}>アクセス取消</button></>}</div>)}
    </>}
    <h3>進行項目（カテゴリ）</h3>
    <select aria-label="編集するカテゴリ" value={category?.id ?? ''} onChange={e=>setCategory(categories.find(c=>c.id===e.target.value) ?? null)}><option value="">新規カテゴリ</option>{categories.map(c=><option key={c.id} value={c.id}>{categoryDisplay(c).time?.slice(0,5)} {categoryDisplay(c).name}</option>)}</select>
    <form className="row" key={category?.id ?? 'new'} onSubmit={e=>{const f=values(e);void run(async()=>{await saveScheduleCategory(category,f,String(f.get('color')));setCategory(null)})}}>
      <input name="name" aria-label="カテゴリ名" placeholder="カテゴリ名" defaultValue={category ? categoryDisplay(category).name : ''} maxLength={114} required/><input type="color" name="color" aria-label="カテゴリ色" defaultValue={category?.color ?? '#65c5b1'}/><input type="number" name="order" aria-label="カテゴリ並び順" defaultValue={category?.sort_order ?? 0} required/><input type="time" name="scheduledTime" aria-label="開始時刻（任意）" defaultValue={category ? categoryDisplay(category).time?.slice(0,5) ?? '' : ''}/><button>カテゴリを保存</button>
      {category && <button type="button" className="danger" onClick={()=>{if(confirm('カテゴリを削除しますか？ メディアは未分類になります。'))void run(async()=>{check(await db!.from('categories').delete().eq('id',category.id).select('id').single());setCategory(null)})}}>削除</button>}
    </form>
    </fieldset><p role="status">{status}</p><button disabled={busy} onClick={close}>閉じる</button>
  </dialog>
}

export function Reorder({media,kind,renderCue,done,cancel}:{
  media:Media[];kind:Media['media_type']|'all';renderCue:(item:Media)=>ReactNode;done:()=>Promise<void>;cancel:()=>void
}) {
  const [original]=useState(()=>media.map(m=>m.id))
  const [items,setItems]=useState(()=>[...media])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [dragging,setDragging]=useState<string|null>(null)
  const [target,setTarget]=useState<string|null>(null)
  const drag=useRef<{id:string;pointer:number}|null>(null)
  const eligible=(item:Media)=>kind==='all' || item.media_type===kind
  const visible=items.filter(eligible)
  function move(fromId:string,toId:string) {
    if(fromId===toId)return
    setItems(current=>{
      const subset=current.filter(eligible)
      const from=subset.findIndex(m=>m.id===fromId)
      const to=subset.findIndex(m=>m.id===toId)
      if(from<0 || to<0)return current
      const [item]=subset.splice(from,1)
      subset.splice(to,0,item)
      let index=0
      return current.map(m=>eligible(m)?subset[index++]:m)
    })
  }
  function atPointer(e:PointerEvent) {
    return document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-reorder-id]')?.dataset.reorderId
  }
  function start(e:PointerEvent<HTMLDivElement>) {
    if(busy || drag.current || e.button!==0 || !e.isPrimary || !(e.target instanceof Element))return
    const card=e.target.closest<HTMLElement>('[data-reorder-id]')
    const id=card?.dataset.reorderId
    if(!id || (e.pointerType!=='mouse' && !e.target.closest('.drag-handle')))return
    // On touch, leave the rest of the card available for scrolling the page.
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current={id,pointer:e.pointerId}
    setDragging(id)
    setTarget(id)
  }
  function hover(e:PointerEvent<HTMLDivElement>) {
    if(drag.current?.pointer!==e.pointerId)return
    if(e.clientY<48)window.scrollBy(0,-16)
    else if(e.clientY>window.innerHeight-48)window.scrollBy(0,16)
    setTarget(atPointer(e)??null)
  }
  function finish(e:PointerEvent<HTMLDivElement>,drop:boolean) {
    const active=drag.current
    if(!active || active.pointer!==e.pointerId)return
    drag.current=null
    setDragging(null)
    setTarget(null)
    const position=drop ? atPointer(e) : undefined
    if(position)move(active.id,position)
  }
  async function save() {
    setBusy(true)
    setError('')
    try {
      check(await db!.rpc('reorder_media',{original_ids:original,ordered_ids:items.map(m=>m.id)}))
      await done()
    } catch(e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  const changed=items.some((item,index)=>item.id!==original[index])
  return <section aria-label="並べ替え" className="reorder">
    <div className="sectionHead"><h2>並べ替えモード</h2><div className="row">
      <button disabled={busy} onClick={cancel}>キャンセル</button>
      <button className="primary" disabled={!changed || busy || !!dragging} onClick={()=>void save()}>{busy?'保存中…':'順番を保存'}</button>
    </div></div>
    <p>カードをドラッグして順番を変えます。スマホでは右の持ち手を使います。</p>
    {error && <p role="alert" className="alert">{error}</p>}
    <div className="cards" onDragStart={e=>e.preventDefault()} onPointerDown={start} onPointerMove={hover} onPointerUp={e=>finish(e,true)}
      onPointerCancel={e=>finish(e,false)} onLostPointerCapture={e=>finish(e,false)}>
      {visible.map((item,index)=><article key={item.id} data-reorder-id={item.id}
        className={'cue drag-card'+(dragging===item.id?' dragging':'')+(target===item.id && dragging!==item.id?' drag-target':'')}
        style={{borderLeftColor:item.color}}>
        <div className="cuePlay">{renderCue(item)}
          <button type="button" className="drag-handle" disabled={busy}
            aria-label={item.title+'の位置を変更'} aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
            onKeyDown={e=>{
              const step=e.key==='ArrowUp' || e.key==='ArrowLeft' ? -1 : e.key==='ArrowDown' || e.key==='ArrowRight' ? 1 : 0
              const neighbor=visible[index+step]
              if(step && neighbor){e.preventDefault();move(item.id,neighbor.id)}
            }}>⠿</button>
        </div>
        <div className="cueActions drag-position"><span>{index+1} 番</span></div>
      </article>)}
    </div>
  </section>
}
