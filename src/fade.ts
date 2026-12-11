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

export function fadeGain(param:AudioParam, now:number, ms:number, curve:FadeCurve) {
  const current = holdGain(param,now)
  param.setValueAtTime(current,now)
  const seconds = Math.max(5,Number.isFinite(ms) ? ms : 5)/1000
  // Audio-clock automation, rather than JS volume steps. Cosine has a gentle
  // start and a zero slope at silence; small linear segments remain interruptible.
  const steps = curve === 'smooth' ? 256 : 1
  for (let i=1;i<=steps;i++) {
    const progress = i/steps
    const level = curve === 'smooth' ? (1+Math.cos(Math.PI*progress))/2 : 1-progress
    param.linearRampToValueAtTime(current*level,now+seconds*progress)
  }
  return now+seconds
}
