import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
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

import { HOSTS_TAG_END, HOSTS_TAG_START } from '../../../src/main/accelerator/constants'
import { isPublicUnicastIP, isSupportedAcceleratorHost, normalizeIP } from '../../../src/main/accelerator/domains'
import { isAcceleratedDomain } from '../../../src/main/accelerator/forward'
import { stripMikuModHostsBlock } from '../../../src/main/accelerator/hosts'
import { acceleratorState } from '../../../src/main/accelerator/state'
import { computeRestoredProxySettings } from '../../../src/main/accelerator/system-proxy'

describe('hosts 成对标记块校验与保护', () => {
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

describe('系统代理恢复非破坏性保护', () => {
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

describe('加速器域名白名单与公网单播 IP 校验', () => {
  it('拒绝回环、内网、链路本地与多播 IP，仅放行公网单播 IP', () => {
    for (const blocked of [
      '127.0.0.1',
      '0.0.0.0',
      '10.0.0.8',
      '100.64.1.1',
      '169.254.169.254',
      '172.16.5.4',
      '192.168.1.1',
      '224.0.0.1',
      '::1',
      '::',
      '::ffff:127.0.0.1',
      '::ffff:192.168.0.1',
      'fe80::1',
      'fc00::1',
    ]) {
      expect(isPublicUnicastIP(blocked), blocked).toBe(false)
      expect(normalizeIP(blocked), blocked).toBeNull()
    }

    expect(normalizeIP('23.45.67.89')).toBe('23.45.67.89')
    expect(normalizeIP('2606:4700::6810:85e5')).toBe('2606:4700::6810:85e5')
  })

  it('严格限制受支持加速域名及其子域，防止非白名单域名进入代理与证书签发', () => {
    expect(isSupportedAcceleratorHost('steamcommunity.com')).toBe(true)
    expect(isSupportedAcceleratorHost('sub.steamcommunity.com')).toBe(true)
    expect(isSupportedAcceleratorHost('mikumod.com')).toBe(false)
    expect(isSupportedAcceleratorHost('evil.example')).toBe(false)

    acceleratorState.activeDomains = []
    acceleratorState.resolved = {
      'steamcommunity.com': '23.45.67.89',
      'mikumod.com': '23.45.67.89',
    }
    expect(isAcceleratedDomain('steamcommunity.com')).toBe(true)
    expect(isAcceleratedDomain('mikumod.com')).toBe(false)
    acceleratorState.resolved = {}
  })
})
