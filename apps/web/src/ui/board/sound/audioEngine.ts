/**
 * Shared Web Audio graph for board SFX.
 *
 * HTMLAudioElement clips open and close the output device around each play.
 * Bluetooth headsets often recycle that path, then mute the next ~200ms while
 * the link comes back — long enough to swallow the piece-connect click.
 * A running context plus an inaudible keep-alive holds the path open.
 */

const KEEPALIVE_HZ = 30
/** Far below hearing; non-zero so some Bluetooth stacks do not treat it as idle. */
const KEEPALIVE_GAIN = 0.00015

let ctx: AudioContext | null = null
const buffers = new Map<string, Promise<AudioBuffer | null>>()
let keepAlive: { osc: OscillatorNode; gain: GainNode } | null = null
let keepAliveWanted = false

function audioContext(): AudioContext | null {
  if (ctx) return ctx
  const Ctor =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext
  if (!Ctor) return null
  ctx = new Ctor()
  return ctx
}

async function resumeContext(): Promise<AudioContext | null> {
  const audio = audioContext()
  if (!audio) return null
  if (audio.state === 'suspended') {
    try {
      await audio.resume()
    } catch {
      return audio
    }
  }
  return audio
}

function loadBuffer(src: string): Promise<AudioBuffer | null> {
  const cached = buffers.get(src)
  if (cached) return cached
  const pending = (async () => {
    const audio = audioContext()
    if (!audio) return null
    try {
      const response = await fetch(src)
      if (!response.ok) return null
      const bytes = await response.arrayBuffer()
      return await audio.decodeAudioData(bytes.slice(0))
    } catch {
      return null
    }
  })()
  buffers.set(src, pending)
  return pending
}

function startKeepAliveNodes(audio: AudioContext): void {
  if (keepAlive) return
  const osc = audio.createOscillator()
  const gain = audio.createGain()
  osc.frequency.value = KEEPALIVE_HZ
  gain.gain.value = KEEPALIVE_GAIN
  osc.connect(gain)
  gain.connect(audio.destination)
  osc.start()
  keepAlive = { osc, gain }
}

function stopKeepAliveNodes(): void {
  if (!keepAlive) return
  try {
    keepAlive.osc.stop()
  } catch {
    // Already stopped.
  }
  keepAlive.osc.disconnect()
  keepAlive.gain.disconnect()
  keepAlive = null
}

/** Decode a clip ahead of the first play. */
export function preloadAudioSrc(src: string): void {
  void loadBuffer(src)
}

/** Resume the output path after a user gesture so later remote events can play. */
export function unlockAudioEngine(src: string): void {
  preloadAudioSrc(src)
  void resumeContext().then((audio) => {
    if (audio && keepAliveWanted) startKeepAliveNodes(audio)
  })
}

export function playAudioSrc(src: string): void {
  void (async () => {
    const audio = await resumeContext()
    if (!audio || audio.state !== 'running') return
    if (keepAliveWanted) startKeepAliveNodes(audio)
    const buffer = await loadBuffer(src)
    if (!buffer) return
    const node = audio.createBufferSource()
    node.buffer = buffer
    node.connect(audio.destination)
    node.start()
  })()
}

/** Hold the Bluetooth / output path open while play sound is enabled. */
export function setAudioKeepAlive(enabled: boolean): void {
  keepAliveWanted = enabled
  if (!enabled) {
    stopKeepAliveNodes()
    return
  }
  void resumeContext().then((audio) => {
    if (audio && keepAliveWanted && audio.state === 'running') {
      startKeepAliveNodes(audio)
    }
  })
}
