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
  return (!normalized || normalized === '_system') ? 'Unknown' : normalized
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
    if (entry.isDirectory()) { await listFilesRecursive(rootDir, entryPath, files, shouldSkipEntry); continue }
    if (entry.isFile()) files.push(entryPath)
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
