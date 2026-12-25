import path from 'path'
import fsPromises from 'fs/promises'
import crypto from 'crypto'
import { JUNK_NAMES, ARCHIVE_EXTENSION_PATTERN } from './constants'
import {
  copyDirectoryContents,
  copyFileSafe,
  createId,
  ensureDir,
  extractArchive,
  hashFile,
  pathExists,
  removeFileIfExists,
  removePath,
  resolveContentRoot,
} from '../core/fs-archive'

export {
  copyDirectoryContents,
  copyFileSafe,
  createId,
  ensureDir,
  extractArchive,
  hashFile,
  pathExists,
  removeFileIfExists,
  removePath,
  resolveContentRoot,
}

export function sanitizeSegment(value: string | undefined) {
  const normalized = String(value || 'Unknown')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 80)
  if (!normalized || normalized === '.' || normalized === '..' || normalized === '_system') {
    return 'Unknown'
  }
  return normalized
}

export function assertSubpathInside(
  baseDir: string,
  targetPath: string,
  label = '目标目录',
  options?: { allowEqual?: boolean },
) {
  const norm = (p: string) => {
    const resolved = path.normalize(path.resolve(p))
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  const base = norm(baseDir)
  const target = norm(targetPath)
  const prefix = base.endsWith(path.sep) ? base : base + path.sep
  if (options?.allowEqual && target === base) return
  if (!target.startsWith(prefix)) {
    throw new Error(`非法的${label}: ${targetPath}`)
  }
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

export function deepClone<T>(value: T): T {
  return structuredClone(value)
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
    const stat = await fsPromises.lstat(entryPath)
    if (entry.isSymbolicLink() || stat.isSymbolicLink()) {
      throw new Error(`模组目录包含不受支持的符号链接: ${entry.name}`)
    }
    if (stat.isDirectory()) { await listFilesRecursive(rootDir, entryPath, files, shouldSkipEntry); continue }
    if (stat.isFile()) files.push(entryPath)
  }
  return files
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
