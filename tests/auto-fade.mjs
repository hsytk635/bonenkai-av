import assert from 'node:assert/strict'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {createServer} from 'vite'
import {chromium} from '../node_modules/.qa/node_modules/playwright-core/index.mjs'

const remote=process.env.AV_TEST_URL
const vite=remote ? null : await createServer({server:{host:'127.0.0.1',port:4179,strictPort:true}})
await vite?.listen()
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'})
const page=await browser.newPage({viewport:{width:1440,height:1000}})
const errors=[];page.on('pageerror',e=>errors.push(e.message))
// Observe the actual browser GainNodes without adding a production debug API.
await page.addInitScript(()=>{
  window.qaGains=[]
  const create=AudioContext.prototype.createGain
  AudioContext.prototype.createGain=function(){const node=create.call(this);window.qaGains.push(node);return node}
})
try {
  await page.goto(remote ?? 'http://127.0.0.1:4179/')
  await page.getByRole('heading',{name:'忘年会 AVコントローラー'}).waitFor()
  const result={production:!!remote}
  if(!remote) result.engine=await page.evaluate(async video=>{
    const {scheduleEndFade}=await import('/src/auto-fade.ts')
    const {Mixer}=await import('/src/mixer.ts')
    const {Output}=await import('/src/output.ts')
    const {makeDemo}=await import('/src/demo.ts')
    const require=(ok,label)=>{if(!ok)throw Error(label)}
    const delay=ms=>new Promise(r=>setTimeout(r,ms))
    const samples=[]
    for(const curve of ['smooth','linear']) {
      const ctx=new OfflineAudioContext(1,48000*4,48000),source=ctx.createConstantSource(),gain=ctx.createGain()
      source.connect(gain).connect(ctx.destination);source.start()
      scheduleEndFade(gain.gain,0,0,4,{fade_out_ms:2000,fade_out_curve:curve})
      const data=(await ctx.startRendering()).getChannelData(0)
      const actual=[1,2,2.5,3,3.5,3.999].map(t=>data[Math.round(t*48000)])
      const expected=curve==='smooth'?[1,1,.853553,.5,.146447,0]:[1,1,.75,.5,.25,0]
      actual.forEach((v,i)=>require(Math.abs(v-expected[i])<.001,'waveform '+curve+' '+i))
      let step=0;for(let i=1;i<data.length;i++)step=Math.max(step,Math.abs(data[i]-data[i-1]))
      require(step<.0001,'continuous waveform')
      samples.push({curve,actual,maxStep:step})
    }
    // Zero means no automatic fade; longer settings are clamped to the file.
    for(const [ms,expected] of [[0,1],[10000,.5]]) {
      const ctx=new OfflineAudioContext(1,48000*2,48000),source=ctx.createConstantSource(),gain=ctx.createGain()
      source.connect(gain).connect(ctx.destination);source.start()
      scheduleEndFade(gain.gain,0,0,2,{fade_out_ms:ms,fade_out_curve:'linear'})
      const data=(await ctx.startRendering()).getChannelData(0)
      require(Math.abs(data[48000]-expected)<.001,'zero/long fade '+ms)
    }
    const local=new Map(),[base,,effect]=makeDemo(local),m=new Mixer();await m.ctx.resume()
    const media={...base,loop_enabled:false,fade_in_ms:0,fade_out_ms:2000,fade_out_curve:'linear'}
    await m.play(media,async()=>local.get(base.storage_path))
    const track=m.bgm
    await m.play({...effect,loop_enabled:true},async()=>local.get(effect.storage_path))
    await delay(200);const duck=m.duck.gain.value
    m.seekBgm(5);await delay(120)
    require(track.endGain.gain.value>.25 && track.endGain.gain.value<.6,'BGM seek into tail')
    m.stopMedia(effect.id);await delay(80)
    require(Math.abs(m.duck.gain.value-duck)<.01,'automatic ending holds ducking release')
    m.toggleBgm();await delay(80);const held=track.endGain.gain.value;await delay(350)
    require(Math.abs(track.endGain.gain.value-held)<.015,'paused fade does not keep running')
    m.seekBgm(1);await delay(80)
    require(track.endGain.gain.value>.99,'seek backwards restores natural envelope')
    await m.toggleBgm();m.seekBgm(5);await delay(100)
    m.updateMediaSettings([{...media,fade_out_ms:4000}]);await delay(80)
    require(track.endGain.gain.value<.3,'editing active BGM updates natural fade')
    m.stop(0)
    await m.play({...media,loop_enabled:true},async()=>local.get(base.storage_path))
    m.seekBgm(5.6);await delay(200)
    require(m.bgm.endGain.gain.value>.99,'loop bypasses natural fade')
    m.stop(0)
    for(const kind of ['entrance','effect']) {
      const cue={...media,id:kind,media_type:kind,fade_out_ms:6000}
      await m.play(cue,async()=>local.get(base.storage_path))
      const voice=[...m.voices][0];await delay(300)
      require(voice.endGain.gain.value<.98 && voice.endGain.gain.value>.85,kind+' automatic tail envelope')
      m.updateMediaSettings([{...cue,fade_out_ms:0}]);await delay(40)
      require(voice.endGain.gain.value>.99,kind+' edit to zero cancels automatic fade')
      m.stop(0);await delay(40)
    }
    const host=document.createElement('div');document.body.append(host)
    const output=new Output(m,async()=>video,()=>undefined,()=>{});output.openInline(host)
    const movie={...media,id:'movie',media_type:'video',end_action:'hold',fade_out_ms:2000}
    await output.play(movie);const duration=output.video.duration
    output.seek(duration-1);await delay(100)
    require(m.videoEndGain.gain.value>.25 && m.videoEndGain.gain.value<.6,'video automatic audio fade')
    await output.transport('toggle');await delay(80);const videoHeld=m.videoEndGain.gain.value;await delay(200)
    require(Math.abs(m.videoEndGain.gain.value-videoHeld)<.015,'video pause holds envelope')
    output.seek(duration-.8);await output.transport('toggle')
    for(let i=0;i<40 && !output.video.ended;i++) await delay(50)
    require(output.video.ended && output.status==='再生終了','video hold end action preserved '+JSON.stringify({duration,position:output.video.currentTime,status:output.status,paused:output.video.paused,ended:output.video.ended}))
    output.close();host.remove();m.clearBuffers();await m.ctx.close()
    return {samples,transport:'PASS',editing:'PASS',loop:'PASS',shortAudio:'PASS',video:'PASS'}
  },'data:video/mp4;base64,'+(await readFile('node_modules/.qa/manual/sample.mp4')).toString('base64'))

  // Real UI registration and natural playback with no stop button pressed.
  const pcm=Buffer.alloc(44+48000*2*4)
  pcm.write('RIFF');pcm.writeUInt32LE(pcm.length-8,4);pcm.write('WAVEfmt ',8);pcm.writeUInt32LE(16,16)
  pcm.writeUInt16LE(1,20);pcm.writeUInt16LE(1,22);pcm.writeUInt32LE(48000,24);pcm.writeUInt32LE(96000,28)
  pcm.writeUInt16LE(2,32);pcm.writeUInt16LE(16,34);pcm.write('data',36);pcm.writeUInt32LE(pcm.length-44,40)
  for(let i=0;i<48000*4;i++)pcm.writeInt16LE(Math.round(2000*Math.sin(2*Math.PI*440*i/48000)),44+i*2)
  await page.getByRole('button',{name:'＋ 曲を登録',exact:true}).click()
  const dialog=page.locator('dialog')
  await dialog.locator('input[type=file]').setInputFiles({name:'automatic-fade.wav',mimeType:'audio/wav',buffer:pcm})
  await dialog.getByRole('textbox',{name:'表示名'}).fill('自動フェード確認')
  await dialog.getByRole('checkbox',{name:'ループ',exact:true}).uncheck()
  await dialog.getByRole('spinbutton',{name:'フェードイン（秒）',exact:true}).fill('0')
  await dialog.getByRole('spinbutton',{name:'フェードアウト（秒）',exact:true}).fill('2')
  await dialog.getByRole('combobox',{name:'フェードアウトの変化',exact:true}).selectOption('linear')
  await dialog.getByRole('button',{name:'保存',exact:true}).click();await dialog.waitFor({state:'hidden'})
  await page.getByRole('button',{name:'音声を有効化',exact:true}).click()
  await page.getByRole('button',{name:'自動フェード確認を本番出力',exact:true}).click()
  await page.waitForFunction(()=>document.querySelector('footer .now-playing strong')?.textContent==='自動フェード確認')
  const timeline=page.getByRole('slider',{name:'BGMの再生位置',exact:true})
  const samples=await page.evaluate(async()=>{
    const samples=[],start=performance.now()
    while(performance.now()-start<4700) {
      const timeline=document.querySelector('[aria-label="BGMの再生位置"]')
      samples.push({position:Number(timeline.value),values:window.qaGains.map(g=>g.gain.value)})
      await new Promise(r=>setTimeout(r,50))
    }
    return samples
  })
  // Find the envelope whose measured gain follows the expected time curve.
  const tail=samples.filter(s=>s.position>2.4 && s.position<3.6)
  assert.ok(tail.length>=6,'observed tail without pressing stop')
  const envelope=tail[0].values.findIndex((_,i)=>tail.every(s=>Math.abs(s.values[i]-(4-s.position)/2)<.18))
  assert.ok(envelope>=0,'actual GainNode automatically decreases in the last two seconds')
  await page.getByText('BGM 停止中',{exact:true}).waitFor()
  assert.equal(await timeline.isDisabled(),true)
  assert.deepEqual(errors,[])
  result.ui='PASS';result.automaticGain=tail.map(s=>({position:s.position,gain:s.values[envelope]}));result.consoleErrors=errors
  await mkdir('docs/auto-fade-check-20261212',{recursive:true})
  await writeFile(`docs/auto-fade-check-20261212/${remote?'production':'local'}-results.json`,JSON.stringify(result,null,2))
  console.log(JSON.stringify(result))
} finally {await browser.close();await vite?.close()}
