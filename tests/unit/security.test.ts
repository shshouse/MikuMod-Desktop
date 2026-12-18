import { describe, expect, it, vi } from 'vitest'
import path from 'node:path'

const state = vi.hoisted(() => ({
  base: `${process.env.TEMP ?? '/tmp'}/og-desktop-security`,
}))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => `${state.base}/${name}`,
  },
}))

vi.mock('../../src/main/core/paths', () => ({
  getDesktopPaths: () => ({
    appDir: `${state.base}/app`,
    dataDir: `${state.base}/data`,
    logsDir: `${state.base}/data/logs`,
    modsDir: `${state.base}/mods`,
    backupsDir: `${state.base}/backups`,
    certsDir: `${state.base}/data/certs`,
    frameworksDir: `${state.base}/frameworks`,
  }),
}))

import {
  authorizeBaseDir,
  authorizeFile,
  isAllowedExternalUrl,
  isAllowedHttpDomain,
  isBlockedSystemDir,
  isPathAllowed,
  normalizeBaseDir,
} from '../../src/main/core/security'

describe('security domains', () => {
  it('只放行白名单域名及其子域', () => {
    expect(isAllowedExternalUrl('https://mikumod.com/a')).toBe(true)
    expect(isAllowedExternalUrl('https://www.mikumod.com')).toBe(true)
    expect(isAllowedExternalUrl('https://sub.mikumod.com')).toBe(true)
    expect(isAllowedExternalUrl('http://github.com')).toBe(true)
    expect(isAllowedExternalUrl('https://mikumod.com.evil.com')).toBe(false)
    expect(isAllowedExternalUrl('ftp://mikumod.com')).toBe(false)
    expect(isAllowedExternalUrl('not a url')).toBe(false)
  })

  it('HTTP 域名额外放行 Supabase', () => {
    expect(isAllowedHttpDomain('https://abc.supabase.co/rest')).toBe(true)
    expect(isAllowedHttpDomain('https://abc.supabase.in')).toBe(true)
    expect(isAllowedHttpDomain('https://mikumod.com')).toBe(true)
    expect(isAllowedHttpDomain('https://github.com')).toBe(false)
  })
})

describe('security paths', () => {
  it('归一化基础目录，拒绝空白与根目录', () => {
    expect(normalizeBaseDir('')).toBeNull()
    expect(normalizeBaseDir('   ')).toBeNull()
    expect(normalizeBaseDir(path.parse(state.base).root)).toBeNull()
    expect(normalizeBaseDir(path.join(state.base, 'app'))).toBe(path.normalize(path.join(state.base, 'app')))
  })

  it('只允许预设目录与显式授权目录', () => {
    expect(isPathAllowed(path.join(state.base, 'app', 'file.txt'))).toBe(true)
    expect(isPathAllowed(path.join(state.base, 'mods', 'mod', 'a.pak'))).toBe(true)
    expect(isPathAllowed(path.join(state.base, 'user', 'certs', 'key.pem'))).toBe(false)
    expect(isPathAllowed(path.join(state.base, '..', 'outside.txt'))).toBe(false)
    expect(isPathAllowed(undefined)).toBe(false)

    const custom = path.join(state.base, 'custom')
    expect(authorizeBaseDir(custom)).toBe(path.normalize(custom))
    expect(isPathAllowed(path.join(custom, 'nested', 'file.txt'))).toBe(true)
  })

  it('拒绝访问运行时 certs 目录，同时允许 data 目录下的同级文件', () => {
    const certsDir = path.join(state.base, 'data', 'certs')
    const keyPath = path.join(certsDir, 'ca.key')
    expect(isPathAllowed(certsDir)).toBe(false)
    expect(isPathAllowed(keyPath)).toBe(false)
    expect(isPathAllowed(path.join(state.base, 'data', 'config.json'))).toBe(true)
    expect(isPathAllowed(path.join(state.base, 'data', 'certs-backup', 'note.txt'))).toBe(true)

    if (process.platform === 'win32') {
      const upperKeyPath = path.join(state.base, 'DATA', 'CERTS', 'CA.KEY')
      expect(isPathAllowed(upperKeyPath)).toBe(false)
      expect(isBlockedSystemDir('C:\\Windows\\System32')).toBe(true)
      expect(authorizeBaseDir('C:\\Windows')).toBeNull()
    }
  })

  it('单文件授权允许盘符根目录下的选定压缩包，且不泄露同目录其他文件权限', () => {
    const rootDir = path.parse(state.base).root
    const picked = path.join(rootDir, 'test-mod-archive.zip')
    const sibling = path.join(rootDir, 'other-secret.zip')
    expect(authorizeFile(picked)).toBe(path.normalize(picked))
    expect(isPathAllowed(picked)).toBe(true)
    expect(isPathAllowed(sibling)).toBe(false)
    expect(authorizeFile(path.join(state.base, 'data', 'certs', 'ca.key'))).toBeNull()
  })
})
