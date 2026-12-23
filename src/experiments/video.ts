import { WebTransportConnection } from '@xconnio/xconn'

import { frameParser, packFrame, shouldSkip } from './frames'

const ROUTER = import.meta.env.DEV ? 'https://127.0.0.1:8443/xconn' : 'https://router.demo.xconn.io:8443/xconn'
const DEV_CERT_HASH = 'http://127.0.0.1:8444/wt-cert-hash'
const REALM = 'demo'
const BITRATE = 1_000_000
const MAX_DURATION = 5 * 60_000

const HTML = `
  <h1>Video streaming</h1>
  <p>Your camera's video goes through our XConn router and back, over two separate connections. It isn't recorded.</p>
  <div class="controls">
    <button type="button">Start</button>
    <p class="status" role="status"></p>
  </div>
  <div class="panels">
    <section>
      <h2>Sender</h2>
      <video muted playsinline aria-label="Your camera"></video>
      <p data-sender>Not connected</p>
    </section>
    <section>
      <h2>Receiver</h2>
      <canvas width="640" height="360" role="img" aria-label="Video received from the router"></canvas>
      <p data-receiver>Not connected</p>
    </section>
  </div>
  <dl>
    <div><dt>Delay</dt><dd data-delay>–</dd></div>
    <div><dt>Data rate</dt><dd data-rate>–</dd></div>
    <div><dt>Procedure</dt><dd data-procedure>–</dd></div>
  </dl>`

