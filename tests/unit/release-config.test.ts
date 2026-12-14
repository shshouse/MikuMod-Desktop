import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const config = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'))

describe('桌面正式版构建配置', () => {
  it('首个正式版版本号锁定为 0.0.1，Windows 启动级别收敛为 asInvoker 并解包解压引擎', () => {
    expect(config.version).toBe('0.0.1')
    expect(config.build.win.requestedExecutionLevel).toBe('asInvoker')
    expect(config.build.asarUnpack).toEqual([
      '**/node_modules/7zip-bin/**/*',
      '**/node_modules/node-unrar-js/**/*',
    ])
  })

  it('使用不带通道的统一更新根目录', () => {
    expect(config.build.publish).toEqual([{
      provider: 'generic',
      url: 'https://cdn.mikumod.com/desktop',
      useMultipleRangeRequest: false,
    }])
  })

  it('每个操作系统只构建一个固定架构的更新包', () => {
    expect(config.build.win.target).toEqual([{ target: 'nsis', arch: ['x64'] }])
    expect(config.build.mac.target).toEqual([{ target: 'zip', arch: ['universal'] }])
    expect(config.build.linux.target).toEqual([{ target: 'AppImage', arch: ['x64'] }])
  })
})
