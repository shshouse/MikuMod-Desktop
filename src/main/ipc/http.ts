import { ipcMain } from 'electron'
import { IpcChannels } from '@shared/ipc-channels'
import { getRequestIdFromHeaders, newRequestId, writeStructuredLog } from '../core/logger'
import { isAllowedHttpDomain } from '../core/security'

const BLOCKED_HEADERS = new Set(['cookie', 'set-cookie', 'x-api-secret'])
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const MAX_REDIRECTS = 5

function stripHeaderIgnoreCase(headers: Record<string, string>, targetLower: string) {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === targetLower) delete headers[key]
  }
}

export function registerHttpRequestIPC() {
  ipcMain.handle(IpcChannels.http.request, async (_e, url: string, options: any = {}) => {
    const requestId = getRequestIdFromHeaders(options?.headers) || newRequestId()
    try {
      const timeoutMs = typeof options?.timeoutMs === 'number' ? options.timeoutMs : 15000
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs)

      const userHeaders: Record<string, string> = {}
      if (options?.headers && typeof options.headers === 'object') {
        for (const [key, val] of Object.entries(options.headers)) {
          if (!BLOCKED_HEADERS.has(key.toLowerCase()) && typeof val === 'string') {
            userHeaders[key] = val
          }
        }
      }
      userHeaders['x-request-id'] = requestId

      let currentUrl = url
      let currentMethod = typeof options?.method === 'string' ? options.method.toUpperCase() : 'GET'
      let currentBody = typeof options?.body === 'string' ? options.body : undefined

      if (!isAllowedHttpDomain(currentUrl)) {
        clearTimeout(timeout)
        writeStructuredLog('warn', 'http-request blocked', { request_id: requestId, code: 'HTTP-MAIN-1001', url: currentUrl })
        return { ok: false, status: 403, text: 'Domain not allowed', headers: { 'x-request-id': requestId } }
      }

      try {
        let response: Response | null = null
        for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
          response = await fetch(currentUrl, {
            method: currentMethod,
            headers: userHeaders,
            body: currentBody,
            redirect: 'manual',
            signal: controller.signal,
          })

          if (!REDIRECT_STATUSES.has(response.status)) break
          const location = response.headers.get('location')
          if (!location || hop === MAX_REDIRECTS) break

          const nextUrl = new URL(location, currentUrl).toString()
          if (!isAllowedHttpDomain(nextUrl)) {
            writeStructuredLog('warn', 'http-request redirect blocked', { request_id: requestId, code: 'HTTP-MAIN-1001', url: nextUrl })
            return { ok: false, status: 403, text: 'Redirect domain not allowed', headers: { 'x-request-id': requestId } }
          }
          if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
            stripHeaderIgnoreCase(userHeaders, 'authorization')
          }
          if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
            currentMethod = 'GET'
            currentBody = undefined
            stripHeaderIgnoreCase(userHeaders, 'content-type')
          }
          currentUrl = nextUrl
        }

        const text = await response!.text()
        const responseRequestId = response!.headers.get('x-request-id') || requestId
        return { ok: response!.ok, status: response!.status, text, headers: { 'x-request-id': responseRequestId } }
      } finally {
        clearTimeout(timeout)
      }
    } catch (error: any) {
      writeStructuredLog('error', 'http-request failed', { request_id: requestId, code: 'HTTP-MAIN-1002', url }, error)
      return {
        ok: false,
        status: error?.name === 'AbortError' ? 504 : 500,
        text: error?.message || 'Request failed',
        headers: { 'x-request-id': requestId },
      }
    }
  })
}
