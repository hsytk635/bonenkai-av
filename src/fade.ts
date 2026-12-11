export type FadeCurve = 'smooth' | 'linear'

export function fadeMilliseconds(seconds:string):number | undefined {
  if (!seconds.trim()) return
  const value = Number(seconds)
  if (!Number.isFinite(value) || value < .1 || value > 30 || Math.abs(value*10-Math.round(value*10)) > 1e-8) return
  return Math.round(value*1000)
}

// Keep the instantaneous level when interrupting an existing fade/attack.
export function holdGain(param:AudioParam, now:number) {
  const current = param.value
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now)
  else { param.cancelScheduledValues(now); param.setValueAtTime(current,now) }
  return current
}

export function rampGain(param:AudioParam, now:number, target:number, ms:number, curve:FadeCurve, from?:number) {
  const current = from ?? holdGain(param,now)
  if(from!==undefined) param.cancelScheduledValues(now)
  param.setValueAtTime(current,now)
  const seconds = Math.max(5,Number.isFinite(ms) ? ms : 5)/1000
  // Audio-clock automation, rather than JS volume steps. Cosine has a gentle
  // start and a zero slope at silence; small linear segments remain interruptible.
  const steps = curve === 'smooth' ? 256 : 1
  for (let i=1;i<=steps;i++) {
    const progress = i/steps
    const level = curve === 'smooth' ? (1+Math.cos(Math.PI*progress))/2 : 1-progress
    param.linearRampToValueAtTime(target+(current-target)*level,now+seconds*progress)
  }
  return now+seconds
}

export const fadeGain = (param:AudioParam, now:number, ms:number, curve:FadeCurve) => rampGain(param,now,0,ms,curve)

export function mediaFadeMilliseconds(seconds:FormDataEntryValue | null):number {
  const text=String(seconds ?? '').trim(), value=Number(text)
  if (!text || !Number.isFinite(value) || value<0 || value>30 || Math.abs(value*1000-Math.round(value*1000))>1e-7) throw new Error('フェード時間は0〜30秒、小数第3位までで入力してください')
  return Math.round(value*1000)
}

export function mediaFadeCurve(value:FormDataEntryValue | null):FadeCurve {
  if(value!=='smooth' && value!=='linear') throw new Error('フェードの変化を選択してください')
  return value
}
