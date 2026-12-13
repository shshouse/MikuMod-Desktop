import https from 'https'
import http from 'http'
import fs from 'fs'
import fsPromises from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import { URL } from 'url'
import type { DownloadErrorCode, DownloadResumeData, MultiDownloadSegment } from '@shared/electron-api'

const MAX_CONNECTIONS = 8
const MIN_SEGMENT_SIZE = 8 * 1024 * 1024
const PROGRESS_INTERVAL_MS = 500
const HEAD_TIMEOUT_MS = 15000
const SEGMENT_TIMEOUT_MS = 30000
const SEGMENT_MAX_RETRIES = 3
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/i

class RangeFallbackError extends Error {
  constructor() {
    super('CDN returned HTTP 200 for ranged segment; falling back to single stream')
    this.name = 'RangeFallbackError'
  }
}

class UrlExpiredError extends Error {
  readonly statusCode: number
  constructor(statusCode: number) {
    super(`下载签名已过期或无权限 (HTTP ${statusCode})`)
    this.name = 'UrlExpiredError'
    this.statusCode = statusCode
  }
}

export function parseContentRangeHeader(
  headerValue: string | string[] | undefined,
): { start: number; end: number; total: number | null } | null {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue
  if (!raw) return null
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(raw.trim())
  if (!match) return null
  const start = Number(match[1])
  const end = Number(match[2])
  const total = match[3] === '*' ? null : Number(match[3])
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
    return null
  }
  if (total !== null && (!Number.isSafeInteger(total) || total <= end)) {
    return null
  }
  return { start, end, total }
}

function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

interface MultiDownloadCallbacks {
  onProgress: (data: { receivedBytes: number; totalBytes: number; percent: number }) => void
  onPaused: (resumeData: DownloadResumeData) => void
  onDone: (savePath: string) => void
  onError: (error: string, errorCode?: DownloadErrorCode, resumeData?: DownloadResumeData) => void
}

export interface MultiDownloadOptions extends MultiDownloadCallbacks {
  url: string
  fileName: string
  saveDir: string
  expectedSha256?: string | null
  resumeData?: DownloadResumeData
}

interface HeadResult {
  totalLength: number
  acceptRanges: boolean
}

export class MultiDownload {
  private segments: MultiDownloadSegment[] = []
  private requests = new Set<http.ClientRequest>()
  private fileHandle: fsPromises.FileHandle | null = null
  private partPath = ''
  private savePath = ''
  private totalLength = 0
  private expectedSha256: string | null = null
  private paused = false
  private cancelled = false
  private rangeFallbackTriggered = false
  private urlExpired = false
  private lastEmit = 0
  private receivedBytes = 0
  private opts: MultiDownloadOptions

  constructor(opts: MultiDownloadOptions) {
    this.opts = opts
    const rawHash = (opts.expectedSha256 ?? opts.resumeData?.expectedSha256 ?? '').trim()
    this.expectedSha256 = SHA256_HEX_PATTERN.test(rawHash) ? rawHash.toLowerCase() : null
  }

