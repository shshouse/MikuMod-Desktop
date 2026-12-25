import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_DIR = path.resolve(process.cwd(), 'src')
const TESTS_DIR = path.resolve(process.cwd(), 'tests')
const CODE_EXTS = new Set(['.ts', '.tsx'])

function walkFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...walkFiles(full))
    } else if (CODE_EXTS.has(path.extname(entry.name)) && !entry.name.endsWith('.d.ts')) {
      results.push(full.replace(/\\/g, '/'))
    }
  }
  return results
}

function tryResolve(candidate: string): string | null {
  const norm = candidate.replace(/\\/g, '/')
  if (fs.existsSync(norm) && fs.statSync(norm).isFile()) return norm
  for (const ext of ['.ts', '.tsx']) {
    if (fs.existsSync(norm + ext) && fs.statSync(norm + ext).isFile()) return norm + ext
  }
  if (fs.existsSync(norm) && fs.statSync(norm).isDirectory()) {
    for (const ext of ['.ts', '.tsx']) {
      const idx = `${norm}/index${ext}`
      if (fs.existsSync(idx) && fs.statSync(idx).isFile()) return idx
    }
  }
  return null
}

function resolveInternalImport(spec: string, fromFile: string): string | null {
  if (spec.startsWith('.')) {
    return tryResolve(path.resolve(path.dirname(fromFile), spec))
  }
  if (spec.startsWith('@/')) {
    return tryResolve(path.join(SRC_DIR, 'renderer', spec.slice(2)))
  }
  if (spec.startsWith('@shared/')) {
    return tryResolve(path.join(SRC_DIR, 'shared', spec.slice('@shared/'.length)))
  }
  if (spec.startsWith('@main/')) {
    return tryResolve(path.join(SRC_DIR, 'main', spec.slice('@main/'.length)))
  }
  return null
}

function parseRuntimeImports(content: string): string[] {
  const specs: string[] = []
  const stripped = content
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
  const re = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(stripped)) !== null) {
    const isTypeOnly = /^(?:import|export)\s+type\b/.test(match[0].trim())
    if (!isTypeOnly) {
      specs.push(match[1] || match[2])
    }
  }
  return specs
}

function findCycles(adj: Map<string, Set<string>>): string[][] {
  const visited = new Set<string>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const cycles: string[][] = []
  const seen = new Set<string>()

  function dfs(u: string) {
    visited.add(u)
    stack.push(u)
    onStack.add(u)
    for (const v of adj.get(u) ?? []) {
      if (!onStack.has(v)) {
        if (!visited.has(v)) dfs(v)
      } else {
        const idx = stack.indexOf(v)
        const cycle = stack.slice(idx)
        const minNode = [...cycle].sort()[0]!
        const minIdx = cycle.indexOf(minNode)
        const rotated = [...cycle.slice(minIdx), ...cycle.slice(0, minIdx)]
        const key = rotated.join(' -> ')
        if (!seen.has(key)) {
          seen.add(key)
          cycles.push([...rotated, rotated[0]!])
        }
      }
    }
    stack.pop()
    onStack.delete(u)
  }

  for (const node of adj.keys()) {
    if (!visited.has(node)) dfs(node)
  }
  return cycles
}

function moduleGroup(relFromSrc: string): string {
  const parts = relFromSrc.split('/')
  if (parts[0] === 'main') return `main/${parts[1] || 'entry'}`
  if (parts[0] === 'renderer') return `renderer/${parts[1] || 'entry'}`
  return parts[0] || 'root'
}

