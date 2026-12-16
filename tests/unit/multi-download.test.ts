import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import type { DownloadErrorCode, DownloadResumeData } from '../../src/shared/electron-api'

type MockResponder = (
  method: string,
  headers: Record<string, string | undefined>,
) => { statusCode: number; headers?: Record<string, string | undefined>; body?: Buffer }

const httpMock = vi.hoisted(() => ({
  responder: null as MockResponder | null,
}))

function createMockRequest(
  method: string,
  headers: Record<string, string | undefined>,
  callback?: (res: any) => void,
) {
  const req = new EventEmitter() as EventEmitter & {
    end: () => void
    destroy: (err?: Error) => void
  }
  let destroyed = false
  let activeRes: PassThrough | null = null

  const fire = () => {
    queueMicrotask(() => {
      if (destroyed || !httpMock.responder) return
      const spec = httpMock.responder(method, headers)
      const res = new PassThrough() as PassThrough & {
        statusCode: number
        headers: Record<string, string>
      }
      activeRes = res
      res.statusCode = spec.statusCode
      res.headers = Object.fromEntries(
        Object.entries(spec.headers || {})
          .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
          .map(([k, v]) => [k.toLowerCase(), v]),
      )
      callback?.(res)
      queueMicrotask(() => {
        if (destroyed) return
        if (spec.body && spec.body.length > 0 && method !== 'HEAD') {
          // 拆成多块流式推送，验证分块 pwrite 累加逻辑
          const mid = Math.floor(spec.body.length / 2)
          if (mid > 0) res.write(spec.body.subarray(0, mid))
          res.end(spec.body.subarray(mid))
        } else {
          res.end()
        }
      })
    })
  }

  req.end = () => fire()
  req.destroy = (err?: Error) => {
    if (destroyed) return
    destroyed = true
    activeRes?.destroy()
    if (err) {
      queueMicrotask(() => req.emit('error', err))
    }
    queueMicrotask(() => req.emit('close'))
  }
  return req
}

vi.mock('http', () => {
  const mocked = {
    request: (_url: unknown, opts: any, cb?: (res: any) => void) => {
      const callback = typeof opts === 'function' ? opts : cb
      const options = typeof opts === 'function' ? {} : (opts || {})
      return createMockRequest(options.method || 'GET', options.headers || {}, callback)
    },
    get: (_url: unknown, opts: any, cb?: (res: any) => void) => {
      const callback = typeof opts === 'function' ? opts : cb
      const options = typeof opts === 'function' ? {} : (opts || {})
      const req = createMockRequest('GET', options.headers || {}, callback)
      req.end()
      return req
    },
  }
  return { default: mocked, ...mocked }
})

import { MultiDownload, parseContentRangeHeader } from '../../src/main/download/multi-download'

