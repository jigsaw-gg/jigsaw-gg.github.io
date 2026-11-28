/**
 * Side-by-side relay: an unfocused visible window is heavily timer/IPC-throttled
 * (~1–4s). A silent audio graph is a common mitigation so wire frames still run.
 * Stops on cleanup; gain is zero (inaudible).
 */

let audioStop: (() => void) | null = null

export function startPlayUnfocusedKeepalive(): () => void {
  if (audioStop) return audioStop
  let wakeLock: WakeLockSentinel | null = null
  let ctx: AudioContext | undefined
  let osc: OscillatorNode | undefined
  void navigator.wakeLock
    ?.request('screen')
    .then((s) => {
      wakeLock = s
    })
    .catch(() => {})
  try {
    ctx = new AudioContext()
    osc = ctx.createOscillator()
    const gain = ctx.createGain()
    gain.gain.value = 0
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    void ctx.resume()
  } catch {
    return () => {}
  }
  const stop = () => {
    if (audioStop !== stop) return
    audioStop = null
    try {
      osc?.stop()
    } catch {
      /* already stopped */
    }
    void ctx?.close()
    void wakeLock?.release()
    wakeLock = null
  }
  audioStop = stop
  return stop
}

export function stopPlayUnfocusedKeepalive(): void {
  audioStop?.()
}
