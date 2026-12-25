import net from 'net'
import { SUPPORTED_ACCELERATOR_DOMAINS } from './constants'

export function isValidDomainName(domain: unknown): domain is string {
  if (typeof domain !== 'string') return false
  const value = domain.trim().toLowerCase()
  if (!value || value.length > 253 || value.includes('/') || value.includes('\\') || /\s/.test(value)) return false
  const labels = value.split('.')
  if (labels.length < 2) return false
  return labels.every(label =>
    label.length > 0
    && label.length <= 63
    && /^[a-z0-9-]+$/.test(label)
    && !label.startsWith('-')
    && !label.endsWith('-')
  )
}

export function normalizeDomain(value: unknown): string | null {
  const domain = String(value || '').trim().toLowerCase()
  return isValidDomainName(domain) ? domain : null
}

export function isSupportedAcceleratorDomain(domain: string) {
  return SUPPORTED_ACCELERATOR_DOMAINS.has(domain)
}

export function isSupportedAcceleratorHost(domain: string) {
  const normalized = normalizeDomain(domain)
  if (!normalized) return false
  for (const allowed of SUPPORTED_ACCELERATOR_DOMAINS) {
    if (normalized === allowed || normalized.endsWith(`.${allowed}`)) return true
  }
  return false
}

function isPublicIPv4(ip: string) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false
  const [a, b, c] = parts
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false
  if (a === 192 && b === 168) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a === 198 && b === 51 && c === 100) return false
  if (a === 203 && b === 0 && c === 113) return false
  return true
}

export function isPublicUnicastIP(value: string) {
  const version = net.isIP(value)
  if (version === 4) return isPublicIPv4(value)
  if (version !== 6) return false

  const lower = value.toLowerCase()
  if (lower === '::' || lower === '::1') return false
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice('::ffff:'.length)
    return net.isIPv4(mapped) ? isPublicIPv4(mapped) : false
  }
  if (/^f[cd][0-9a-f]{0,2}:/i.test(lower) || /^f[cd][0-9a-f]{2}/i.test(lower)) return false
  if (/^fe[89ab][0-9a-f]:/i.test(lower)) return false
  if (lower.startsWith('ff')) return false
  if (lower.startsWith('2001:db8:') || lower.startsWith('2001:0db8:')) return false
  return true
}

export function normalizeIP(value: unknown): string | null {
  const ip = String(value || '').trim()
  return isPublicUnicastIP(ip) ? ip : null
}

export interface EnabledDomainInput {
  match_domain: string
  forward_ip?: string | null
  [key: string]: unknown
}

export interface NormalizedDomain {
  match_domain: string
  forward_ip: string | null
  [key: string]: unknown
}

export function normalizeEnabledDomains(domains: unknown): NormalizedDomain[] {
  if (!Array.isArray(domains)) return []
  const seen = new Set<string>()
  const result: NormalizedDomain[] = []
  for (const item of domains) {
    if (!item || typeof item !== 'object') continue
    const domain = normalizeDomain((item as EnabledDomainInput).match_domain)
    if (!domain || !isSupportedAcceleratorDomain(domain) || seen.has(domain)) continue
    result.push({ ...item, match_domain: domain, forward_ip: normalizeIP((item as EnabledDomainInput).forward_ip) })
    seen.add(domain)
  }
  return result
}
