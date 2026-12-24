import type { Session, WebTransportConnection } from '@xconnio/xconn'

import { connect, REALM, UNSUPPORTED } from '../router'
import { type Content, createRoom, joinRoom, MAX_NAME, MAX_PHOTO, MAX_TEXT, type Message } from './room'

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_MESSAGES = 100
const PING_INTERVAL = 5000
const REPLY_TIMEOUT = 20_000 // Long enough for a photo on a slow connection.
const RETURN_TIMEOUT = 3000
const MIN_RETRY = 1000
const MAX_RETRY = 30_000
const DAMAGED = "This invite link doesn't work. Ask for it again, or start a new room."

type Room = Awaited<ReturnType<typeof joinRoom>>

const START = `
  <h1>Chat</h1>
  <p>Start a room and share its link, or join one with a link you were sent.</p>
  <form class="controls">
    <input placeholder="Paste an invite link" aria-label="Invite link" autocomplete="off" required />
    <button class="quiet">Join room</button>
    <button type="button">New room</button>
  </form>
  <p class="status" role="status"></p>`

const ROOM = `
  <h1>Chat</h1>
  <p>Anyone with this room's link can join. Messages are encrypted in your browser and aren't stored.</p>
  <div class="controls">
    <button type="button">Copy invite link</button>
    <a class="button" href="/chat">Leave room</a>
    <p class="status" role="status"></p>
  </div>
  <small data-topic></small>`

const PANEL = `
  <header>
    <p role="status"></p>
    <button type="button" class="quiet" data-toggle>Disconnect</button>
  </header>
  <small>Round trip to the router: <span data-trip>–</span></small>
  <label>Name <input data-name maxlength="${MAX_NAME}" autocomplete="off" /></label>
  <div class="messages" role="log" tabindex="0" aria-label="Messages">
    <ol></ol>
    <p>No messages yet. To try it on your own, open the invite link on your phone or in another tab.</p>
  </div>
  <p data-notice role="alert"></p>
  <form>
    <input type="file" accept="${PHOTO_TYPES}" hidden />
    <input data-text maxlength="${MAX_TEXT}" placeholder="Message" aria-label="Message" autocomplete="off" enterkeyhint="send" />
    <button type="button" data-photo aria-label="Attach a photo" title="Attach a photo">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="m21 11-9 9a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.9-2.9l8.3-8.2" />
      </svg>
    </button>
    <button>Send</button>
  </form>`

export async function mount(root: HTMLElement): Promise<void> {
  // Entering a room only changes the part after #, which doesn't load the page again.
  addEventListener('hashchange', () => location.reload())
  const room = await joinRoom(location.hash).catch(() => undefined)
  if (room && 'WebTransport' in window) showRoom(root, room)
  else showStart(root)
}

function showStart(root: HTMLElement): void {
  root.innerHTML = START
  const status = root.querySelector('.status')!
  const link = root.querySelector('input')!
  if (!('WebTransport' in window)) {
    for (const control of root.querySelectorAll<HTMLInputElement>('button, input')) control.disabled = true
    status.textContent = UNSUPPORTED
    return
  }
  if (location.hash) status.textContent = DAMAGED

  root.querySelector<HTMLElement>('[type=button]')!.onclick = async () => (location.hash = await createRoom())
  root.querySelector('form')!.onsubmit = async (event) => {
    event.preventDefault()
    const hash = `#${link.value.trim().split('#').pop()}`
    try {
      await joinRoom(hash)
      location.hash = hash
    } catch {
      status.textContent = DAMAGED
    }
  }
}

function showRoom(root: HTMLElement, room: Room): void {
  root.innerHTML = ROOM
  const status = root.querySelector('.status')!
  const topic = root.querySelector('[data-topic]')!
  let clear = 0
  root.querySelector('button')!.onclick = async () => {
    clearTimeout(clear)
    try {
      await navigator.clipboard.writeText(location.href)
      status.textContent = 'Link copied'
      clear = window.setTimeout(() => (status.textContent = ''), 3000)
    } catch {
      status.textContent = "Couldn't copy. Copy this page's address instead."
    }
  }

  // On-screen keyboards cover the page without resizing it.
  const visibleHeight = () => visualViewport!.height * visualViewport!.scale
  let height = visibleHeight()
  visualViewport!.addEventListener('resize', () => {
    const lost = height - visibleHeight()
    height -= lost
    document.documentElement.style.setProperty('--visible-height', `${height}px`)
    // Address bars also resize the view, but only a keyboard takes this much.
    if (lost > 150) document.activeElement?.scrollIntoView({ block: 'nearest' })
  })

  topic.textContent = `Topic: ${room.topic}`
  topic.before(createPanel(room))
}

