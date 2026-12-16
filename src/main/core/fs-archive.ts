import path from 'path'
import fs from 'fs'
import fsPromises from 'fs/promises'
import crypto from 'crypto'
import { spawn } from 'child_process'
import { createRequire } from 'module'
import { path7za } from '7zip-bin'
import { createExtractorFromFile } from 'node-unrar-js'

const nodeRequire = createRequire(import.meta.url)
const JUNK_ENTRY_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '__MACOSX'])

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

export function createId(prefix: string) {
  return `${prefix}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
}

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
    if (JUNK_ENTRY_NAMES.has(entry.name)) continue
    const srcPath = path.join(srcDir, entry.name)
    const destPath = path.join(destDir, entry.name)
    if (entry.isDirectory()) { await copyDirectoryContents(srcPath, destPath); continue }
    if (entry.isFile()) await copyFileSafe(srcPath, destPath)
  }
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
  for (const _file of extracted.files) {
    // 消费全部迭代器以触发实际落盘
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

  try {
    const sevenZipExe = resolve7zaBinaryPath()
    if (fs.existsSync(sevenZipExe)) {
      await runCommand(sevenZipExe, ['x', '-y', `-o${destDir}`, sourcePath])
      await verifyExtractedOutputNotEmpty(destDir)
      return
    }
  } catch (sevenZipError: any) {
    if (ext === '.7z') {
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

export async function resolveContentRoot(extractDir: string) {
  let currentDir = extractDir
  for (let index = 0; index < 6; index += 1) {
    const entries = (await fsPromises.readdir(currentDir, { withFileTypes: true }))
      .filter(e => !JUNK_ENTRY_NAMES.has(e.name))
    const files = entries.filter(e => e.isFile())
    const directories = entries.filter(e => e.isDirectory())
    if (files.length === 0 && directories.length === 1) { currentDir = path.join(currentDir, directories[0].name); continue }
    break
  }
  return currentDir
}
