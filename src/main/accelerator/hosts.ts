import fs from 'fs'
import path from 'path'
import { getDesktopPaths } from '../core/paths'
import {
  HOSTS_PATH,
  HOSTS_TAG_START,
  HOSTS_TAG_END,
  LEGACY_ACCELERATOR_HOSTS_DOMAINS,
  HOSTS_SELF_HEAL_DEBOUNCE_MS,
  HOSTS_SELF_HEAL_IGNORE_MS,
  HOSTS_WATCHER_RETRY_MS,
  DNS_FLUSH_TIMEOUT_MS,
} from './constants'
import { acceleratorState } from './state'
import { normalizeDomain } from './domains'
import { escapePowerShellSingleQuotedString, runPowerShell, runProcess } from './utils'

// --- 读写与成对标记块校验 ---

export function readHostsFile() {
  try { return fs.readFileSync(HOSTS_PATH, 'utf-8') } catch { return '' }
}

function isLegacyAcceleratorHostsLine(line: string) {
  const trimmed = String(line || '').trim().toLowerCase()
  if (!trimmed || trimmed.startsWith('#')) return false
  const [ip, domain] = trimmed.split(/\s+/)
  return (ip === '127.0.0.1' || ip === '::1') && LEGACY_ACCELERATOR_HOSTS_DOMAINS.has(domain)
}

export function containsMikuModEntries(content: string) {
  return (
    content.includes(HOSTS_TAG_START) ||
    content.includes(HOSTS_TAG_END) ||
    content.split(/\r?\n/).some(isLegacyAcceleratorHostsLine)
  )
}

export function buildHostsEntries(domains: string[]) {
  const lines = [HOSTS_TAG_START]
  for (const domain of domains) lines.push(`127.0.0.1 ${domain}`)
  lines.push(HOSTS_TAG_END)
  return lines.join('\n')
}

export type StripHostsResult =
  | { ok: true; content: string }
  | { ok: false; error: string }

/**
 * 严格按成对的 START / END 标记移除 MikuMod 块。
 * 若出现未闭合的 START、孤立的 END 或嵌套 START，直接拒绝修改并返回错误，
 * 绝不吞掉标记之后的任何用户自定义 hosts 条目。
 */
export function stripMikuModHostsBlock(content: string): StripHostsResult {
  const lines = String(content || '').split(/\r?\n/)
  const result: string[] = []
  let inBlock = false

  for (const line of lines) {
    const hasStart = line.includes(HOSTS_TAG_START)
    const hasEnd = line.includes(HOSTS_TAG_END)

    if (hasStart && hasEnd) {
      return {
        ok: false,
        error: '检测到系统 hosts 中的 MikuMod 标记行损坏，为保护您的自定义条目已停止自动修改，请手动检查 hosts 文件',
      }
    }

    if (hasStart) {
      if (inBlock) {
        return {
          ok: false,
          error: '检测到系统 hosts 中存在重复未闭合的 MikuMod 起始标记，已停止自动修改以保护原有 hosts 条目',
        }
      }
      inBlock = true
      continue
    }

    if (hasEnd) {
      if (!inBlock) {
        return {
          ok: false,
          error: '检测到系统 hosts 中缺少 MikuMod 起始标记（仅存在结束标记），已停止自动修改以保护原有 hosts 条目',
        }
      }
      inBlock = false
      continue
    }

    if (inBlock || isLegacyAcceleratorHostsLine(line)) {
      continue
    }
    result.push(line)
  }

  if (inBlock) {
    return {
      ok: false,
      error: '检测到系统 hosts 中缺少 MikuMod 结束标记，为防止误删后续自定义域名已停止自动修改，请手动补全或清理标记行',
    }
  }

  return { ok: true, content: result.join('\n') }
}

function saveCleanHostsBackup(cleanContent: string) {
  try {
    const dataDir = getDesktopPaths().dataDir
    const backupPath = path.join(dataDir, 'hosts.clean.backup')
    if (!fs.existsSync(backupPath)) {
      fs.writeFileSync(backupPath, cleanContent, 'utf-8')
    }
  } catch {}
}