function createPanel(room: Room): HTMLElement {
  const panel = document.createElement('section')
  panel.className = 'chat'
  panel.innerHTML = PANEL
  const find = <T extends HTMLElement>(selector: string) => panel.querySelector<T>(selector)!
  const status = find('[role=status]')
  const trip = find('[data-trip]')
  const toggle = find<HTMLButtonElement>('[data-toggle]')
  const name = find<HTMLInputElement>('[data-name]')
  const text = find<HTMLInputElement>('[data-text]')
  const file = find<HTMLInputElement>('[type=file]')
  const notice = find('[data-notice]')
  const list = find('ol')
  const guest = `Guest ${1000 + Math.floor(Math.random() * 9000)}`
  name.value = guest

  const show = keepAtEnd(find('.messages'), list)
  let session: Session | undefined
  let stop: AbortController | undefined
  let received = Promise.resolve()

  toggle.onclick = () => {
    if (stop) {
      stop.abort()
      stop = session = undefined
      status.textContent = 'Disconnected'
      trip.textContent = '–'
      toggle.textContent = 'Connect'
    } else {
      stop = new AbortController()
      toggle.textContent = 'Disconnect'
      void stayConnected(stop.signal)
    }
  }
  toggle.click()

  async function stayConnected(signal: AbortSignal): Promise<void> {
    status.textContent = 'Connecting…'
    for (let delay = MIN_RETRY; !signal.aborted; delay = Math.min(delay * 2, MAX_RETRY)) {
      let connection: WebTransportConnection | undefined
      try {
        connection = await connect(signal)
        signal.addEventListener('abort', connection.close.bind(connection))
        const opened = await connection.openSession(REALM, { signal })
        await opened.subscribe(room.topic, ({ args }) => receive(args[0])).send()
        signal.throwIfAborted()
        session = opened
        status.textContent = 'Connected'
        delay = MIN_RETRY
        await pingUntilLost(opened)
      } catch (error) {
        if (!signal.aborted) console.warn('Chat connection failed', error)
      }
      void connection?.close()
      if (signal.aborted) return
      session = undefined
      status.textContent = 'Reconnecting…'
      trip.textContent = '–'
      await pause(delay, signal)
    }
  }

  /** Measures the round trip, and notices connections that died without closing. Nobody subscribes to the pings. */
  async function pingUntilLost(opened: Session): Promise<void> {
    const lost = new AbortController()
    opened.onDisconnect(() => lost.abort())
    for (let limit = REPLY_TIMEOUT; !lost.signal.aborted; ) {
      if (!document.hidden) {
        const started = performance.now()
        await within(limit, opened.publish(`${room.topic}.ping`).acknowledge().send())
        trip.textContent = `${Math.max(1, Math.round(performance.now() - started))} ms`
      }
      limit = (await pause(PING_INTERVAL, lost.signal)) ? RETURN_TIMEOUT : REPLY_TIMEOUT
    }
  }

  /** Opens messages one at a time, so a short one can't overtake a photo. */
  function receive(sealed: unknown): void {
    received = received.then(async () => {
      const message = await room.open(sealed)
      if (message) show(render(message, message.name))
    })
  }

  async function send(content: Content): Promise<void> {
    const message = { id: crypto.randomUUID(), time: Date.now(), name: name.value.trim() || guest, ...content }
    const item = render(message, 'You')
    item.className = 'mine' // Anyone can call themselves "You".
    const state = document.createElement('small')
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.className = 'quiet'
    retry.textContent = 'Retry'
    item.append(state, retry)
    show(item, true)

    const sealed = room.seal(message)
    // Retrying sends the same message, so anyone who already has it ignores the repeat.
    retry.onclick = async () => {
      retry.hidden = true
      state.textContent = 'Sending…'
      try {
        if (!session) throw new Error('Not connected')
        await within(REPLY_TIMEOUT, session.publish(room.topic).arg(await sealed).acknowledge().send())
        state.textContent = 'Sent'
      } catch {
        state.textContent = 'Not sent'
        retry.hidden = false
      }
    }
    retry.click()
  }

  async function sendPhoto(photo: File | undefined): Promise<void> {
    if (!photo) return
    notice.textContent = ''
    try {
      if (!PHOTO_TYPES.includes(photo.type)) throw new Error('Unsupported type')
      await send({ photo: await shrink(photo) })
    } catch {
      notice.textContent = "That file can't be sent. Choose a JPEG, PNG or WebP photo."
    }
  }

  find('form').onsubmit = (event) => {
    event.preventDefault()
    text.focus() // Keeps a phone's keyboard open.
    if (!text.value.trim()) return
    void send({ text: text.value.trim() })
    text.value = ''
  }
  find('[data-photo]').onclick = () => file.click()
  file.onchange = () => {
    void sendPhoto(file.files?.[0])
    file.value = '' // Lets the same photo be chosen again.
  }
  text.onpaste = (event) => {
    const [photo] = event.clipboardData?.files ?? []
    if (!photo || event.clipboardData?.types.includes('text/plain')) return
    event.preventDefault()
    void sendPhoto(photo)
  }
  return panel
}