export function mount(root: HTMLElement): void {
  root.innerHTML = HTML
  const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const button = find<HTMLButtonElement>('button')
  const status = find('.status')
  const video = find<HTMLVideoElement>('video')
  const canvas = find<HTMLCanvasElement>('canvas')
  const labels = { sender: find('[data-sender]'), receiver: find('[data-receiver]') }

  if (!('WebTransport' in window && 'VideoEncoder' in window && 'requestVideoFrameCallback' in video)) {
    button.disabled = true
    status.textContent = 'This browser is missing features the demo needs. Update it, or try Chrome or Edge on a computer.'
    return
  }

  let stop: ((message?: string) => void) | undefined
  button.onclick = () => (stop ? stop() : void start())
  addEventListener('pagehide', () => stop?.())

  async function start(): Promise<void> {
    const cleanups: (() => void)[] = []
    let stopped = false
    const finish = (message = 'Stopped') => {
      if (stopped) return
      stopped = true
      stop = undefined
      cleanups.forEach((cleanup) => cleanup())
      canvas.width = 640 // Setting the size also clears the last picture.
      canvas.height = 360
      labels.sender.textContent = labels.receiver.textContent = 'Not connected'
      for (const name of ['delay', 'rate', 'procedure']) find(`[data-${name}]`).textContent = '–'
      button.textContent = 'Start'
      status.textContent = message
    }
    const fail = (error: unknown) => finish(describe(error))
    // Stop can be pressed while something is still opening, so close late arrivals immediately.
    const own = (cleanup: () => void) => void (stopped ? cleanup() : cleanups.push(cleanup))

    stop = finish
    button.textContent = 'Stop'
    status.textContent = 'Waiting for the camera…'

    async function connect(label: HTMLElement) {
      label.textContent = 'Connecting…'
      const connection = await WebTransportConnection.connect(ROUTER, {
        serverCertificateHashes: import.meta.env.DEV ? await devCertificate() : undefined,
      })
      own(() => void connection.close())
      const session = await connection.openSession(REALM)
      session.onDisconnect(() => finish('Connection lost, start again.'))
      if (!stopped) label.textContent = 'Connected over WebTransport'
      return session
    }

    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 360, frameRate: 30 },
      })
      own(() => {
        camera.getTracks().forEach((track) => track.stop())
        video.srcObject = null
      })
      if (stopped) return
      camera.getVideoTracks()[0].onended = () => finish('The camera was disconnected.')
      video.srcObject = camera
      await video.play()
      if (stopped) return

      status.textContent = 'Connecting…'
      const [sender, receiver] = await Promise.all([connect(labels.sender), connect(labels.receiver)])
      if (stopped) return

      const inFlight: number[] = [] // Capture times of frames sent but not yet received.
      let lowestDelay: number | undefined
      let received = 0
      let delay = 0

      const context = canvas.getContext('2d')!
      const decoder = new VideoDecoder({
        output(frame) {
          if (canvas.width !== frame.displayWidth) canvas.width = frame.displayWidth
          if (canvas.height !== frame.displayHeight) canvas.height = frame.displayHeight
          context.drawImage(frame, 0, 0)
          delay = performance.now() - frame.timestamp / 1000
          frame.close()
        },
        error: fail,
      })
      own(() => decoder.state !== 'closed' && decoder.close())

      const procedure = `io.xconn.demo.video.${crypto.randomUUID()}`
      await receiver
        .register(procedure, async (invocation) => {
          const stream = await invocation.argStream(0)
          const parse = frameParser()
          for (let chunk; (chunk = await stream.read()) && !stopped; ) {
            received += chunk.length
            for (const { key, time, data } of parse(chunk)) {
              inFlight.shift()
              lowestDelay = Math.min(lowestDelay ?? Infinity, performance.now() - time)
              decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: time * 1000, data }))
            }
          }
        })
        .send()

      const { reference, stream } = await sender.offerStream()
      sender.call(procedure).arg(reference).send().then(() => finish(), fail)

      const encoder = new VideoEncoder({
        output(chunk, metadata) {
          // The encoder's own description keeps the colours right. It arrives with the first frame.
          if (decoder.state === 'unconfigured' && metadata?.decoderConfig) {
            decoder.configure({ ...metadata.decoderConfig, optimizeForLatency: true })
          }
          const data = new Uint8Array(chunk.byteLength)
          chunk.copyTo(data)
          const time = chunk.timestamp / 1000
          inFlight.push(time)
          stream.write(packFrame({ key: chunk.type === 'key', time, data })).catch(fail)
        },
        error: fail,
      })
      own(() => encoder.state !== 'closed' && encoder.close())
      if (stopped) return
      let width = 0
      let height = 0

      const capture = () => {
        if (stopped) return
        video.requestVideoFrameCallback(capture)
        const now = performance.now()
        // Skipping before encoding means the next frame still follows from the last one sent.
        if (encoder.encodeQueueSize > 1 || shouldSkip(now - (inFlight[0] ?? now), lowestDelay)) return
        // Rotating a phone changes the camera's size.
        if (width !== video.videoWidth || height !== video.videoHeight) {
          width = video.videoWidth
          height = video.videoHeight
          encoder.configure({ codec: 'vp8', width, height, bitrate: BITRATE, framerate: 30, latencyMode: 'realtime' })
        }
        const frame = new VideoFrame(video, { timestamp: now * 1000 })
        encoder.encode(frame)
        frame.close()
      }
      video.requestVideoFrameCallback(capture)

      // Browsers pause frame callbacks and drop the wake lock in hidden tabs.
      const showState = () => {
        status.textContent = document.hidden ? 'Paused' : 'Streaming'
        if (!document.hidden) {
          navigator.wakeLock?.request('screen').then(
            (lock) => own(() => void lock.release()),
            () => {}, // Refused, for example on low battery. The demo still works.
          )
        }
      }
      showState()
      find('.panels').scrollIntoView({ block: 'nearest' })
      document.addEventListener('visibilitychange', showState)
      own(() => document.removeEventListener('visibilitychange', showState))

      find('[data-procedure]').textContent = procedure
      const stats = setInterval(() => {
        find('[data-delay]').textContent = `${Math.round(delay)} ms`
        find('[data-rate]').textContent = `${((received * 8) / 1e6).toFixed(2)} Mbps`
        received = 0
      }, 1000)
      own(() => clearInterval(stats))

      const limit = setTimeout(() => finish('Stopped after 5 minutes. Start again to continue.'), MAX_DURATION)
      own(() => clearTimeout(limit))
    } catch (error) {
      fail(error)
    }
  }
}

/** The local router generates its own certificate, which the browser only accepts by its hash. */
async function devCertificate(): Promise<WebTransportHash[]> {
  const { hash } = (await (await fetch(DEV_CERT_HASH)).json()) as { hash: string }
  return [{ algorithm: 'sha-256', value: Uint8Array.from(atob(hash), (character) => character.charCodeAt(0)) }]
}

function describe(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'Camera access was blocked. Allow it in your browser, then start again.'
    if (error.name === 'NotFoundError') return 'No camera was found.'
  }
  return `Something went wrong: ${error instanceof Error ? error.message : String(error)}`
}