  async start(): Promise<void> {
    try {
      this.savePath = path.join(this.opts.saveDir, this.opts.fileName)
      this.partPath = this.savePath + '.mmdpart'

      if (this.opts.resumeData) {
        if (!fs.existsSync(this.partPath)) {
          throw new Error('临时文件不存在，无法恢复')
        }
        const stat = fs.statSync(this.partPath)
        if (stat.size !== this.opts.resumeData.totalLength) {
          throw new Error('临时文件大小不匹配，无法恢复')
        }
        this.totalLength = this.opts.resumeData.totalLength
        this.segments = this.opts.resumeData.segments.map((s) => ({ ...s }))

        const needResumeRange = this.segments.some((s) => {
          const writeStart = s.start + s.received
          return writeStart > 0 && writeStart <= s.end
        })
        if (needResumeRange) {
          const probe = await this.probeRangeSupport()
          if (probe === 'expired') {
            throw new UrlExpiredError(403)
          }
          if (probe === 'unsupported') {
            throw new Error('下载源当前不支持断点续传，请取消后重新下载')
          }
        }
      } else {
        const { totalLength, acceptRanges } = await this.head()
        this.totalLength = totalLength
        const probe = acceptRanges ? await this.probeRangeSupport() : 'unsupported'
        if (probe === 'expired') {
          throw new UrlExpiredError(403)
        }
        this.segments = this.buildSegments(totalLength, probe === 'supported')
        if (!fs.existsSync(this.opts.saveDir)) {
          fs.mkdirSync(this.opts.saveDir, { recursive: true })
        }
        const fd = fs.openSync(this.partPath, 'w')
        fs.ftruncateSync(fd, totalLength)
        fs.closeSync(fd)
      }

      await this.executeSegmentsWithFallback()

      if (this.cancelled) {
        this.cleanupPartFile()
        return
      }
      if (this.paused) {
        this.opts.onPaused(this.buildResumeData())
        return
      }

      const complete = this.segments.every((s) => s.start + s.received === s.end + 1)
      const totalReceived = this.segments.reduce((sum, s) => sum + s.received, 0)
      if (!complete || totalReceived !== this.totalLength) {
        this.opts.onPaused(this.buildResumeData())
        return
      }

      if (this.expectedSha256) {
        const actualSha256 = await computeFileSha256(this.partPath)
        if (actualSha256.toLowerCase() !== this.expectedSha256) {
          this.cleanupPartFile()
          this.opts.onError('下载文件完整性校验失败（SHA-256 不匹配），请重新下载', 'HASH_MISMATCH')
          return
        }
      }

      if (fs.existsSync(this.savePath)) {
        fs.unlinkSync(this.savePath)
      }
      fs.renameSync(this.partPath, this.savePath)
      this.opts.onDone(this.savePath)
    } catch (err: any) {
      this.destroyActiveRequests()
      await this.closeFileHandle()
      if (this.cancelled) {
        this.cleanupPartFile()
        return
      }
      if (this.paused) {
        this.opts.onPaused(this.buildResumeData())
        return
      }
      if (err instanceof UrlExpiredError || this.urlExpired) {
        const canResume = fs.existsSync(this.partPath) && this.totalLength > 0 && this.segments.length > 0
        this.opts.onError(
          err?.message || '下载链接已过期',
          'URL_EXPIRED',
          canResume ? this.buildResumeData() : undefined,
        )
        return
      }
      this.opts.onError(err?.message || '下载失败')
    }
  }

  private async executeSegmentsWithFallback(): Promise<void> {
    this.receivedBytes = this.segments.reduce((sum, s) => sum + s.received, 0)
    this.emitProgress(true)

    this.fileHandle = await fsPromises.open(this.partPath, 'r+')
    try {
      await Promise.all(this.segments.map((seg) => this.downloadSegmentWithRetry(seg)))
    } catch (err) {
      if (err instanceof RangeFallbackError && !this.paused && !this.cancelled) {
        this.destroyActiveRequests()
        await this.closeFileHandle()
        this.rangeFallbackTriggered = false
        this.segments = [{ start: 0, end: this.totalLength - 1, received: 0 }]
        this.receivedBytes = 0
        const fd = fs.openSync(this.partPath, 'w')
        fs.ftruncateSync(fd, this.totalLength)
        fs.closeSync(fd)
        this.fileHandle = await fsPromises.open(this.partPath, 'r+')
        await this.downloadSegmentWithRetry(this.segments[0])
      } else {
        throw err
      }
    } finally {
      await this.closeFileHandle()
    }
  }

  pause(): void {
    if (this.paused || this.cancelled) return
    this.paused = true
    this.destroyActiveRequests()
  }

  cancel(): void {
    if (this.cancelled) return
    this.cancelled = true
    this.paused = false
    this.destroyActiveRequests()
  }

  private destroyActiveRequests(): void {
    for (const req of this.requests) {
      try { req.destroy() } catch {}
    }
    this.requests.clear()
  }

  private async closeFileHandle(): Promise<void> {
    const handle = this.fileHandle
    this.fileHandle = null
    if (handle) {
      try { await handle.close() } catch {}
    }
  }

  private cleanupPartFile(): void {
    try { fs.unlinkSync(this.partPath) } catch {}
  }

