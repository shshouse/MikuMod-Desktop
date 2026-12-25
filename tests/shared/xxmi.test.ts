import { describe, expect, it } from 'vitest'
import { isXxmiManagedGameName, resolveMiNameByGameName, XXMI_MI_RUNTIME_NAMES } from '@shared/xxmi'

describe('shared xxmi runtime mapping', () => {
  it('覆盖六款 XXMI 运行时游戏的中英文名称匹配', () => {
    expect(XXMI_MI_RUNTIME_NAMES).toEqual(['GIMI', 'SRMI', 'WWMI', 'ZZMI', 'EFMI', 'HIMI'])
    expect(resolveMiNameByGameName('原神 Genshin Impact')).toBe('GIMI')
    expect(resolveMiNameByGameName('崩坏：星穹铁道 Honkai: Star Rail')).toBe('SRMI')
    expect(resolveMiNameByGameName('鸣潮 Wuthering Waves')).toBe('WWMI')
    expect(resolveMiNameByGameName('绝区零 Zenless Zone Zero')).toBe('ZZMI')
    expect(resolveMiNameByGameName('明日方舟：终末地 Endfield')).toBe('EFMI')
    expect(resolveMiNameByGameName('崩坏3rd Honkai Impact')).toBe('HIMI')
  })

  it('非 XXMI 游戏返回 null / false', () => {
    expect(resolveMiNameByGameName('荒野大镖客2')).toBeNull()
    expect(isXxmiManagedGameName('荒野大镖客2')).toBe(false)
    expect(isXxmiManagedGameName('原神')).toBe(true)
  })
})