describe('MultiDownload 分段下载、回退与哈希校验', () => {
  let tempDir = ''

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mikumod-dl-'))
    httpMock.responder = null
  })

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('正确解析合法与非法的 Content-Range 响应头', () => {
    expect(parseContentRangeHeader('bytes 0-1023/2048')).toEqual({ start: 0, end: 1023, total: 2048 })
    expect(parseContentRangeHeader('bytes 100-199/*')).toEqual({ start: 100, end: 199, total: null })
    expect(parseContentRangeHeader('bytes 500-100/1000')).toBeNull()
    expect(parseContentRangeHeader('invalid')).toBeNull()
  })

  it('超过 8MB 的文件并发 206 分段落盘并通过 SHA-256 校验', async () => {
    const payload = crypto.randomBytes(18 * 1024 * 1024)
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex')

    httpMock.responder = (method, headers) => {
      if (method === 'HEAD') {
        return {
          statusCode: 200,
          headers: {
            'Content-Length': String(payload.length),
            'Accept-Ranges': 'bytes',
          },
        }
      }
      const range = headers.Range || headers.range || ''
      const m = /^bytes=(\d+)-(\d+)$/.exec(range)
      if (!m) {
        return {
          statusCode: 200,
          headers: { 'Content-Length': String(payload.length) },
          body: payload,
        }
      }
      const start = Number(m[1])
      const end = Math.min(Number(m[2]), payload.length - 1)
      const slice = payload.subarray(start, end + 1)
      return {
        statusCode: 206,
        headers: {
          'Content-Range': `bytes ${start}-${end}/${payload.length}`,
          'Content-Length': String(slice.length),
        },
        body: slice,
      }
    }

    const result = await new Promise<{ donePath?: string; error?: string }>((resolve) => {
      const dl = new MultiDownload({
        url: 'http://cdn.mikumod.com/mod.zip',
        fileName: 'mod.zip',
        saveDir: tempDir,
        expectedSha256: sha256,
        onProgress: () => {},
        onPaused: () => resolve({ error: 'unexpected pause' }),
        onDone: (savePath) => resolve({ donePath: savePath }),
        onError: (error) => resolve({ error }),
      })
      void dl.start()
    })

    expect(result.error).toBeUndefined()
    expect(result.donePath).toBe(path.join(tempDir, 'mod.zip'))
    expect(fs.readFileSync(result.donePath!).equals(payload)).toBe(true)
  })

  it('探测返回 206 但正式分段被边缘节点回退为 200 整包时，自动切单流重写而不写坏文件', async () => {
    const payload = crypto.randomBytes(17 * 1024 * 1024)
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex')

    httpMock.responder = (method, headers) => {
      if (method === 'HEAD') {
        return {
          statusCode: 200,
          headers: {
            'Content-Length': String(payload.length),
            'Accept-Ranges': 'bytes',
          },
        }
      }
      const range = headers.Range || headers.range || ''
      if (range === 'bytes=0-0') {
        return {
          statusCode: 206,
          headers: {
            'Content-Range': `bytes 0-0/${payload.length}`,
            'Content-Length': '1',
          },
          body: payload.subarray(0, 1),
        }
      }
      return {
        statusCode: 200,
        headers: { 'Content-Length': String(payload.length) },
        body: payload,
      }
    }

    const result = await new Promise<{ donePath?: string; error?: string }>((resolve) => {
      const dl = new MultiDownload({
        url: 'http://cdn.mikumod.com/edge.zip',
        fileName: 'edge.zip',
        saveDir: tempDir,
        expectedSha256: sha256,
        onProgress: () => {},
        onPaused: () => resolve({ error: 'unexpected pause' }),
        onDone: (savePath) => resolve({ donePath: savePath }),
        onError: (error) => resolve({ error }),
      })
      void dl.start()
    })

    expect(result.error).toBeUndefined()
    expect(fs.readFileSync(result.donePath!).equals(payload)).toBe(true)
  })

  it('SHA-256 不匹配时删除临时文件并上报 HASH_MISMATCH', async () => {
    const payload = Buffer.from('corrupted-payload-content')
    const wrongHash = '0'.repeat(64)

    httpMock.responder = (method) => {
      if (method === 'HEAD') {
        return { statusCode: 200, headers: { 'Content-Length': String(payload.length) } }
      }
      return {
        statusCode: 200,
        headers: { 'Content-Length': String(payload.length) },
        body: payload,
      }
    }

    const result = await new Promise<{ error?: string; code?: DownloadErrorCode }>((resolve) => {
      const dl = new MultiDownload({
        url: 'http://cdn.mikumod.com/bad.zip',
        fileName: 'bad.zip',
        saveDir: tempDir,
        expectedSha256: wrongHash,
        onProgress: () => {},
        onPaused: () => resolve({ error: 'paused' }),
        onDone: () => resolve({}),
        onError: (error, code) => resolve({ error, code }),
      })
      void dl.start()
    })

    expect(result.code).toBe('HASH_MISMATCH')
    expect(fs.existsSync(path.join(tempDir, 'bad.zip'))).toBe(false)
    expect(fs.existsSync(path.join(tempDir, 'bad.zip.mmdpart'))).toBe(false)
  })

  it('断点续传遇到 403 签名过期时立即上报 URL_EXPIRED 并保留 resumeData', async () => {
    const partPath = path.join(tempDir, 'expired.zip.mmdpart')
    fs.writeFileSync(partPath, Buffer.alloc(1024))

    httpMock.responder = () => ({ statusCode: 403 })

    const initialResume: DownloadResumeData = {
      version: 2,
      path: path.join(tempDir, 'expired.zip'),
      partPath,
      url: 'http://cdn.mikumod.com/expired.zip?sign=old&t=100',
      totalLength: 1024,
      segments: [{ start: 0, end: 1023, received: 512 }],
    }

    const result = await new Promise<{ code?: DownloadErrorCode; resume?: DownloadResumeData }>((resolve) => {
      const dl = new MultiDownload({
        url: initialResume.url,
        fileName: 'expired.zip',
        saveDir: tempDir,
        resumeData: initialResume,
        onProgress: () => {},
        onPaused: () => resolve({}),
        onDone: () => resolve({}),
        onError: (_err, code, resume) => resolve({ code, resume }),
      })
      void dl.start()
    })

    expect(result.code).toBe('URL_EXPIRED')
    expect(result.resume?.segments[0].received).toBe(512)
    expect(fs.existsSync(partPath)).toBe(true)
  })
})
