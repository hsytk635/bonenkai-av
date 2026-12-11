import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {createServer} from 'vite'
import {chromium} from '../node_modules/.qa/node_modules/playwright-core/index.mjs'

const remote=process.env.AV_TEST_URL
const vite=remote ? null : await createServer({server:{host:'127.0.0.1',port:4177,strictPort:true}})
await vite?.listen()
const browser=await chromium.launch({executablePath:process.argv[2] ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const page=await browser.newPage({viewport:{width:1440,height:1000}})
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
const dir='docs/fade-check-20261212'
await mkdir(dir,{recursive:true})
try {
  await page.goto(remote ?? 'http://127.0.0.1:4177/')
  await page.getByRole('heading',{name:'忘年会 AVコントローラー'}).waitFor()
  const result={}
  if(!remote) result.audio=await page.evaluate(async()=>{
    const {fadeGain,fadeMilliseconds}=await import('/src/fade.ts')
    const {Mixer}=await import('/src/mixer.ts')
    const {makeDemo}=await import('/src/demo.ts')
    const require=(ok,label)=>{if(!ok)throw Error(label)}
    const delay=ms=>new Promise(r=>setTimeout(r,ms))
    const measurements=[]
    for(const input of ['', ' ', '0', '-1', '30.1','NaN','Infinity','.15']) require(fadeMilliseconds(input)===undefined,'invalid '+input)
    for(const [input,expected] of [['0.1',100],['5',5000],['7.3',7300],['30',30000]]) require(fadeMilliseconds(input)===expected,'valid '+input)
    // Render the actual Web Audio automation independently of wall-clock timers.
    for(const curve of ['smooth','linear']) {
      const ctx=new OfflineAudioContext(1,57600,48000)
      const source=ctx.createConstantSource(), gain=ctx.createGain()
      gain.gain.value=.6
      source.connect(gain).connect(ctx.destination);source.start()
      fadeGain(gain.gain,.1,1000,curve)
      const data=(await ctx.startRendering()).getChannelData(0)
      const expected=curve==='smooth' ? [.6,.512132,.3,.087868,0] : [.6,.45,.3,.15,0]
      const actual=[.1,.35,.6,.85,1.1].map(t=>data[Math.round(t*48000)])
      actual.forEach((v,i)=>require(Math.abs(v-expected[i])<.0001,curve+' rendered checkpoint '+i))
      for(let i=4801;i<data.length;i++) require(data[i]<=data[i-1]+1e-6,curve+' monotonic')
      const maxStep=Math.max(...Array.from(data.slice(1), (v,i)=>Math.abs(v-data[i])))
      require(maxStep<.00003,curve+' click-free rendered steps')
      measurements.push({curve,actual,maxStep})
    }
    // Interrupt an in-flight ramp with and without cancelAndHoldAtTime.
    for(const fallback of [false,true]) {
      const ctx=new OfflineAudioContext(1,48000,48000)
      const source=ctx.createConstantSource(), gain=ctx.createGain()
      source.connect(gain).connect(ctx.destination);source.start()
      gain.gain.setValueAtTime(.8,0);gain.gain.linearRampToValueAtTime(.2,.8)
      const pause=ctx.suspend(.4)
      const render=ctx.startRendering()
      await pause
      const held=gain.gain.value
      if(fallback)Object.defineProperty(gain.gain,'cancelAndHoldAtTime',{value:undefined})
      fadeGain(gain.gain,ctx.currentTime,400,'smooth')
      await ctx.resume()
      const data=(await render).getChannelData(0)
      const n=Math.round(.4*48000)
      require(Math.abs(data[n]-held)<.005,'interrupted start')
      require(Math.abs(data[n]-data[n-1])<.005,'interrupted continuity')
      require(Math.abs(data[45000])<1e-6,'interrupted silence')
    }
    const local=new Map(), [bgm,,effect]=makeDemo(local)
    const m=new Mixer()
    await m.ctx.resume()
    await m.play(bgm,async()=>local.get(bgm.storage_path))
    await m.play({...effect,loop_enabled:true},async()=>local.get(effect.storage_path))
    await delay(200)
    const duck=m.duck.gain.value
    m.stop(700,'smooth')
    const track=m.bgm, voice=[...m.voices][0]
    const initial=track.gain.gain.value
    m.muteVideo(700,'smooth')
    await delay(150)
    require(track.gain.gain.value>initial*.7,'gentle start')
    require(Math.abs(m.duck.gain.value-duck)<.01,'duck held during fade')
    m.stop(700,'smooth') // must not restart the countdown or lift volume
    await delay(650)
    require(!m.current && m.voices.size===0,'fade stops BGM and voice despite repeat')
    require(track.gain.gain.value<.0001 && voice.gain.gain.value<.0001,'fade reaches silence')
    await m.play(bgm,async()=>local.get(bgm.storage_path))
    m.stop(700)
    await delay(100)
    m.stop(0)
    require(!m.current,'emergency stop overrides fade')
    await m.play(bgm,async()=>local.get(bgm.storage_path))
    m.stop(700)
    await delay(100)
    await m.play(bgm,async()=>local.get(bgm.storage_path))
    await delay(750)
    require(m.current?.id===bgm.id && !m.isPaused,'old timer cannot stop new playback')
    m.stop(700)
    await delay(100)
    m.toggleBgm();await m.toggleBgm()
    await delay(750)
    require(m.current?.id===bgm.id && !m.isPaused,'resume cancels old fade stop')
    m.videoPlaying({...bgm,media_type:'video'},true)
    await delay(40)
    m.muteVideo(500,'smooth')
    await delay(150)
    const videoLevel=m.videoGate.gain.value
    m.muteVideo(500,'smooth')
    require(Math.abs(m.videoGate.gain.value-videoLevel)<.03,'video repeat continuous')
    await delay(450)
    require(m.videoGate.gain.value<.0001,'video fade finished')
    m.videoPlaying({...bgm,media_type:'video'},true)
    await delay(40)
    require(m.videoGate.gain.value>.99,'new video restores gate')
    m.stop(0);m.clearBuffers();await m.ctx.close()
    return {measurements,validation:'PASS',interruptions:'PASS',transport:'PASS',ducking:'PASS',video:'PASS'}
  })
  const settings=page.locator('.fade-settings')
  const stop=page.getByRole('button',{name:'フェードアウト',exact:true})
  await settings.locator('summary').click()
  const mode=page.getByRole('combobox',{name:'フェード設定の使い分け',exact:true})
  assert.equal(await mode.inputValue(),'media')
  await mode.selectOption('all')
  const seconds=page.getByRole('spinbutton',{name:'フェード時間（秒）'})
  assert.equal(await seconds.inputValue(),'5.0')
  for(const value of ['', '0', '30.1', '0.15']) {
    await seconds.fill(value)
    assert.equal(await stop.isDisabled(),true)
    await settings.getByRole('alert').waitFor()
  }
  await seconds.fill('7.3')
  assert.equal(await stop.isEnabled(),true)
  await page.getByRole('combobox',{name:'音量の下がり方'}).selectOption('linear')
  assert.match(await settings.locator('summary').innerText(),/7.3秒.*一定の割合/)
  await page.getByRole('button',{name:'初期値に戻す',exact:true}).click()
  assert.equal(await mode.inputValue(),'media')
  await mode.selectOption('all')
  assert.equal(await seconds.inputValue(),'5.0')
  assert.equal(await page.getByRole('combobox',{name:'音量の下がり方'}).inputValue(),'smooth')
  for(const viewport of [{width:1440,height:1000},{width:390,height:844}]) {
    await page.setViewportSize(viewport)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow')
    await page.locator('footer.mixer').screenshot({path:`${dir}/${remote?'production':'local'}-${viewport.width}.png`})
  }
  await page.setViewportSize({width:1440,height:1000})
  await seconds.fill('1.2')
  await settings.locator('summary').click()
  await page.getByRole('button',{name:'音声を有効化',exact:true}).click()
  await page.getByRole('button',{name:'開場BGMを本番出力'}).click()
  await page.waitForFunction(()=>!document.querySelector('input[aria-label="BGMの再生位置"]')?.disabled)
  await stop.click()
  await page.waitForTimeout(300)
  assert.equal(await page.getByText('BGM 停止中',{exact:true}).count(),0,'not stopped abruptly')
  await page.getByText('BGM 停止中',{exact:true}).waitFor({timeout:5000})
  assert.deepEqual(errors,[])
  result.ui='PASS';result.consoleErrors=errors;result.production=!!remote
  await writeFile(`${dir}/${remote?'production':'local'}-results.json`,JSON.stringify(result,null,2))
  console.log(JSON.stringify(result))
} finally {await browser.close();await vite?.close()}