describe('MikuMod-Desktop 架构守卫', () => {
  const allSourceFiles = walkFiles(SRC_DIR)
  const srcPrefix = `${SRC_DIR.replace(/\\/g, '/')}/`
  const toRel = (f: string) => f.replace(srcPrefix, '')

  it('src 顶层严格保持 main / preload / renderer / shared 四端分层，且 shared 保持跨进程纯净', () => {
    const topDirs = fs
      .readdirSync(SRC_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
    expect(topDirs).toEqual(['main', 'preload', 'renderer', 'shared'])

    const sharedForbidden = [
      /from\s+['"]electron['"]/,
      /from\s+['"]node:/,
      /from\s+['"]path['"]/,
      /from\s+['"]fs['"]/,
      /from\s+['"]react['"]/,
      /from\s+['"]@main\//,
      /from\s+['"]@\//,
    ]
    const sharedFiles = walkFiles(path.join(SRC_DIR, 'shared'))
    expect(sharedFiles.length).toBeGreaterThan(0)
    for (const file of sharedFiles) {
      const content = fs.readFileSync(file, 'utf8')
      for (const pattern of sharedForbidden) {
        expect(content, `${toRel(file)} 命中了禁用依赖 ${pattern}`).not.toMatch(pattern)
      }
    }
  })

  it('主进程入口 index.ts 仅负责生命周期编排，所有 IPC handler 按领域共置到独立模块', () => {
    const mainEntry = fs.readFileSync(path.join(SRC_DIR, 'main', 'index.ts'), 'utf8')
    expect(mainEntry).not.toMatch(/\bipcMain\.(?:handle|on)\b/)
  })

  it('tests 目录按 src 领域镜像分类，禁止退回扁平 tests/unit 杂物桶', () => {
    const testTopDirs = fs
      .readdirSync(TESTS_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
    expect(testTopDirs).not.toContain('unit')
    for (const dir of testTopDirs) {
      expect(['architecture', 'main', 'preload', 'renderer', 'shared']).toContain(dir)
    }
  })

  it('不存在运行时文件级与模块级循环依赖', () => {
    const fileAdj = new Map<string, Set<string>>()
    const modAdj = new Map<string, Set<string>>()

    for (const file of allSourceFiles) {
      fileAdj.set(file, new Set())
      const mod = moduleGroup(toRel(file))
      if (!modAdj.has(mod)) modAdj.set(mod, new Set())
    }

    for (const file of allSourceFiles) {
      const content = fs.readFileSync(file, 'utf8')
      const fromMod = moduleGroup(toRel(file))
      for (const spec of parseRuntimeImports(content)) {
        if (!spec.startsWith('.') && !spec.startsWith('@/') && !spec.startsWith('@shared/') && !spec.startsWith('@main/')) {
          continue
        }
        const target = resolveInternalImport(spec, file)
        if (!target || !fileAdj.has(target) || target === file) continue
        fileAdj.get(file)!.add(target)
        const toMod = moduleGroup(toRel(target))
        if (fromMod !== toMod) {
          modAdj.get(fromMod)!.add(toMod)
        }
      }
    }

    const fileCycles = findCycles(fileAdj).map((c) => c.map(toRel).join(' -> '))
    const modCycles = findCycles(modAdj).map((c) => c.join(' -> '))

    expect(fileCycles).toEqual([])
    expect(modCycles).toEqual([])
  })

  it('main 与 renderer 下禁止产生单文件空壳叶子目录', () => {
    const singleFileLeafDirs: string[] = []

    function checkDir(dir: string) {
      const entries = fs.readdirSync(dir, { withFileTypes: true })
      const subDirs = entries.filter((e) => e.isDirectory())
      const files = entries.filter((e) => e.isFile())
      if (subDirs.length === 0 && files.length <= 1) {
        singleFileLeafDirs.push(dir.replace(/\\/g, '/').replace(srcPrefix, ''))
      }
      for (const sub of subDirs) {
        checkDir(path.join(dir, sub.name))
      }
    }

    for (const root of ['main', 'renderer']) {
      for (const entry of fs.readdirSync(path.join(SRC_DIR, root), { withFileTypes: true })) {
        if (entry.isDirectory()) {
          checkDir(path.join(SRC_DIR, root, entry.name))
        }
      }
    }

    expect(singleFileLeafDirs).toEqual([])
  })

  it('renderer 禁止使用隐式 DOM CustomEvent 总线，且页面与组件禁止越层直连 supabase', () => {
    const customEventViolations: string[] = []
    const supabaseViolations: string[] = []

    for (const file of walkFiles(path.join(SRC_DIR, 'renderer'))) {
      const rel = toRel(file)
      const content = fs.readFileSync(file, 'utf8')
      if (/\bnew\s+CustomEvent\b|\bwindow\.dispatchEvent\b/.test(content)) {
        customEventViolations.push(rel)
      }

      if (rel.startsWith('renderer/pages/') || rel.startsWith('renderer/components/')) {
        for (const spec of parseRuntimeImports(content)) {
          const target = resolveInternalImport(spec, file)
          if (target && toRel(target) === 'renderer/lib/supabase.ts') {
            supabaseViolations.push(`${rel} -> renderer/lib/supabase.ts`)
          }
        }
      }
    }

    expect(customEventViolations).toEqual([])
    expect(supabaseViolations).toEqual([])
  })

  it('IPC 通道注册与调用必须通过 IpcChannels 常量，禁止硬编码字符串字面量', () => {
    const hardcodedIpc: string[] = []
    const ipcCallLiteral = /\b(?:ipcMain\.(?:handle|on)|ipcRenderer\.(?:invoke|on))\(\s*['"`]/

    for (const file of allSourceFiles) {
      const content = fs.readFileSync(file, 'utf8')
      if (ipcCallLiteral.test(content)) {
        hardcodedIpc.push(toRel(file))
      }
    }

    expect(hardcodedIpc).toEqual([])
  })
})
