import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {createServer} from 'vite'
import {chromium} from '../node_modules/.qa/node_modules/playwright-core/index.mjs'

const origin='http://127.0.0.1:4176'
const vite=await createServer({server:{host:'127.0.0.1',port:4176,strictPort:true},define:{
  'import.meta.env.VITE_SUPABASE_URL':JSON.stringify('https://entry-test.supabase.co'),
  'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':JSON.stringify('sb_publishable_fixture'),
}})
await vite.listen()
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const checks=[]
async function test(name,fn){await fn();checks.push(name);console.log('PASS: '+name)}
async function fixture(){
  const context=await browser.newContext({viewport:{width:1280,height:800}})
  const page=await context.newPage(),calls=[],errors=[]
  let denied=false
  page.on('pageerror',e=>errors.push(e.message))
  const user={id:'00000000-0000-4000-8000-000000000001',aud:'authenticated',role:'authenticated',email:'test@example.invalid',created_at:'2026-12-07'}
  const session={access_token:'eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({sub:user.id,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.test',token_type:'bearer',expires_in:3600,refresh_token:'test-refresh',user}
  await context.routeWebSocket(/entry-test\.supabase\.co/,socket=>socket.close())
  await context.route('https://entry-test.supabase.co/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname
    const json=data=>route.fulfill({contentType:'application/json',body:JSON.stringify(data)})
    if(path.endsWith('/open-shared-link')){calls.push(request.postDataJSON().code);return denied?route.fulfill({status:403,contentType:'application/json',body:'{"error":"denied"}'}):json({token_hash:'test-hash'})}
    if(path.endsWith('/verify') || path.endsWith('/token'))return json(session)
    if(path.endsWith('/user'))return json(user)
    if(path.endsWith('/profiles'))return json({user_id:user.id,display_name:'接続テスト',role:'editor'})
    if(path.endsWith('/categories'))return json([{id:'test-category',name:'テスト',sort_order:1,color:'#ffffff'}])
    if(path.endsWith('/settings'))return json({setting_value:{}})
    if(path.endsWith('/media'))return json([])
    return json(null)
  })
  return {context,page,calls,errors,deny:value=>{denied=value}}
}
try{
  let f=await fixture(),p=f.page
  await p.goto(origin)
  await test('通常URLは専用リンク案内を表示し、メール・パスワードを要求しない',async()=>{
    await p.getByRole('heading',{name:'実行委員専用リンクで開く'}).waitFor()
    assert.equal(await p.getByLabel('メールアドレス',{exact:true}).isVisible(),false)
    assert.equal(await p.getByLabel('パスワード',{exact:true}).isVisible(),false)
  })
  const link=p.getByLabel('専用リンクを貼り付けて開く'),open=p.getByRole('button',{name:'操作画面へ進む'})
  await test('通常URLのみ・他サイト・別パスは送信前に拒否',async()=>{
    for(const value of [origin, 'https://example.invalid/#av=do-not-send',origin+'/other/#av=do-not-send']){
      await link.fill(value);await open.click();await p.getByRole('alert').waitFor();assert.equal(f.calls.length,0)
    }
  })
  await test('幅390pxで横にはみ出さず、リンクの入力内容は伏せ字',async()=>{
    await p.setViewportSize({width:390,height:844})
    assert.equal(await link.getAttribute('type'),'password')
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await link.fill('')
    await mkdir('node_modules/.qa/evidence',{recursive:true})
    await p.screenshot({path:'node_modules/.qa/evidence/committee-entry-mobile.png'})
    await p.setViewportSize({width:1280,height:800})
  })
  await test('貼り付けた専用リンクで接続し操作画面へ進む',async()=>{
    await link.fill(origin+'/#av=fixture-link');await open.click()
    await p.getByRole('button',{name:'＋ 曲を登録',exact:true}).waitFor()
    assert.deepEqual(f.calls,['fixture-link'])
    assert.equal(new URL(p.url()).search,'')
    assert.equal(new URL(p.url()).hash,'')
  })
  await test('ログアウト後は専用リンク案内に戻る',async()=>{
    await p.getByRole('button',{name:'ログアウト',exact:true}).click()
    await p.getByRole('heading',{name:'実行委員専用リンクで開く'}).waitFor()
  })
  assert.deepEqual(f.errors,[]);await f.context.close()
  f=await fixture();p=f.page
  await test('専用リンクを直接開けば入力不要で操作画面へ進む',async()=>{
    await p.goto(origin+'/#av=direct-fixture')
    await p.getByRole('button',{name:'＋ 曲を登録',exact:true}).waitFor()
    assert.deepEqual(f.calls,['direct-fixture'])
  })
  assert.deepEqual(f.errors,[]);await f.context.close()
  f=await fixture();p=f.page;f.deny(true)
  await test('無効・失効リンクはエラーと入力欄を表示する',async()=>{
    await p.goto(origin+'/#av=retry-fixture')
    await p.getByRole('alert').waitFor()
    assert.equal(await p.getByLabel('専用リンクを貼り付けて開く').isVisible(),true)
    assert.equal(await p.getByRole('button',{name:'＋ 曲を登録',exact:true}).count(),0)
  })
  await test('接続失敗後、同じリンクを貼り直して再試行できる',async()=>{
    f.deny(false)
    await p.getByLabel('専用リンクを貼り付けて開く').fill(origin+'/#av=retry-fixture')
    await p.getByRole('button',{name:'操作画面へ進む'}).click()
    await p.getByRole('button',{name:'＋ 曲を登録',exact:true}).waitFor()
    assert.deepEqual(f.calls,['retry-fixture','retry-fixture'])
  })
  assert.deepEqual(f.errors,[]);await f.context.close()
  f=await fixture();p=f.page
  await test('設定済みアカウントの補助ログインも維持',async()=>{
    await p.goto(origin)
    await p.getByText('アカウントを設定済みの方',{exact:true}).click()
    await p.getByLabel('メールアドレス',{exact:true}).fill('test@example.invalid')
    await p.getByLabel('パスワード',{exact:true}).fill('fixture-only')
    await p.getByRole('button',{name:'ログイン',exact:true}).click()
    await p.getByRole('button',{name:'＋ 曲を登録',exact:true}).waitFor()
  })
  assert.deepEqual(f.errors,[]);await f.context.close()
  await writeFile('node_modules/.qa/evidence/committee-entry-results.json',JSON.stringify({scope:'Local UI with isolated mock Supabase responses; no real shared link used',checks},null,2))
}finally{await browser.close();await vite.close()}
