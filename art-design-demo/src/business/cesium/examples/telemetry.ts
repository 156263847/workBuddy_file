/**
 * 示例访问与健康埋点（P3）
 * ------------------------------------------------------------------
 * 数据保存在 localStorage，刷新不丢；只做本地演示统计，不上传。
 */
export interface VisitRecord {
  count: number
  lastAt: string
}

export interface HealthRecord {
  status: 'ok' | 'error'
  message: string
  at: string
}

const VISITS_KEY = 'cesium-examples-visits-v1'
const HEALTH_KEY = 'cesium-examples-health-v1'

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function recordVisit(slug: string): void {
  const all = read<Record<string, VisitRecord>>(VISITS_KEY, {})
  const previous = all[slug]
  all[slug] = { count: (previous?.count ?? 0) + 1, lastAt: new Date().toISOString() }
  localStorage.setItem(VISITS_KEY, JSON.stringify(all))
}

export function getVisits(): Record<string, VisitRecord> {
  return read<Record<string, VisitRecord>>(VISITS_KEY, {})
}

export function resetVisits(): void {
  localStorage.removeItem(VISITS_KEY)
}

export function recordHealth(slug: string, status: HealthRecord['status'], message = ''): void {
  const all = read<Record<string, HealthRecord>>(HEALTH_KEY, {})
  all[slug] = { status, message, at: new Date().toISOString() }
  localStorage.setItem(HEALTH_KEY, JSON.stringify(all))
}

export function getHealth(): Record<string, HealthRecord> {
  return read<Record<string, HealthRecord>>(HEALTH_KEY, {})
}

export function clearHealth(): void {
  localStorage.removeItem(HEALTH_KEY)
}
