import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  autoUpdater: {
    autoDownload: true,
    autoInstallOnAppQuit: false,
    allowDowngrade: true,
    disableDifferentialDownload: false,
    channel: undefined as string | undefined,
    on: vi.fn(),
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
  },
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '1.2.3' },
  ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => h.handlers.set(channel, handler) },
}))
vi.mock('electron-updater', () => ({ default: { autoUpdater: h.autoUpdater } }))
vi.mock('../../../src/main/core/window', () => ({ getMainWindow: () => null }))
vi.mock('../../../src/main/core/paths', () => ({ getDesktopPaths: () => ({ dataDir: '/unused' }) }))

import { initAutoUpdater, registerUpdaterIPC } from '../../../src/main/ipc/updater'

describe('正式版全量更新', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.handlers.clear()
    h.autoUpdater.channel = undefined
    h.autoUpdater.downloadUpdate.mockResolvedValue(undefined)
  })

  it('不设置自定义通道，不允许自动降级，且无签名阶段关闭发布者签名比对', async () => {
    initAutoUpdater()
    expect(h.autoUpdater.channel).toBeUndefined()
    expect(h.autoUpdater.allowDowngrade).toBe(false)
    expect(h.autoUpdater.disableDifferentialDownload).toBe(true)
    expect(h.autoUpdater.autoDownload).toBe(false)
    const verifyFn = (h.autoUpdater as unknown as { verifyUpdateCodeSignature?: () => Promise<string | null> })
      .verifyUpdateCodeSignature
    expect(typeof verifyFn).toBe('function')
    await expect(verifyFn?.()).resolves.toBeNull()
  })

  it('下载更新时明确禁用差量下载，不再提供通道 IPC', async () => {
    registerUpdaterIPC()
    const download = h.handlers.get('updater-download')
    expect(download).toBeDefined()
    await download?.()
    expect(h.autoUpdater.downloadUpdate).toHaveBeenCalledWith()
    expect(h.handlers.has('updater-get-channel')).toBe(false)
    expect(h.handlers.has('updater-set-channel')).toBe(false)
  })
})