async function writeHostsAtomically(newContent: string, allowElevation = true): Promise<void> {
  acceleratorState.hostsIgnoreUntil = Date.now() + HOSTS_SELF_HEAL_IGNORE_MS
  const hostsDir = path.dirname(HOSTS_PATH)
  const directTmpPath = path.join(hostsDir, `hosts.mikumod.${process.pid}.tmp`)

  try {
    fs.writeFileSync(directTmpPath, newContent, 'utf-8')
    fs.renameSync(directTmpPath, HOSTS_PATH)
    runProcess('ipconfig', ['/flushdns'], DNS_FLUSH_TIMEOUT_MS).catch(() => {})
    return
  } catch (err: any) {
    try { if (fs.existsSync(directTmpPath)) fs.unlinkSync(directTmpPath) } catch {}
    const isPermErr = err && (err.code === 'EACCES' || err.code === 'EPERM')
    if (!isPermErr || !allowElevation || process.platform !== 'win32') {
      throw err
    }
  }

  // asInvoker 普通权限回退至 hosts 模式时按需申请一次 UAC 提权原子替换
  const stagingPath = path.join(getDesktopPaths().dataDir, `hosts.staging.${process.pid}.tmp`)
  fs.writeFileSync(stagingPath, newContent, 'utf-8')
  const escapedStaging = escapePowerShellSingleQuotedString(stagingPath)
  const escapedTargetTmp = escapePowerShellSingleQuotedString(directTmpPath)
  const escapedHosts = escapePowerShellSingleQuotedString(HOSTS_PATH)
  const innerCmd = `Copy-Item -LiteralPath '${escapedStaging}' -Destination '${escapedTargetTmp}' -Force -ErrorAction Stop; Move-Item -LiteralPath '${escapedTargetTmp}' -Destination '${escapedHosts}' -Force -ErrorAction Stop; ipconfig /flushdns | Out-Null`
  const escapedInner = escapePowerShellSingleQuotedString(innerCmd)
  const elevateScript = `
$p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '${escapedInner}')
if ($null -eq $p -or $p.ExitCode -ne 0) {
  throw "管理员权限写入 hosts 失败或被取消 (ExitCode=$($p.ExitCode))"
}
`
  try {
    await runPowerShell(elevateScript)
  } finally {
    try { if (fs.existsSync(stagingPath)) fs.unlinkSync(stagingPath) } catch {}
  }
}

// --- 公共 API ---

export async function applyHostsProxy(domainList: string[], options: { allowElevation?: boolean } = {}) {
  const cleanDomains = domainList.map(normalizeDomain).filter(Boolean) as string[]
  if (cleanDomains.length === 0) return { success: false, error: '没有可用的加速域名' }

  const currentContent = readHostsFile()
  const stripped = stripMikuModHostsBlock(currentContent)
  if (!stripped.ok) {
    return { success: false, error: stripped.error }
  }
  saveCleanHostsBackup(stripped.content)

  const newEntries = buildHostsEntries(cleanDomains)
  const trimmedBase = stripped.content.trimEnd()
  const newContent = (trimmedBase ? `${trimmedBase}\n\n` : '') + `${newEntries}\n`

  try {
    await writeHostsAtomically(newContent, options.allowElevation !== false)
    return { success: true }
  } catch (e: any) {
    return { success: false, error: e.message || '写入 hosts 失败' }
  }
}

export async function removeHosts(options: { allowElevation?: boolean } = {}) {
  const currentContent = readHostsFile()
  if (!containsMikuModEntries(currentContent)) return { success: true }

  const stripped = stripMikuModHostsBlock(currentContent)
  if (!stripped.ok) {
    return { success: false, error: stripped.error }
  }

  try {
    await writeHostsAtomically(`${stripped.content.trimEnd()}\n`, options.allowElevation !== false)
    return { success: true }
  } catch (e: any) {
    return { success: false, error: e.message || '清理 hosts 失败' }
  }
}

function hasExpectedHostsEntries(content: string, domainList: string[]) {
  const cleanDomains = domainList.map(normalizeDomain).filter(Boolean) as string[]
  if (cleanDomains.length === 0) return false
  return String(content || '').includes(buildHostsEntries(cleanDomains))
}

// --- 自修复 watcher ---

