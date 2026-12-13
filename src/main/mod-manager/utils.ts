import path from 'path'
import fs from 'fs'
import fsPromises from 'fs/promises'
import crypto from 'crypto'
import { spawn } from 'child_process'
import { createRequire } from 'module'
import { path7za } from '7zip-bin'
import { createExtractorFromFile } from 'node-unrar-js'
import { JUNK_NAMES, ARCHIVE_EXTENSION_PATTERN } from './constants'

const nodeRequire = createRequire(import.meta.url)

function unpackAsarPath(targetPath: string): string {
  return targetPath.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2')
}

function resolve7zaBinaryPath(): string {
  return unpackAsarPath(path7za)
}

let cachedUnrarWasm: ArrayBuffer | null = null
function loadUnrarWasmBinary(): ArrayBuffer | undefined {
  if (cachedUnrarWasm) return cachedUnrarWasm
  try {
    const pkgJsonPath = nodeRequire.resolve('node-unrar-js/package.json')
    const wasmPath = unpackAsarPath(path.join(path.dirname(pkgJsonPath), 'dist', 'js', 'unrar.wasm'))
    const buf = fs.readFileSync(wasmPath)
    cachedUnrarWasm = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    return cachedUnrarWasm
  } catch {
    return undefined
  }
}

// --- 路径与字符串 ---

export function sanitizeSegment(value: string | undefined) {
  const normalized = String(value || 'Unknown')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 80)
  return (!normalized || normalized === '_system') ? 'Unknown' : normalized
}

