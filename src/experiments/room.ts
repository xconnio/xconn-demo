export const MAX_NAME = 30
export const MAX_TEXT = 500
/** Characters in a photo's data URL, so also its size in bytes when sent. */
export const MAX_PHOTO = 200_000

const LINK = /^#([\w-]{36})\.([\w-]{43})$/
const PHOTO = /^data:image\/jpeg;base64,[\w+/]+=*$/
const IV = 12
const AES = { name: 'AES-GCM', length: 256 }

export type Content = { text: string } | { photo: string }

export interface Message {
  id: string
  time: number
  name: string
  text?: string
  photo?: string
}

/** Returns the `#` part of a new room's link, which holds the room's ID and its encryption key. */
export async function createRoom(): Promise<string> {
  const key = await crypto.subtle.generateKey(AES, true, ['encrypt', 'decrypt'])
  return `#${crypto.randomUUID()}.${(await crypto.subtle.exportKey('jwk', key)).k}`
}

/** One participant's view of a room. Rejects if the link is damaged. */
export async function joinRoom(link: string) {
  const [, id, k] = LINK.exec(link) ?? []
  const key = await crypto.subtle.importKey('jwk', { kty: 'oct', k }, AES, false, ['encrypt', 'decrypt'])
  // Outsiders can't read messages, but they can capture them and send them again.
  const seen = new Set<string>()

  return {
    topic: `io.xconn.demo.chat.${id}`,

    async seal(message: Message): Promise<Uint8Array> {
      seen.add(message.id)
      const iv = crypto.getRandomValues(new Uint8Array(IV))
      const data = new TextEncoder().encode(JSON.stringify(message))
      const sealed = await crypto.subtle.encrypt({ name: AES.name, iv }, key, data)
      return new Uint8Array(await new Blob([iv, sealed]).arrayBuffer())
    },

    /** Returns nothing for data that isn't a valid new message, because anyone can publish to the topic. */
    async open(sealed: unknown): Promise<Message | undefined> {
      if (!(sealed instanceof Uint8Array) || sealed.length > MAX_PHOTO + 5000) return
      try {
        const bytes = new Uint8Array(sealed)
        const iv = bytes.subarray(0, IV)
        const data = await crypto.subtle.decrypt({ name: AES.name, iv }, key, bytes.subarray(IV))
        const message: unknown = JSON.parse(new TextDecoder().decode(data))
        if (!isMessage(message) || seen.has(message.id)) return
        seen.add(message.id)
        return message
      } catch {
        return
      }
    },
  }
}

function isMessage(value: any): value is Message {
  const isText = (text: unknown, limit: number) => typeof text === 'string' && text.trim() !== '' && text.length <= limit
  return (
    isText(value?.id, 36) &&
    Number.isFinite(value.time) &&
    isText(value.name, MAX_NAME) &&
    (value.photo === undefined ? isText(value.text, MAX_TEXT) : isText(value.photo, MAX_PHOTO) && PHOTO.test(value.photo))
  )
}
