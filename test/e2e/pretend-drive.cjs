'use strict'
// Google Drive and OneDrive, pretended on this computer: signing in, sending in pieces, folders, links. It keeps what it gets, notes every request, and
// refuses what the real ones refuse. `trouble` makes things go wrong.
const http = require('node:http')
const crypto = require('node:crypto')

async function pretendDrive() {
  const seen = []
  const files = new Map()
  const uploads = new Map()
  const codes = new Map()
  const trouble = { drop: 0, busy: 0, full: false, expired: false, companyOnly: false, deny: false, revoked: false, stuck: false }
  let n = 0
  const good = new Set()
  const base = () => `http://127.0.0.1:${server.address().port}`
  const server = http.createServer((req, res) => {
    const parts = []
    req.on('data', (c) => parts.push(c))
    req.on('end', () => {
      const body = Buffer.concat(parts)
      const url = new URL(req.url, base())
      const [, kind, ...rest] = url.pathname.split('/')
      const p = `/${rest.join('/')}`
      const type = req.headers['content-type'] ?? ''
      seen.push({ kind, method: req.method, path: p, query: Object.fromEntries(url.searchParams), auth: req.headers.authorization ?? '', range: req.headers['content-range'] ?? '', size: body.length, body: /json|form/.test(type) ? body.toString() : '' })
      const send = (status, data, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(data === undefined ? '' : JSON.stringify(data)) }
      if (p === '/auth') {
        const q = url.searchParams
        const back = new URL(q.get('redirect_uri'))
        if (back.hostname !== (kind === 'google' ? '127.0.0.1' : 'localhost') || q.get('code_challenge_method') !== 'S256' || !q.get('state')) return send(400, { error: 'invalid_request' })
        if (trouble.deny) back.searchParams.set('error', 'access_denied')
        else {
          const code = `code${++n}`
          codes.set(code, { challenge: q.get('code_challenge'), back: q.get('redirect_uri'), client: q.get('client_id') })
          back.searchParams.set('code', code)
        }
        back.searchParams.set('state', q.get('state'))
        res.writeHead(302, { location: back.href })
        return res.end()
      }
      if (p === '/token') {
        const f = new URLSearchParams(body.toString())
        const access = () => { const t = `access-${kind}-${++n}`; good.add(t); return { access_token: t, expires_in: trouble.expired ? 1 : 3600, token_type: 'Bearer' } }
        if (f.get('grant_type') === 'refresh_token') return trouble.revoked || !/^refresh-/.test(f.get('refresh_token')) ? send(400, { error: 'invalid_grant' }) : send(200, access())
        const c = codes.get(f.get('code'))
        codes.delete(f.get('code'))
        const proof = crypto.createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url')
        if (!c || c.challenge !== proof || c.back !== f.get('redirect_uri') || c.client !== f.get('client_id')) return send(400, { error: 'invalid_grant' })
        return send(200, { ...access(), refresh_token: `refresh-${kind}-SECRET${n}` })
      }
      if (p === '/revoke') { good.clear(); return send(200, {}) }
      const up = uploads.get(p)
      if (up) {
        if (req.method === 'DELETE') { uploads.delete(p); return send(kind === 'google' ? 499 : 204) }
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(req.headers['content-range'] ?? '')
        const where = (status) => (kind === 'google' ? send(308, undefined, up.data.length ? { range: `bytes=0-${up.data.length - 1}` } : {}) : send(status, { nextExpectedRanges: [`${up.data.length}-`] }))
        if (trouble.stuck) return send(503, {})
        if (range && trouble.drop > 0 && Number(range[1]) > 0) {
          // half of the piece arrives, then the line goes dead
          trouble.drop--
          up.data = Buffer.concat([up.data, body.subarray(0, kind === 'google' ? Math.floor(body.length / 2 / 262144) * 262144 : 0)])
          return req.socket.destroy()
        }
        if (range && trouble.busy > 0) { trouble.busy--; return send(503, {}) }
        if (!range) return where(200)
        if (Number(range[1]) !== up.data.length || body.length !== Number(range[2]) - Number(range[1]) + 1 || (Number(range[2]) + 1 < Number(range[3]) && body.length % (kind === 'google' ? 262144 : 327680))) return send(416, { error: 'bad range' })
        up.data = Buffer.concat([up.data, body])
        if (up.data.length < Number(range[3])) return where(202)
        const id = `file${++n}`
        files.set(id, { ...up, id, kind, shared: null })
        uploads.delete(p)
        return send(200, kind === 'google' ? { id, webViewLink: `https://drive.google.com/file/d/${id}/view?usp=drivesdk` } : { id, name: up.name })
      }
      if (!good.has((req.headers.authorization ?? '').replace('Bearer ', ''))) return send(401, { error: 'unauthorized' })
      const j = () => JSON.parse(body.toString() || '{}')
      const open = (meta) => { const at = `/up/${++n}`; uploads.set(at, { ...meta, data: Buffer.alloc(0) }); return `${base()}/${kind}${at}` }
      if (kind === 'google') {
        if (p === '/drive/v3/files' && req.method === 'GET') return send(200, { files: [...files.values()].filter((f) => f.folder).map((f) => ({ id: f.id })) })
        if (p === '/drive/v3/files') { const id = `folder${++n}`; files.set(id, { id, kind, folder: true, name: j().name }); return send(200, { id }) }
        if (p === '/upload/drive/v3/files') return trouble.full ? send(403, { error: { errors: [{ reason: 'storageQuotaExceeded' }] } }) : send(200, {}, { location: open({ name: j().name, parent: j().parents?.[0], type: req.headers['x-upload-content-type'] }) })
        const m = /^\/drive\/v3\/files\/([^/]+)(\/permissions)?(?:\/([^/]+))?$/.exec(p)
        const f = m && files.get(m[1])
        if (!f) return send(404, {})
        if (m[2] && req.method === 'POST') { f.shared = j(); return send(200, { id: 'anyoneWithLink' }) }
        if (m[2] && req.method === 'DELETE') { f.shared = null; return send(204) }
        if (m[2]) return send(200, { permissions: [{ id: 'own', type: 'user' }, ...(f.shared ? [{ id: 'anyoneWithLink', type: 'anyone' }] : [])] })
        if (req.method === 'DELETE') { files.delete(m[1]); return send(204) }
      } else {
        const c = /^\/me\/drive\/root:\/([^/]+)\/([^/]+):\/createUploadSession$/.exec(p)
        if (c) return trouble.full ? send(507, { error: { code: 'quotaLimitReached' } }) : send(200, { uploadUrl: open({ parent: decodeURIComponent(c[1]), name: decodeURIComponent(c[2]) }) })
        const m = /^\/me\/drive\/items\/([^/]+)(\/createLink|\/permissions)?(?:\/([^/]+))?$/.exec(p)
        const f = m && files.get(m[1])
        if (!f) return send(404, {})
        if (m[2] === '/createLink') {
          if (trouble.companyOnly && j().scope === 'anonymous') return send(403, { error: { code: 'accessDenied' } })
          f.shared = j()
          return send(201, { id: 'perm', link: { webUrl: `https://1drv.ms/v/s!${f.id}`, scope: j().scope } })
        }
        if (m[2] && req.method === 'DELETE') { f.shared = null; return send(204) }
        if (m[2]) return send(200, { value: [{ id: 'own', grantedToV2: {} }, ...(f.shared ? [{ id: 'perm', link: {} }] : [])] })
        if (req.method === 'DELETE') { files.delete(m[1]); return send(204) }
      }
      send(404, {})
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { url: base(), seen, files, uploads, trouble, close: () => { server.close(); server.closeAllConnections() } }
}

module.exports = { pretendDrive }