export function createId(prefix: string) {
  return `${prefix}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
}

export function createStableHash(value: string) {
  return crypto.createHash('sha1').update(value).digest('hex')
}

export function toRelativePosix(rootDir: string, filePath: string) {
  const relativePath = path.relative(rootDir, filePath)
  const normalized = relativePath.split(path.sep).join('/')
  if (!normalized || normalized.startsWith('..') || path.isAbsolute(normalized) || normalized.includes('../')) {
    throw new Error(`非法文件路径: ${filePath}`)
  }
  return normalized
}

// --- 深拷贝 ---

/**
 * 轻量级深拷贝函数
 *
 * 相比 JSON.parse(JSON.stringify()) 的优势：
 * 1. 性能更优：避免 JSON 字符串序列化和解析的双重开销
 * 2. 安全可靠：正确处理循环引用，不会抛出运行时错误
 * 3. 类型完整：保留 Date 对象等特殊类型的语义信息
 */
export function deepClone<T>(value: T): T {
  return cloneInternal(value, new WeakMap()) as T
}

function cloneInternal(value: unknown, cache: WeakMap<object, unknown>): unknown {
  // 基本类型和 null/undefined 直接返回
  if (value === null || typeof value !== 'object') {
    return value
  }

  // 优先处理已缓存的循环引用
  if (cache.has(value as object)) {
    return cache.get(value as object)
  }

  // Date 对象：保留时间戳语义
  if (value instanceof Date) {
    return new Date(value.getTime())
  }

  // 数组
  if (Array.isArray(value)) {
    const result: unknown[] = []
    cache.set(value, result)
    for (const item of value) {
      result.push(cloneInternal(item, cache))
    }
    return result
  }

  // 普通对象：仅克隆自有属性，避免原型链污染
  const result: Record<string, unknown> = {}
  cache.set(value, result)
  for (const key of Object.keys(value as object)) {
    result[key] = cloneInternal((value as Record<string, unknown>)[key], cache)
  }
  return result
}

// --- 文件系统 ---

export async function pathExists(targetPath: string) {
  try { await fsPromises.access(targetPath); return true } catch { return false }
}

export async function ensureDir(dirPath: string) {
  await fsPromises.mkdir(dirPath, { recursive: true })
}

export async function removePath(targetPath: string) {
  await fsPromises.rm(targetPath, { recursive: true, force: true })
}

export async function removeFileIfExists(filePath: string) {
  try { await fsPromises.unlink(filePath) } catch (error: any) {
    if (error.code !== 'ENOENT') throw error
  }
}

export async function copyFileSafe(srcPath: string, destPath: string) {
  await ensureDir(path.dirname(destPath))
  await fsPromises.copyFile(srcPath, destPath)
}

export async function copyDirectoryContents(srcDir: string, destDir: string) {
  await ensureDir(destDir)
  const entries = await fsPromises.readdir(srcDir, { withFileTypes: true })
  for (const entry of entries) {
    if (JUNK_NAMES.has(entry.name) || entry.name === '__MACOSX') continue
    const srcPath = path.join(srcDir, entry.name)
    const destPath = path.join(destDir, entry.name)
    if (entry.isDirectory()) { await copyDirectoryContents(srcPath, destPath); continue }
    if (entry.isFile()) await copyFileSafe(srcPath, destPath)
  }
}

export type ListFilesFilter = (name: string, isDir: boolean) => boolean

export async function listFilesRecursive(
  rootDir: string,
  currentDir = rootDir,
  files: string[] = [],
  shouldSkipEntry?: ListFilesFilter
) {
  const entries = await fsPromises.readdir(currentDir, { withFileTypes: true })
  for (const entry of entries) {
    if (JUNK_NAMES.has(entry.name) || entry.name === '__MACOSX') continue
    if (shouldSkipEntry?.(entry.name, entry.isDirectory())) continue
    const entryPath = path.join(currentDir, entry.name)
    if (entry.isDirectory()) { await listFilesRecursive(rootDir, entryPath, files, shouldSkipEntry); continue }
    if (entry.isFile()) files.push(entryPath)
  }
  return files
}

export function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

// --- 外部命令 ---

function runCommand(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) { resolve(); return }
      reject(new Error(stderr.trim() || `${command} exited with code ${code}`))
    })
  })
}

async function extractRarArchive(sourcePath: string, destDir: string) {
  const absoluteDest = path.resolve(destDir)
  const extractor = await createExtractorFromFile({
    wasmBinary: loadUnrarWasmBinary(),
    filepath: sourcePath,
    targetPath: absoluteDest,
    filenameTransform: (rawName: string) => {
      const normalized = rawName.replace(/\\/g, '/').replace(/^\/+/, '')
      const target = path.resolve(absoluteDest, ...normalized.split('/'))
      if (target !== absoluteDest && !target.startsWith(`${absoluteDest}${path.sep}`)) {
        throw new Error(`RAR 包含非法越界路径: ${rawName}`)
      }
      return normalized
    },
  })
  const extracted = extractor.extract()
  // 消费全部迭代器以触发实际解压落盘
  for (const _file of extracted.files) {
    // node-unrar-js ExtractorFile writes each file as the generator advances
  }
}

async function verifyExtractedOutputNotEmpty(destDir: string) {
  const entries = await fsPromises.readdir(destDir)
  if (entries.length === 0) {
    throw new Error('压缩包为空或未解压出任何文件')
  }
}

export async function extractArchive(sourcePath: string, destDir: string) {
  await ensureDir(destDir)
  const ext = path.extname(sourcePath).toLowerCase()

  if (ext === '.rar') {
    try {
      await extractRarArchive(sourcePath, destDir)
      await verifyExtractedOutputNotEmpty(destDir)
      return
    } catch (rarErr: any) {
      try {
        await runCommand('tar', ['-xf', sourcePath, '-C', destDir])
        await verifyExtractedOutputNotEmpty(destDir)
        return
      } catch {
        throw new Error(`RAR 解压失败: ${rarErr?.message || '不支持的 RAR 压缩包'}`)
      }
    }
  }

  // 优先使用内置 7za 处理 zip / 7z / tar / gz / tgz / xz / bz2
  try {
    const sevenZipExe = resolve7zaBinaryPath()
    if (fs.existsSync(sevenZipExe)) {
      await runCommand(sevenZipExe, ['x', '-y', `-o${destDir}`, sourcePath])
      await verifyExtractedOutputNotEmpty(destDir)
      return
    }
  } catch (sevenZipError: any) {
    if (ext === '.7z') {
      // 7za 失败时仍尝试系统 bsdtar 兜底，若再失败则直接汇报 7za 错误
      try {
        await runCommand('tar', ['-xf', sourcePath, '-C', destDir])
        await verifyExtractedOutputNotEmpty(destDir)
        return
      } catch {
        throw new Error(`7z 解压失败: ${sevenZipError?.message || '文件损坏或受密码保护'}`)
      }
    }
  }

  try {
    await runCommand('tar', ['-xf', sourcePath, '-C', destDir])
    await verifyExtractedOutputNotEmpty(destDir)
    return
  } catch (error: any) {
    if (ext !== '.zip') throw new Error(`不支持的压缩包或解压失败: ${error.message}`)
  }

  const escapedSource = sourcePath.replace(/'/g, "''")
  const escapedDest = destDir.replace(/'/g, "''")
  const command = `Expand-Archive -LiteralPath '${escapedSource}' -DestinationPath '${escapedDest}' -Force`
  await runCommand('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command])
  await verifyExtractedOutputNotEmpty(destDir)
}

// --- 内容根检测 ---

export async function resolveContentRoot(extractDir: string) {
  let currentDir = extractDir
  for (let index = 0; index < 6; index += 1) {
    const entries = (await fsPromises.readdir(currentDir, { withFileTypes: true }))
      .filter(e => !JUNK_NAMES.has(e.name) && e.name !== '__MACOSX')
    const files = entries.filter(e => e.isFile())
    const directories = entries.filter(e => e.isDirectory())
    if (files.length === 0 && directories.length === 1) { currentDir = path.join(currentDir, directories[0].name); continue }
    break
  }
  return currentDir
}

function normalizeContentRootName(value: string) {
  return String(value || '')
    .replace(ARCHIVE_EXTENSION_PATTERN, '')
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase()
}

export async function resolveDownloadedContentRoot(extractDir: string, input: { archiveFileName?: string; modName?: string }) {
  const entries = (await fsPromises.readdir(extractDir, { withFileTypes: true }))
    .filter(e => !JUNK_NAMES.has(e.name) && e.name !== '__MACOSX')
  const files = entries.filter(e => e.isFile())
  const directories = entries.filter(e => e.isDirectory())
  if (files.length !== 0 || directories.length !== 1) return extractDir

  const wrapperName = normalizeContentRootName(directories[0].name)
  const expectedNames = [
    path.basename(input.archiveFileName || ''),
    path.basename(input.modName || ''),
  ].map(normalizeContentRootName).filter(Boolean)

  return expectedNames.includes(wrapperName) ? path.join(extractDir, directories[0].name) : extractDir
}