function clearHostsWatchTimer() {
  if (acceleratorState.hostsWatchTimer) {
    clearTimeout(acceleratorState.hostsWatchTimer)
    acceleratorState.hostsWatchTimer = null
  }
}

function clearHostsWatcherRetryTimer() {
  if (acceleratorState.hostsWatcherRetryTimer) {
    clearTimeout(acceleratorState.hostsWatcherRetryTimer)
    acceleratorState.hostsWatcherRetryTimer = null
  }
}

function scheduleHostsWatcherRestart() {
  clearHostsWatcherRetryTimer()
  if (!acceleratorState.running) return
  acceleratorState.hostsWatcherRetryTimer = setTimeout(() => {
    acceleratorState.hostsWatcherRetryTimer = null
    if (acceleratorState.running && !acceleratorState.hostsWatcher) {
      startHostsSelfHealWatcher()
    }
  }, HOSTS_WATCHER_RETRY_MS)
}

function scheduleHostsSelfHealCheck(delayMs = HOSTS_SELF_HEAL_DEBOUNCE_MS) {
  if (!acceleratorState.running || acceleratorState.hostsSelfHealPaused || !acceleratorState.hostsWatcher) return
  clearHostsWatchTimer()
  acceleratorState.hostsWatchTimer = setTimeout(() => {
    acceleratorState.hostsWatchTimer = null
    void healHostsIfNeeded()
  }, delayMs)
}

async function healHostsIfNeeded() {
  if (!acceleratorState.running || acceleratorState.hostsSelfHealPaused) return
  if (acceleratorState.activeDomains.length === 0) return

  const remainingIgnoreMs = acceleratorState.hostsIgnoreUntil - Date.now()
  if (remainingIgnoreMs > 0) {
    scheduleHostsSelfHealCheck(Math.max(remainingIgnoreMs, HOSTS_SELF_HEAL_DEBOUNCE_MS))
    return
  }

  const content = readHostsFile()
  if (hasExpectedHostsEntries(content, acceleratorState.activeDomains)) return

  // 后台自修复不主动反复弹 UAC，避免打断游戏全屏焦点
  const result = await applyHostsProxy(acceleratorState.activeDomains, { allowElevation: false })
  if (!result.success) {
    console.error(`[Accelerator] Hosts self-heal skipped: ${result.error}`)
    return
  }
  console.log('[Accelerator] Hosts entries were restored after external changes')
}

function startHostsSelfHealWatcher() {
  clearHostsWatcherRetryTimer()
  if (acceleratorState.hostsWatcher) return

  const hostsDir = path.dirname(HOSTS_PATH)
  const hostsFileName = path.basename(HOSTS_PATH).toLowerCase()

  try {
    const watcher = fs.watch(hostsDir, { persistent: false }, (_eventType, filename) => {
      if (filename && String(filename).toLowerCase() !== hostsFileName) return
      scheduleHostsSelfHealCheck()
    })

    watcher.on('error', (err) => {
      console.error(`[Accelerator] Hosts watcher error: ${err.message}`)
      clearHostsWatchTimer()
      if (acceleratorState.hostsWatcher) {
        try { acceleratorState.hostsWatcher.close() } catch {}
        acceleratorState.hostsWatcher = null
      }
      scheduleHostsWatcherRestart()
    })

    acceleratorState.hostsWatcher = watcher
  } catch (err: any) {
    console.error(`[Accelerator] Failed to start hosts watcher: ${err.message}`)
    scheduleHostsWatcherRestart()
  }
}

export function startHostsSelfHeal(domainList: string[]) {
  acceleratorState.activeDomains = domainList.map(normalizeDomain).filter(Boolean) as string[]
  acceleratorState.hostsSelfHealPaused = false
  startHostsSelfHealWatcher()
}

export function stopHostsSelfHeal() {
  clearHostsWatchTimer()
  clearHostsWatcherRetryTimer()
  if (acceleratorState.hostsWatcher) {
    try { acceleratorState.hostsWatcher.close() } catch {}
    acceleratorState.hostsWatcher = null
  }
  acceleratorState.hostsIgnoreUntil = 0
  acceleratorState.hostsSelfHealPaused = false
  acceleratorState.activeDomains = []
}
