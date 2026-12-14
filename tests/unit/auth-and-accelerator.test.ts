import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  shell: { openExternal: vi.fn() },
}))
vi.mock('../../src/main/core/logger', () => ({
  writeMainLog: vi.fn(),
}))
vi.mock('../../src/main/core/paths', () => ({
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
  isAuthCallbackUrl,
  redactDeepLinkForLog,
  registerPendingAuthState,
} from '../../src/main/core/window'
import { HOSTS_TAG_END, HOSTS_TAG_START } from '../../src/main/accelerator/constants'
import { stripMikuModHostsBlock } from '../../src/main/accelerator/hosts'
import { computeRestoredProxySettings } from '../../src/main/accelerator/system-proxy'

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
    // 重放已被消费的 state 必须失败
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
})

describe('hosts 成对标记块校验与保护 (MD-04)', () => {
  it('正常移除成对的 MikuMod 块并保留前后全部用户自定义条目', () => {
    const input = [
      '127.0.0.1 localhost',
      '10.0.0.8 internal.company.local',
      HOSTS_TAG_START,
      '127.0.0.1 steamcommunity.com',
      HOSTS_TAG_END,
      '192.168.1.50 nas.home',
    ].join('\n')

    const res = stripMikuModHostsBlock(input)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.content).toContain('10.0.0.8 internal.company.local')
      expect(res.content).toContain('192.168.1.50 nas.home')
      expect(res.content).not.toContain('steamcommunity.com')
      expect(res.content).not.toContain(HOSTS_TAG_START)
    }
  })

  it('缺少结束标记时拒绝修改，绝不吞掉后续用户条目', () => {
    const broken = [
      '127.0.0.1 localhost',
      HOSTS_TAG_START,
      '127.0.0.1 steamcommunity.com',
      '192.168.1.50 nas.home',
    ].join('\n')

    const res = stripMikuModHostsBlock(broken)
    expect(res.ok).toBe(false)
  })

  it('孤立结束标记或嵌套起始标记均拒绝自动修改', () => {
    expect(stripMikuModHostsBlock(`127.0.0.1 localhost\n${HOSTS_TAG_END}`).ok).toBe(false)
    expect(
      stripMikuModHostsBlock(`${HOSTS_TAG_START}\n${HOSTS_TAG_START}\n${HOSTS_TAG_END}`).ok,
    ).toBe(false)
  })
})

describe('系统代理恢复非破坏性保护 (MD-09)', () => {
  const pacUrl = 'http://127.0.0.1:19527/proxy.pac'

  it('常规停止时恢复启动前的代理快照并清除自身 PAC', () => {
    const plan = computeRestoredProxySettings(
      { ProxyEnable: 0, ProxyServer: '127.0.0.1:7890', AutoConfigURL: pacUrl },
      { ProxyEnable: 0, ProxyServer: '127.0.0.1:7890', AutoConfigURL: null },
      pacUrl,
    )
    expect(plan).toEqual({
      shouldWrite: true,
      next: { ProxyEnable: 0, ProxyServer: '127.0.0.1:7890', AutoConfigURL: null },
    })
  })

  it('用户在加速期间开启了 VPN 全局代理 (ProxyEnable=1) 时保留新代理，仅移除自身 PAC', () => {
    const plan = computeRestoredProxySettings(
      { ProxyEnable: 1, ProxyServer: '127.0.0.1:10809', AutoConfigURL: pacUrl },
      { ProxyEnable: 0, ProxyServer: null, AutoConfigURL: null },
      pacUrl,
    )
    expect(plan).toEqual({
      shouldWrite: true,
      next: { ProxyEnable: 1, ProxyServer: '127.0.0.1:10809', AutoConfigURL: null },
    })
  })

  it('用户已将 AutoConfigURL 切换为其他工具的 PAC 时不作任何覆盖', () => {
    const current = { ProxyEnable: 0, ProxyServer: null, AutoConfigURL: 'http://127.0.0.1:9999/other.pac' }
    const plan = computeRestoredProxySettings(
      current,
      { ProxyEnable: 0, ProxyServer: null, AutoConfigURL: null },
      pacUrl,
    )
    expect(plan).toEqual({ shouldWrite: false, next: current })
  })
})
