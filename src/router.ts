import { WebTransportConnection } from '@xconnio/xconn'

const ROUTER = import.meta.env.DEV ? 'https://127.0.0.1:8443/xconn' : 'https://router.demo.xconn.io:8443/xconn'
const DEV_CERT_HASH = 'http://127.0.0.1:8444/wt-cert-hash'

export const REALM = 'demo'
export const UNSUPPORTED = 'This browser is missing features the demo needs. Update it, or try Chrome or Edge on a computer.'

export async function connect(signal?: AbortSignal): Promise<WebTransportConnection> {
  return WebTransportConnection.connect(ROUTER, {
    serverCertificateHashes: import.meta.env.DEV ? await devCertificate() : undefined,
    signal,
  })
}

/** The local router generates its own certificate, which the browser only accepts by its hash. */
async function devCertificate(): Promise<WebTransportHash[]> {
  const { hash } = (await (await fetch(DEV_CERT_HASH)).json()) as { hash: string }
  return [{ algorithm: 'sha-256', value: Uint8Array.from(atob(hash), (character) => character.charCodeAt(0)) }]
}
