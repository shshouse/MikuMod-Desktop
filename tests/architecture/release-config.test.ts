import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '',
    setPath: () => undefined,
  },
}))

import { buildDesktopPaths } from '../../src/main/core/paths'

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

  it('打包白名单只允许包含 out/main 与 out/preload，防止混入本地运行目录', () => {
    expect(config.build.files).toEqual([
      'dist/**/*',
      'out/main/**/*',
      'out/preload/**/*',
      'public/**/*',
    ])
    expect(config.build.files).not.toContain('out/**/*')
  })

  it('开发态运行目录全部隔离在 userData 下，不污染源码仓或 out 构建目录', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mikumod-paths-'))
    try {
      const userData = path.join(tmpRoot, 'user-data')
      const exePath = path.join(tmpRoot, 'install-dir', 'MikuMod.exe')
      const devPaths = buildDesktopPaths({
        isPackaged: false,
        getPath: (name) => (name === 'userData' ? userData : exePath),
      })
      expect(devPaths.dataDir).toBe(userData)
      expect(devPaths.modsDir).toBe(path.join(userData, 'mods'))
      expect(devPaths.backupsDir).toBe(path.join(userData, 'backups'))
      expect(devPaths.frameworksDir).toBe(path.join(userData, 'frameworks'))
      expect(fs.existsSync(path.join(devPaths.appDir, 'out', 'data'))).toBe(false)
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('使用不带通道的统一更新根目录', () => {
    expect(config.build.publish).toEqual([
      {
        provider: 'generic',
        url: 'https://cdn.mikumod.com/desktop',
        useMultipleRangeRequest: false,
      },
    ])
  })

  it('每个操作系统只构建一个固定架构的更新包', () => {
    expect(config.build.win.target).toEqual([{ target: 'nsis', arch: ['x64'] }])
    expect(config.build.mac.target).toEqual([{ target: 'zip', arch: ['universal'] }])
    expect(config.build.linux.target).toEqual([{ target: 'AppImage', arch: ['x64'] }])
  })
})
