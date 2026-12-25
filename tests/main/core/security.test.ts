import { describe, expect, it, vi } from 'vitest'
import path from 'node:path'

const state = vi.hoisted(() => ({
  base: `${process.env.TEMP ?? '/tmp'}/og-desktop-security`,
  isPackaged: true,
  nestedPortableFallback: false,
}))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return state.isPackaged
    },
    getPath: (name: string) => `${state.base}/${name}`,
  },
}))

vi.mock('../../../src/main/core/paths', () => ({
  getDesktopPaths: () => ({
    appDir: `${state.base}/app`,
    dataDir: `${state.base}/data`,
    logsDir: `${state.base}/data/logs`,
    modsDir: state.nestedPortableFallback ? `${state.base}/data/mods` : `${state.base}/mods`,
    backupsDir: state.nestedPortableFallback ? `${state.base}/data/backups` : `${state.base}/backups`,
    certsDir: `${state.base}/data/certs`,
    frameworksDir: state.nestedPortableFallback ? `${state.base}/data/frameworks` : `${state.base}/frameworks`,
  }),
}))

import {
  authorizeBaseDir,
  authorizeFile,
  isAllowedExternalUrl,
  isAllowedHttpDomain,
  isAllowedLoginUrl,
  isBlockedSystemDir,
  isDataFilePathAllowed,
  isPathAllowed,
  normalizeBaseDir,
} from '../../../src/main/core/security'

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

  it('HTTP 域名强制 HTTPS，仅未打包开发态允许 localhost 明文调试', () => {
    state.isPackaged = true
    expect(isAllowedHttpDomain('https://abc.supabase.co/rest')).toBe(true)
    expect(isAllowedHttpDomain('https://abc.supabase.in')).toBe(true)
    expect(isAllowedHttpDomain('https://mikumod.com')).toBe(true)
    expect(isAllowedHttpDomain('http://mikumod.com')).toBe(false)
    expect(isAllowedHttpDomain('http://abc.supabase.co/rest')).toBe(false)
    expect(isAllowedHttpDomain('http://localhost:3000/api')).toBe(false)
    expect(isAllowedHttpDomain('https://github.com')).toBe(false)

    state.isPackaged = false
    expect(isAllowedHttpDomain('http://localhost:3000/api')).toBe(true)
    expect(isAllowedHttpDomain('http://127.0.0.1:8787/api')).toBe(true)
    expect(isAllowedHttpDomain('http://mikumod.com/api')).toBe(false)
    state.isPackaged = true
  })

  it('登录弹窗仅允许主站 HTTPS 登录域，拒绝 github.com 或明文 HTTP', () => {
    state.isPackaged = true
    expect(isAllowedLoginUrl('https://mikumod.com/login?redirect=desktop')).toBe(true)
    expect(isAllowedLoginUrl('https://www.mikumod.com/login')).toBe(true)
    expect(isAllowedLoginUrl('https://github.com/login')).toBe(false)
    expect(isAllowedLoginUrl('http://mikumod.com/login')).toBe(false)
  })
})

describe('security paths', () => {
  it('归一化基础目录，拒绝空白与根目录', () => {
    expect(normalizeBaseDir('')).toBeNull()
    expect(normalizeBaseDir('   ')).toBeNull()
    expect(normalizeBaseDir(path.parse(state.base).root)).toBeNull()
    expect(normalizeBaseDir(path.join(state.base, 'app'))).toBe(path.normalize(path.join(state.base, 'app')))
  })

  it('拒绝直接访问或授权 appDir 主程序根目录，只允许受管数据目录与显式授权目录', () => {
    expect(isPathAllowed(path.join(state.base, 'app', 'MikuMod.exe'))).toBe(false)
    expect(authorizeBaseDir(path.join(state.base, 'app'))).toBeNull()
    expect(isPathAllowed(path.join(state.base, 'mods', 'mod', 'a.pak'))).toBe(true)
    expect(isPathAllowed(path.join(state.base, 'user', 'certs', 'key.pem'))).toBe(false)
    expect(isPathAllowed(path.join(state.base, '..', 'outside.txt'))).toBe(false)
    expect(isPathAllowed(undefined)).toBe(false)

    const custom = path.join(state.base, 'custom')
    expect(authorizeBaseDir(custom)).toBe(path.normalize(custom))
    expect(isPathAllowed(path.join(custom, 'nested', 'file.txt'))).toBe(true)
  })

  it('通用配置读写 IPC 仅限 dataDir 普通文件，拒绝 certs、框架子目录与可执行脚本后缀', () => {
    expect(isDataFilePathAllowed(path.join(state.base, 'data', 'config.json'), { forWrite: true })).toBe(true)
    expect(isDataFilePathAllowed(path.join(state.base, 'data', 'payload.exe'), { forWrite: true })).toBe(false)
    expect(isDataFilePathAllowed(path.join(state.base, 'data', 'run.bat'), { forWrite: true })).toBe(false)
    expect(isDataFilePathAllowed(path.join(state.base, 'data', 'shortcut.lnk'), { forWrite: true })).toBe(false)
    expect(isDataFilePathAllowed(path.join(state.base, 'mods', 'mod', 'config.json'))).toBe(false)
    expect(isDataFilePathAllowed(path.join(state.base, 'data', 'certs', 'ca.key'))).toBe(false)

    state.nestedPortableFallback = true
    expect(isDataFilePathAllowed(path.join(state.base, 'data', 'frameworks', 'xxmi', 'settings.json'), { forWrite: true })).toBe(false)
    expect(isDataFilePathAllowed(path.join(state.base, 'data', 'mods', 'g1', 'state.json'))).toBe(false)
    state.nestedPortableFallback = false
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