  private head(): Promise<HeadResult> {
    return new Promise((resolve, reject) => {
      const url = new URL(this.opts.url)
      const lib = url.protocol === 'https:' ? https : http

      const req = lib.request(url, { method: 'HEAD', timeout: HEAD_TIMEOUT_MS }, (res) => {
        res.resume()
        if (res.statusCode === 401 || res.statusCode === 403) {
          this.urlExpired = true
          reject(new UrlExpiredError(res.statusCode))
          return
        }
        if (res.statusCode !== 200) {
          reject(new Error(`HEAD 请求失败: ${res.statusCode}`))
          return
        }
        const len = parseInt(res.headers['content-length'] || '', 10)
        if (!Number.isFinite(len) || len <= 0) {
          reject(new Error('无法获取文件大小'))
          return
        }
        const acceptRanges = (res.headers['accept-ranges'] || '').toLowerCase().includes('bytes')
        resolve({ totalLength: len, acceptRanges })
      })

      req.on('error', reject)
      req.on('timeout', () => req.destroy(new Error('HEAD 请求超时')))
      req.end()
    })
  }

  private probeRangeSupport(): Promise<'supported' | 'unsupported' | 'expired'> {
    return new Promise((resolve) => {
      const url = new URL(this.opts.url)
      const lib = url.protocol === 'https:' ? https : http

      const req = lib.get(url, {
        headers: { Range: 'bytes=0-0', 'Accept-Encoding': 'identity' },
        timeout: HEAD_TIMEOUT_MS,
      }, (res) => {
        res.resume()
        if (res.statusCode === 401 || res.statusCode === 403) {
          this.urlExpired = true
          resolve('expired')
          return
        }
        const parsedRange = parseContentRangeHeader(res.headers['content-range'])
        if (res.statusCode === 206 && parsedRange && parsedRange.start === 0 && parsedRange.end === 0) {
          resolve('supported')
          return
        }
        resolve('unsupported')
      })

      req.on('error', () => resolve('unsupported'))
      req.on('timeout', () => { req.destroy(); resolve('unsupported') })
    })
  }

  private buildSegments(total: number, acceptRanges: boolean): MultiDownloadSegment[] {
    if (!acceptRanges || total <= MIN_SEGMENT_SIZE) {
      return [{ start: 0, end: total - 1, received: 0 }]
    }
    const count = Math.min(MAX_CONNECTIONS, Math.ceil(total / MIN_SEGMENT_SIZE))
    const segSize = Math.ceil(total / count)
    const segs: MultiDownloadSegment[] = []
    for (let i = 0; i < count; i++) {
      const start = i * segSize
      const end = Math.min(start + segSize - 1, total - 1)
      segs.push({ start, end, received: 0 })
    }
    return segs
  }

  private async downloadSegmentWithRetry(seg: MultiDownloadSegment): Promise<void> {
    for (let attempt = 0; attempt <= SEGMENT_MAX_RETRIES; attempt++) {
      if (this.paused || this.cancelled || this.rangeFallbackTriggered || this.urlExpired) return
      try {
        await this.downloadSegment(seg)
        return
      } catch (err: any) {
        if (this.paused || this.cancelled) return
        if (err instanceof RangeFallbackError || err instanceof UrlExpiredError || this.rangeFallbackTriggered || this.urlExpired) {
          throw err
        }
        if (attempt === SEGMENT_MAX_RETRIES) throw err
        await new Promise((resolve) => setTimeout(resolve, 1000 * Math.pow(2, attempt)))
      }
    }
  }

