import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: true, getPath: () => '/tmp' },
  BrowserWindow: vi.fn(),
  shell: { openExternal: vi.fn() },
}))
vi.mock('../../../src/main/core/logger', () => ({
  writeMainLog: vi.fn(),
}))
vi.mock('../../../src/main/core/paths', () => ({
  getDesktopPaths: () => ({
    appDir: '/tmp/app',
    dataDir: '/tmp/data',
    logsDir: '/tmp/data/logs',
    modsDir: '/tmp/mods',
    backupsDir: '/tmp/backups',
    certsDir: '/tmp/data/certs',
    frameworksDir: '/tmp/frameworks',
  }),
}))

import {
  consumeAuthState,
  isAllowedMainWindowNavigation,
  isAuthCallbackUrl,
  redactDeepLinkForLog,
  registerPendingAuthState,
} from '../../../src/main/core/window'

describe('桌面端登录回调 URL 解析与脱敏', () => {
  it('正确识别 WHATWG URL 中 hostname 为 auth-callback 的协议地址', () => {
    expect(isAuthCallbackUrl('mikumod://auth-callback?access_token=a&refresh_token=b&state=123')).toBe(true)
    expect(isAuthCallbackUrl('mikumod:///auth-callback?state=123')).toBe(true)
    expect(isAuthCallbackUrl('mikumod://mods/42')).toBe(false)
    expect(isAuthCallbackUrl('https://mikumod.com/auth-callback')).toBe(false)
  })

  it('校验并单次消费有效 state，拒绝缺失、伪造或过期的 state', () => {
    const t0 = 1_700_000_000_000
    registerPendingAuthState('deadbeef01234567', t0)

    expect(consumeAuthState('mikumod://auth-callback?access_token=x&refresh_token=y', t0 + 1000)).toBe(false)
    expect(consumeAuthState('mikumod://auth-callback?state=wrong', t0 + 1000)).toBe(false)
    expect(consumeAuthState('mikumod://auth-callback?access_token=x&refresh_token=y&state=deadbeef01234567', t0 + 1000)).toBe(true)
    expect(consumeAuthState('mikumod://auth-callback?access_token=x&refresh_token=y&state=deadbeef01234567', t0 + 2000)).toBe(false)

    registerPendingAuthState('expired0123456789', t0)
    expect(consumeAuthState('mikumod://auth-callback?state=expired0123456789', t0 + 16 * 60 * 1000)).toBe(false)
  })

  it('日志脱敏完全剥离查询参数中的 access_token 与 refresh_token', () => {
    const raw = 'mikumod://auth-callback?access_token=secret_access&refresh_token=secret_refresh&state=abc'
    const redacted = redactDeepLinkForLog(raw)
    expect(redacted).toBe('mikumod://auth-callback')
    expect(redacted).not.toContain('secret_access')
    expect(redacted).not.toContain('secret_refresh')
  })

  it('主窗口导航守卫仅放行自身入口页，拦截外部域名与跨文件顶层跳转', () => {
    expect(isAllowedMainWindowNavigation('file:///C:/MikuMod/dist/index.html#mods', 'file:///C:/MikuMod/dist/index.html')).toBe(true)
    expect(isAllowedMainWindowNavigation('file:///C:/Windows/win.ini', 'file:///C:/MikuMod/dist/index.html')).toBe(false)
    expect(isAllowedMainWindowNavigation('https://mikumod.com/mods', 'file:///C:/MikuMod/dist/index.html')).toBe(false)
    expect(isAllowedMainWindowNavigation('http://localhost:5177/mods', 'http://localhost:5177')).toBe(true)
    expect(isAllowedMainWindowNavigation('https://evil.example/phish', 'http://localhost:5177')).toBe(false)
  })
})
