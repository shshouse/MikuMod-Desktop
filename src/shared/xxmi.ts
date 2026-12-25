export const XXMI_MOD_NUMBER = '9'
export const XXMI_GAME_ID = '__xxmi__'
export const XXMI_GAME_NAME = 'XXMI'
export const XXMI_IMPORT_MARKER = '__xxmi_import__'

export const XXMI_MI_RUNTIME_NAMES = ['GIMI', 'SRMI', 'WWMI', 'ZZMI', 'EFMI', 'HIMI'] as const

export type XxmiRuntimeName = (typeof XXMI_MI_RUNTIME_NAMES)[number]

export const XXMI_MI_GAME_MAP: Record<XxmiRuntimeName, string> = {
  GIMI: 'Genshin Impact',
  SRMI: 'Honkai: Star Rail',
  WWMI: 'Wuthering Waves',
  ZZMI: 'Zenless Zone Zero',
  EFMI: 'Endfield',
  HIMI: 'Honkai Impact 3rd',
}

// 平台游戏名存在中英混排与版本后缀，按特征词模糊映射对应加载器
export function resolveMiNameByGameName(gameName: string): XxmiRuntimeName | null {
  const lower = String(gameName || '').toLowerCase()
  if (!lower) return null
  if (lower.includes('endfield') || lower.includes('终末地')) return 'EFMI'
  if (lower.includes('genshin') || lower.includes('原神')) return 'GIMI'
  if (lower.includes('star rail') || lower.includes('星穹铁道') || lower.includes('星铁')) return 'SRMI'
  if (lower.includes('wuthering') || lower.includes('鸣潮')) return 'WWMI'
  if (lower.includes('zenless') || lower.includes('绝区零')) return 'ZZMI'
  if (lower.includes('honkai impact') || lower.includes('崩坏3') || lower.includes('崩坏3rd')) return 'HIMI'
  return null
}

export function isXxmiManagedGameName(gameName: string): boolean {
  return resolveMiNameByGameName(gameName) !== null
}
