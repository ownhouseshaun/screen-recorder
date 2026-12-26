import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ShareError, type Fetch, type Registration, type Service } from './services.ts'

export interface Tokens {
  access: string
  /** When the access ends (milliseconds). */
  until: number
  /** The key to renew it with: the only thing that is kept. */
  refresh: string | null
}

const word = (): string => randomBytes(32).toString('base64url')
const PAGE = (title: string, text: string): string =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>Screen Snap</title><body style="font:17px/1.5 'Segoe UI',system-ui,sans-serif;background:#101216;color:#e8eaee;display:grid;place-items:center;height:100vh;margin:0"><main style="text-align:center"><h1 style="font-size:24px">${title}</h1><p style="color:#8b93a1">${text}</p></main></body></html>`

async function tokensFrom(res: Response, name: string, before: string | null): Promise<Tokens> {
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || typeof j.access_token !== 'string') {
    if (j.error === 'invalid_grant') throw new ShareError(`Your sign-in to ${name} is no longer valid. Connect it again.`, true)
    throw new ShareError(`Signing in to ${name} didn’t work (${typeof j.error === 'string' ? j.error.slice(0, 60) : res.status}).`)
  }
  return { access: j.access_token, until: Date.now() + (Number(j.expires_in) || 3000) * 1000 - 60_000, refresh: typeof j.refresh_token === 'string' ? j.refresh_token : before }
}

/**
 * Signs in, in the person's own browser. The answer comes back to an address on this computer that is there for this moment only; what it brings is
 * of no use to anyone who doesn't have the word this program made up (PKCE), and an answer to a question it didn't ask is refused (state).
 */
export async function signIn(o: { service: Service; app: Registration; name: string; call: Fetch; open: (url: string) => void; signal: AbortSignal; minutes?: number }): Promise<Tokens> {
  const [secret, state] = [word(), word()]
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject))
  const back = `http://${o.service.host}:${(server.address() as AddressInfo).port}`
  let timer: NodeJS.Timeout | undefined
  try {
    const code = await new Promise<string>((resolve, reject) => {
      const stop = (): void => reject(new ShareError('Stopped.'))
      if (o.signal.aborted) return stop()
      o.signal.addEventListener('abort', stop, { once: true })
      timer = setTimeout(() => reject(new ShareError(`Nobody signed in to ${o.name}, so the app stopped waiting. Try again.`)), (o.minutes ?? 5) * 60_000)
      server.on('request', (req, res) => {
        const url = new URL(req.url ?? '/', back)
        const say = (status: number, title: string, text: string): void => {
          res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", connection: 'close' })
          res.end(PAGE(title, text))
        }
        const given = Buffer.from(url.searchParams.get('state') ?? '')
        // (a browser also asks for an icon; and any other program may knock here)
        if (req.method !== 'GET' || url.pathname !== '/' || given.length !== state.length || !timingSafeEqual(given, Buffer.from(state))) return say(404, 'Nothing here', 'Go back to Screen Snap.')
        const got = url.searchParams.get('code')
        if (got) {
          say(200, 'You are signed in', 'You can close this page and go back to Screen Snap.')
          return resolve(got)
        }
        say(200, 'Not signed in', 'You can close this page and go back to Screen Snap.')
        reject(new ShareError(url.searchParams.get('error') === 'access_denied' ? 'You didn’t allow it, so nothing was connected.' : `Signing in to ${o.name} didn’t work.`))
      })
      o.open(`${o.service.signIn}?${new URLSearchParams({
        client_id: o.app.id, redirect_uri: back, response_type: 'code', scope: o.service.scope, state, code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(secret).digest('base64url'), ...o.service.ask
      })}`)
    })
    return await tokensFrom(await o.call(o.service.token, form(o, { grant_type: 'authorization_code', code, code_verifier: secret, redirect_uri: back }, o.signal)), o.name, null)
  } finally {
    clearTimeout(timer)
    server.close()
    setTimeout(() => server.closeAllConnections(), 500).unref()
  }
}

const form = (o: { service: Service; app: Registration }, fields: Record<string, string>, signal?: AbortSignal): Parameters<Fetch>[1] => ({
  method: 'POST', signal, headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: o.app.id, ...(o.app.secret ? { client_secret: o.app.secret } : {}), ...fields }).toString()
})

/** A new access with the key that was kept. */
export async function renew(o: { service: Service; app: Registration; name: string; call: Fetch }, refresh: string): Promise<Tokens> {
  return tokensFrom(await o.call(o.service.token, form(o, { grant_type: 'refresh_token', refresh_token: refresh, scope: o.service.scope })), o.name, refresh)
}