function render({ time, text, photo }: Message, author: string): HTMLLIElement {
  const item = document.createElement('li')
  const about = document.createElement('small')
  const date = new Date(time).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
  about.textContent = `${author} · ${date}`
  if (photo) {
    const image = document.createElement('img')
    image.src = photo
    image.alt = `Photo from ${author}`
    item.append(about, image)
  } else {
    const body = document.createElement('p')
    body.textContent = text!
    item.append(about, body)
  }
  return item
}

/** Returns a function that adds items to the list, scrolling to them unless the reader has scrolled up. */
function keepAtEnd(view: HTMLElement, list: HTMLElement): (item: HTMLElement, jump?: boolean) => void {
  let following = true
  let pinned = 0
  const end = () => view.scrollHeight - view.clientHeight
  const follow = () => {
    if (following) view.scrollTop = pinned = end()
  }
  // If the end has moved since the last pin, the content or window changed, not the reader's position.
  const track = () => {
    following = end() - view.scrollTop < 40 || (following && end() !== pinned)
  }
  view.onscroll = track
  // Covers photos loading, phones rotating and keyboards opening.
  const observer = new ResizeObserver(follow)
  observer.observe(view)
  observer.observe(list)
  return (item, jump) => {
    track() // The reader may have scrolled since the last scroll event.
    following ||= jump === true
    list.append(item)
    if (list.children.length > MAX_MESSAGES) list.firstElementChild!.remove()
    follow()
  }
}

/** Redraws a photo as a JPEG small enough to send, which also removes its location data. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')!
  for (let side = 1600; ; side *= 0.8) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, bitmap.width * scale)
    canvas.height = Math.max(1, bitmap.height * scale)
    context.fillStyle = '#fff' // JPEG has no transparency.
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const photo = canvas.toDataURL('image/jpeg', 0.75)
    if (photo.length > MAX_PHOTO) continue
    bitmap.close() // Frees tens of megabytes at once.
    return photo
  }
}

/** Rejects if the reply takes longer than the limit. */
function within(limit: number, reply: Promise<unknown>): Promise<unknown> {
  return Promise.race([reply, new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out')), limit))])
}

/**
 * Waits, and returns whether something ended the wait early. Returning to the page does, because phones drop
 * connections in the background.
 */
function pause(delay: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (event?: Event) => {
      clearTimeout(timer)
      removeEventListener('online', done)
      document.removeEventListener('visibilitychange', done)
      signal.removeEventListener('abort', done)
      resolve(event !== undefined)
    }
    const timer = setTimeout(() => done(), delay)
    addEventListener('online', done)
    document.addEventListener('visibilitychange', done)
    signal.addEventListener('abort', done)
  })
}