  private downloadSegment(seg: MultiDownloadSegment): Promise<void> {
    return new Promise((resolve, reject) => {
      const writeStart = seg.start + seg.received
      if (writeStart > seg.end) { resolve(); return }

      const url = new URL(this.opts.url)
      const lib = url.protocol === 'https:' ? https : http
      const isSingleFullStream = this.segments.length === 1 && writeStart === 0 && seg.end === this.totalLength - 1

      const headers: Record<string, string> = {
        'Accept-Encoding': 'identity',
      }
      if (!isSingleFullStream || this.segments.length > 1) {
        headers.Range = `bytes=${writeStart}-${seg.end}`
      } else {
        headers.Range = `bytes=0-${seg.end}`
      }

      const req = lib.get(url, {
        headers,
        timeout: SEGMENT_TIMEOUT_MS,
      }, (res) => {
        const status = res.statusCode || 0

        if (status === 401 || status === 403) {
          res.resume()
          this.urlExpired = true
          this.destroyActiveRequests()
          reject(new UrlExpiredError(status))
          return
        }

        if (status === 200) {
          if (!isSingleFullStream) {
            res.resume()
            if (this.segments.length > 1 && !this.opts.resumeData) {
              this.rangeFallbackTriggered = true
              this.destroyActiveRequests()
              reject(new RangeFallbackError())
              return
            }
            reject(new Error('服务器忽略了分段请求 (HTTP 200)，无法安全断点写入'))
            return
          }
          const contentLen = res.headers['content-length'] ? parseInt(res.headers['content-length'], 10) : null
          if (contentLen !== null && Number.isFinite(contentLen) && contentLen !== this.totalLength) {
            res.resume()
            reject(new Error(`响应长度不匹配: 预期 ${this.totalLength}，实际 ${contentLen}`))
            return
          }
        } else if (status === 206) {
          const parsedRange = parseContentRangeHeader(res.headers['content-range'])
          if (
            !parsedRange ||
            parsedRange.start !== writeStart ||
            parsedRange.end !== seg.end ||
            (parsedRange.total !== null && parsedRange.total !== this.totalLength)
          ) {
            res.resume()
            reject(new Error(`无效的 Content-Range 响应头: ${String(res.headers['content-range'] || 'missing')}`))
            return
          }
        } else {
          res.resume()
          if (this.paused || this.cancelled || this.rangeFallbackTriggered || this.urlExpired) {
            resolve()
            return
          }
          reject(new Error(`HTTP ${status}`))
          return
        }

        void (async () => {
          let currentOffset = writeStart
          try {
            for await (const rawChunk of res) {
              if (this.paused || this.cancelled || this.rangeFallbackTriggered || this.urlExpired) {
                try { res.destroy() } catch {}
                resolve()
                return
              }
              const handle = this.fileHandle
              if (!handle) {
                throw new Error('文件句柄已关闭')
              }
              const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk)
              const remaining = seg.end - currentOffset + 1
              if (remaining <= 0) {
                throw new Error('服务器返回字节超出分段边界')
              }
              const toWrite = Math.min(chunk.length, remaining)
              if (toWrite < chunk.length) {
                throw new Error('服务器返回字节超出分段边界')
              }

              let offsetInChunk = 0
              while (offsetInChunk < toWrite) {
                const { bytesWritten } = await handle.write(
                  chunk,
                  offsetInChunk,
                  toWrite - offsetInChunk,
                  currentOffset,
                )
                if (bytesWritten <= 0) {
                  throw new Error('磁盘写入返回 0 字节')
                }
                offsetInChunk += bytesWritten
                currentOffset += bytesWritten
                seg.received += bytesWritten
                this.receivedBytes += bytesWritten
              }
              this.emitProgress()
            }

            if (this.paused || this.cancelled || this.rangeFallbackTriggered || this.urlExpired) {
              resolve()
              return
            }

            if (seg.start + seg.received !== seg.end + 1) {
              reject(new Error(`分段数据未完整接收 (${seg.start + seg.received}/${seg.end + 1})`))
              return
            }
            resolve()
          } catch (streamErr: any) {
            try { res.destroy() } catch {}
            if (this.paused || this.cancelled || this.rangeFallbackTriggered) {
              resolve()
              return
            }
            reject(streamErr)
          }
        })()
      })

      req.on('close', () => {
        this.requests.delete(req)
      })
      req.on('error', (err) => {
        this.requests.delete(req)
        if (this.paused || this.cancelled || this.rangeFallbackTriggered) { resolve(); return }
        reject(err)
      })
      req.on('timeout', () => req.destroy(new Error('segment 下载超时')))

      this.requests.add(req)
    })
  }

  private emitProgress(force = false): void {
    if (this.paused || this.cancelled) return
    const now = Date.now()
    if (!force && now - this.lastEmit < PROGRESS_INTERVAL_MS) return
    this.lastEmit = now
    const percent = this.totalLength > 0 ? Math.min(100, (this.receivedBytes / this.totalLength) * 100) : 0
    this.opts.onProgress({
      receivedBytes: this.receivedBytes,
      totalBytes: this.totalLength,
      percent,
    })
  }

  private buildResumeData(): DownloadResumeData {
    return {
      version: 2,
      path: this.savePath,
      partPath: this.partPath,
      url: this.opts.url,
      totalLength: this.totalLength,
      expectedSha256: this.expectedSha256,
      segments: this.segments.map((s) => ({ ...s })),
    }
  }
}
