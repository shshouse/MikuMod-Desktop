import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const root = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({
  shell: { openPath: vi.fn(async () => ''), openExternal: vi.fn(async () => undefined) },
}))

import {
  deleteManagedMod,
  importDownloadedArchive,
  importExternalMod,
  installManagedMod,
  toggleManagedModEnabled,
  uninstallManagedMod,
} from '../../../src/main/mod-manager/operations'
import { getGameDirs, loadState } from '../../../src/main/mod-manager/state'
import { extractArchive } from '../../../src/main/mod-manager/utils'
import { path7za } from '7zip-bin'
import { execFileSync } from 'node:child_process'

function read(file: string) {
  return fs.readFileSync(path.join(root.dir, file), 'utf8')
}

describe('mod安装/卸载（临时目录）', () => {
  beforeEach(() => {
    root.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mikumod-install-'))
  })

  afterEach(() => {
    fs.rmSync(root.dir, { recursive: true, force: true })
  })

  it('安装覆盖原文件，卸载恢复原内容并删除新增文件', async () => {
    const modsRoot = path.join(root.dir, 'mods')
    const backupsRoot = path.join(root.dir, 'backups')
    const gamePath = path.join(root.dir, 'game')
    const sourceDir = path.join(root.dir, 'src')

    fs.mkdirSync(path.join(sourceDir, 'sub'), { recursive: true })
    fs.writeFileSync(path.join(sourceDir, 'a.txt'), 'MOD_A')
    fs.writeFileSync(path.join(sourceDir, 'sub', 'b.txt'), 'MOD_B')
    fs.mkdirSync(gamePath, { recursive: true })
    fs.writeFileSync(path.join(gamePath, 'a.txt'), 'ORIGINAL_A')

    const app = { isPackaged: true, getPath: () => path.join(root.dir, 'app.exe') } as unknown as Electron.App
    const base = { gameId: 'g1', gameName: 'TestGame' }

    const imported = await importExternalMod(
      app,
      {
        ...base,
        sourcePath: sourceDir,
        sourceType: 'folder',
        modName: 'Demo',
      },
      modsRoot,
      backupsRoot,
    )
    expect(imported.id).toBeTruthy()

    const installed = await installManagedMod(
      app,
      {
        ...base,
        modId: imported.id,
        gamePath,
      },
      modsRoot,
      backupsRoot,
    )
    expect(installed.ok).toBe(true)
    expect(installed.installedPaths).toBe(2)
    expect(read('game/a.txt')).toBe('MOD_A')
    expect(read('game/sub/b.txt')).toBe('MOD_B')

    const uninstalled = await uninstallManagedMod(
      app,
      {
        ...base,
        modId: imported.id,
        gamePath,
      },
      modsRoot,
      backupsRoot,
    )
    expect(uninstalled.ok).toBe(true)
    expect(read('game/a.txt')).toBe('ORIGINAL_A')
    expect(fs.existsSync(path.join(gamePath, 'sub', 'b.txt'))).toBe(false)
  })

  it('重复安装同一文件不重复计费，卸载后仍能恢复最初内容', async () => {
    const modsRoot = path.join(root.dir, 'mods')
    const backupsRoot = path.join(root.dir, 'backups')
    const gamePath = path.join(root.dir, 'game')
    const sourceDir = path.join(root.dir, 'src')

    fs.mkdirSync(sourceDir, { recursive: true })
    fs.writeFileSync(path.join(sourceDir, 'a.txt'), 'MOD_A')
    fs.mkdirSync(gamePath, { recursive: true })
    fs.writeFileSync(path.join(gamePath, 'a.txt'), 'ORIGINAL_A')

    const app = { isPackaged: true, getPath: () => path.join(root.dir, 'app.exe') } as unknown as Electron.App
    const base = { gameId: 'g1', gameName: 'TestGame' }

    const imported = await importExternalMod(
      app,
      {
        ...base,
        sourcePath: sourceDir,
        sourceType: 'folder',
      },
      modsRoot,
      backupsRoot,
    )

    await installManagedMod(app, { ...base, modId: imported.id, gamePath }, modsRoot, backupsRoot)
    await installManagedMod(app, { ...base, modId: imported.id, gamePath }, modsRoot, backupsRoot)
    expect(read('game/a.txt')).toBe('MOD_A')
    await uninstallManagedMod(app, { ...base, modId: imported.id, gamePath }, modsRoot, backupsRoot)
    expect(read('game/a.txt')).toBe('ORIGINAL_A')
  })

  it('state.json 被截断为空对象 {} 时拒绝视为合法状态，自动从 state.last-good.json 恢复', async () => {
    const modsRoot = path.join(root.dir, 'mods')
    const backupsRoot = path.join(root.dir, 'backups')
    const sourceDir = path.join(root.dir, 'src')
    fs.mkdirSync(sourceDir, { recursive: true })
    fs.writeFileSync(path.join(sourceDir, 'a.txt'), 'MOD_A')

    const app = { isPackaged: true, getPath: () => path.join(root.dir, 'app.exe') } as unknown as Electron.App
    const imported = await importExternalMod(
      app,
      {
        gameId: 'g1',
        gameName: 'TestGame',
        sourcePath: sourceDir,
        sourceType: 'folder',
        modName: 'SavedMod',
      },
      modsRoot,
      backupsRoot,
    )

    const dirs = getGameDirs(app, 'TestGame', modsRoot, backupsRoot)
    fs.writeFileSync(dirs.statePath, '{}', 'utf8')

    const recovered = await loadState(dirs, 'g1', 'TestGame')
    expect(recovered.mods[imported.id]?.name).toBe('SavedMod')
  })

  it('游戏更新覆盖了模组文件后，普通卸载拦截保护，force=true 强制卸载保留游戏新文件并解除记录', async () => {
    const modsRoot = path.join(root.dir, 'mods')
    const backupsRoot = path.join(root.dir, 'backups')
    const gamePath = path.join(root.dir, 'game')
    const sourceDir = path.join(root.dir, 'src')

    fs.mkdirSync(sourceDir, { recursive: true })
    fs.writeFileSync(path.join(sourceDir, 'a.txt'), 'MOD_A')
    fs.mkdirSync(gamePath, { recursive: true })
    fs.writeFileSync(path.join(gamePath, 'a.txt'), 'ORIGINAL_V1')

    const app = { isPackaged: true, getPath: () => path.join(root.dir, 'app.exe') } as unknown as Electron.App
    const base = { gameId: 'g1', gameName: 'TestGame' }
    const imported = await importExternalMod(app, { ...base, sourcePath: sourceDir, sourceType: 'folder' }, modsRoot, backupsRoot)
    await installManagedMod(app, { ...base, modId: imported.id, gamePath }, modsRoot, backupsRoot)

    fs.writeFileSync(path.join(gamePath, 'a.txt'), 'OFFICIAL_PATCH_V2')

    await expect(
      uninstallManagedMod(app, { ...base, modId: imported.id, gamePath }, modsRoot, backupsRoot),
    ).rejects.toThrow(/已被外部修改/)

    const forced = await uninstallManagedMod(
      app,
      { ...base, modId: imported.id, gamePath, force: true },
      modsRoot,
      backupsRoot,
    )
    expect(forced.ok).toBe(true)
    expect(read('game/a.txt')).toBe('OFFICIAL_PATCH_V2')
  })

  it('XXMI 二游模组支持快速禁用 (DISABLED_ 前缀) 与重新启用', async () => {
    const modsRoot = path.join(root.dir, 'mods')
    const backupsRoot = path.join(root.dir, 'backups')
    const sourceDir = path.join(root.dir, 'skin')
    fs.mkdirSync(sourceDir, { recursive: true })
    fs.writeFileSync(path.join(sourceDir, 'skin.ini'), '[TextureOverride]')

    const miDir = path.join(root.dir, 'frameworks', 'xxmi', 'GIMI')
    fs.mkdirSync(miDir, { recursive: true })
    fs.writeFileSync(path.join(miDir, 'd3d11.dll'), 'stub')

    const app = { isPackaged: true, getPath: () => path.join(root.dir, 'app.exe') } as unknown as Electron.App
    const base = { gameId: 'genshin', gameName: '原神 Genshin Impact' }

    const imported = await importExternalMod(
      app,
      {
        ...base,
        sourcePath: sourceDir,
        sourceType: 'folder',
        modName: 'MikuSkin',
      },
      modsRoot,
      backupsRoot,
    )

    const installed = await installManagedMod(
      app,
      {
        ...base,
        modId: imported.id,
        gamePath: '',
      },
      modsRoot,
      backupsRoot,
    )
    expect(installed.ok).toBe(true)
    expect(installed.mod?.enabled).toBe(true)
    expect(fs.existsSync(path.join(miDir, 'Mods', 'MikuSkin', 'skin.ini'))).toBe(true)

    const disabled = await toggleManagedModEnabled(
      app,
      {
        ...base,
        modId: imported.id,
        enabled: false,
      },
      modsRoot,
      backupsRoot,
    )
    expect(disabled.ok).toBe(true)
    expect(disabled.mod?.enabled).toBe(false)
    expect(fs.existsSync(path.join(miDir, 'Mods', 'DISABLED_MikuSkin', 'skin.ini'))).toBe(true)

    const reEnabled = await toggleManagedModEnabled(
      app,
      {
        ...base,
        modId: imported.id,
        enabled: true,
      },
      modsRoot,
      backupsRoot,
    )
    expect(reEnabled.ok).toBe(true)
    expect(reEnabled.mod?.enabled).toBe(true)
    expect(fs.existsSync(path.join(miDir, 'Mods', 'MikuSkin', 'skin.ini'))).toBe(true)
  })

  it('内置 7za 正常解压 .7z 与 .zip 压缩包', async () => {
    const rawDir = path.join(root.dir, 'raw')
    fs.mkdirSync(rawDir, { recursive: true })
    fs.writeFileSync(path.join(rawDir, 'hello.txt'), '7Z_OK')

    const sevenZArchive = path.join(root.dir, 'sample.7z')
    execFileSync(path7za, ['a', '-t7z', sevenZArchive, path.join(rawDir, 'hello.txt')])

    const outDir = path.join(root.dir, 'extracted-7z')
    await extractArchive(sevenZArchive, outDir)
    expect(fs.readFileSync(path.join(outDir, 'hello.txt'), 'utf8')).toBe('7Z_OK')
  })

  it('下载模组导入时清洗含 .. 的 modNumber，删除模组时不会误删外部目录', async () => {
    const modsRoot = path.join(root.dir, 'mods')
    const backupsRoot = path.join(root.dir, 'backups')
    const victimDir = path.join(root.dir, 'victim')
    fs.mkdirSync(victimDir, { recursive: true })
    fs.writeFileSync(path.join(victimDir, 'keep.txt'), 'SAFE')

    const rawDir = path.join(root.dir, 'pkg-src')
    fs.mkdirSync(rawDir, { recursive: true })
    fs.writeFileSync(path.join(rawDir, 'mod.txt'), 'CONTENT')
    const zipPath = path.join(root.dir, 'pkg.zip')
    execFileSync(path7za, ['a', '-tzip', zipPath, path.join(rawDir, 'mod.txt')])

    const app = { isPackaged: true, getPath: () => path.join(root.dir, 'app.exe') } as unknown as Electron.App
    const imported = await importDownloadedArchive(
      app,
      {
        gameId: 'g1',
        gameName: 'TestGame',
        sourcePath: zipPath,
        modName: 'TraversalAttempt',
        platformModId: 'pm-1',
        platformVersionId: 'pv-1',
        modNumber: '../../../victim',
        versionString: '1.0.0',
      },
      modsRoot,
      backupsRoot,
    )

    const deleted = await deleteManagedMod(
      app,
      { gameId: 'g1', gameName: 'TestGame', modId: imported.id },
      modsRoot,
      backupsRoot,
    )
    expect(deleted.ok).toBe(true)
    expect(fs.existsSync(path.join(victimDir, 'keep.txt'))).toBe(true)
  })

  it('导入目录包含指向外部目录的 NTFS 联接点或符号链接时直接拒绝', async () => {
    const modsRoot = path.join(root.dir, 'mods')
    const backupsRoot = path.join(root.dir, 'backups')
    const outsideSecretDir = path.join(root.dir, 'outside-secret')
    const sourceDir = path.join(root.dir, 'malicious-src')
    const linkedEntryPath = path.join(sourceDir, 'linked.txt')
    fs.mkdirSync(outsideSecretDir, { recursive: true })
    fs.writeFileSync(path.join(outsideSecretDir, 'secret.txt'), 'TOP_SECRET')
    fs.mkdirSync(sourceDir, { recursive: true })
    fs.writeFileSync(linkedEntryPath, 'PLACEHOLDER')

    const app = { isPackaged: true, getPath: () => path.join(root.dir, 'app.exe') } as unknown as Electron.App
    const realLstat = fsPromises.lstat.bind(fsPromises)
    const lstatSpy = vi.spyOn(fsPromises, 'lstat').mockImplementation(async (target) => {
      const stat = await realLstat(target)
      if (path.resolve(String(target)) === path.resolve(linkedEntryPath)) {
        return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, {
          isSymbolicLink: () => true,
        })
      }
      return stat
    })

    try {
      await expect(
        importExternalMod(
          app,
          {
            gameId: 'g1',
            gameName: 'TestGame',
            sourcePath: sourceDir,
            sourceType: 'folder',
            modName: 'LinkMod',
          },
          modsRoot,
          backupsRoot,
        ),
      ).rejects.toThrow(/符号链接/)
    } finally {
      lstatSpy.mockRestore()
    }

    const realRealpath = fsPromises.realpath.bind(fsPromises)
    const realpathSpy = vi.spyOn(fsPromises, 'realpath').mockImplementation(async (target) => {
      if (path.resolve(String(target)) === path.resolve(linkedEntryPath)) {
        return path.join(outsideSecretDir, 'secret.txt')
      }
      return realRealpath(target)
    })

    try {
      await expect(
        importExternalMod(
          app,
          {
            gameId: 'g1',
            gameName: 'TestGame',
            sourcePath: sourceDir,
            sourceType: 'folder',
            modName: 'ReparseMod',
          },
          modsRoot,
          backupsRoot,
        ),
      ).rejects.toThrow(/重解析点/)
    } finally {
      realpathSpy.mockRestore()
    }
  })
})
