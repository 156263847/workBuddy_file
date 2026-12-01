/**
 * 从 src/examples/legacy/ 生成源码库目录（src/examples/legacyCatalog.ts）。
 * 用法：node scripts/generate-legacy-catalog.mjs
 * 源码来自 wmcs-com 的 playground 示例，属于只读存档；这里只提取元数据，不修改源码。
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const legacyDir = path.resolve(here, '../src/examples/legacy')
const outFile = path.resolve(here, '../src/examples/legacyCatalog.ts')

const categories = [
  { slug: 'component', title: '基础组件', description: '@wmcs/component 相关示例' },
  { slug: 'chart', title: '数据图表', description: '@wmcs/chart 相关示例' },
  { slug: 'cesium', title: '三维地图', description: '@wmcs/cesium 相关示例' }
]

const knownPackages = [
  '@wmcs/cesium',
  '@wmcs/chart',
  '@wmcs/component',
  'cesium',
  'vue',
  'vue-router',
  'pinia',
  'echarts',
  'dat.gui',
  'element-plus'
]

function humanize(name) {
  return name
    .replace(/(\d)([A-Z])/g, '$1 $2')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .trim()
}

function slugify(name) {
  return humanize(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

function summaryOf(source) {
  const comment = source.match(/(?:\/\*\*|<!--)\s*([\s\S]*?)(?:\*\/|-->)/)
  if (!comment) return ''
  const line = comment[1]
    .split('\n')
    .map((item) => item.replace(/^\s*\*?\s?/, '').trim())
    .find(Boolean)
  return line ? line.slice(0, 120) : ''
}

function importsOf(source) {
  const packages = new Set()
  const local = new Set()
  const pattern = /(?:from\s+['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"])/g
  let match = pattern.exec(source)
  while (match) {
    const specifier = match[1] || match[2]
    if (specifier.startsWith('.')) {
      local.add(specifier)
    } else {
      const pkg = specifier.startsWith('@')
        ? specifier.split('/').slice(0, 2).join('/')
        : specifier.split('/')[0]
      if (knownPackages.includes(pkg)) packages.add(pkg)
    }
    match = pattern.exec(source)
  }
  return { packages: [...packages].sort(), local: [...local].sort() }
}

const entries = []
const usedIds = new Set()

for (const category of categories) {
  const dir = path.join(legacyDir, category.slug)
  const files = readdirSync(dir).filter((file) => file.endsWith('.vue')).sort()
  for (const file of files) {
    const source = readFileSync(path.join(dir, file), 'utf8')
    const base = file.replace(/\.vue$/, '')
    const name = base.replace(/(Example|View)$/, '')
    const { packages: deps, local: localImports } = importsOf(source)
    const entry = {
      id: `${category.slug}:${slugify(name)}`,
      name,
      title: humanize(name),
      category: category.slug,
      file: `./legacy/${category.slug}/${file}`,
      summary: summaryOf(source),
      dependencies: deps,
      localImports,
      portable: deps.length === 0 && localImports.length === 0,
      internalAddress: /192\.168\.|https?:\/\/\d{1,3}\./.test(source),
      lines: source.split('\n').length,
      bytes: Buffer.byteLength(source)
    }
    if (usedIds.has(entry.id)) throw new Error(`重复的示例 ID：${entry.id}`)
    usedIds.add(entry.id)
    entries.push(entry)
  }
}

const allDependencies = [...new Set(entries.flatMap((entry) => entry.dependencies))].sort()
const output = `/**
 * 源码库目录（自动生成，请勿手改）
 * 生成命令：node scripts/generate-legacy-catalog.mjs
 * 数据来源：src/examples/legacy/（wmcs-com playground 示例存档）
 */

export interface LegacyCategory {
  slug: string
  title: string
  description: string
}

export interface LegacyEntry {
  id: string
  name: string
  title: string
  category: string
  file: string
  summary: string
  dependencies: string[]
  localImports: string[]
  portable: boolean
  internalAddress: boolean
  lines: number
  bytes: number
}

export const LEGACY_CATEGORIES: LegacyCategory[] = ${JSON.stringify(categories, null, 2)}

export const LEGACY_DEPENDENCIES: string[] = ${JSON.stringify(allDependencies, null, 2)}

export const LEGACY_ENTRIES: LegacyEntry[] = ${JSON.stringify(entries, null, 2)}

export function findLegacyEntry(id: string): LegacyEntry | undefined {
  return LEGACY_ENTRIES.find((entry) => entry.id === id)
}

/** 按关键词 / 分类 / 依赖筛选，关键词匹配名称、标题、摘要和依赖 */
export function searchLegacyEntries(
  query: string,
  category = 'all',
  dependency = 'all'
): LegacyEntry[] {
  const q = query.trim().toLowerCase()
  return LEGACY_ENTRIES.filter((entry) => {
    if (category !== 'all' && entry.category !== category) return false
    if (dependency !== 'all' && !entry.dependencies.includes(dependency)) return false
    if (!q) return true
    return [entry.name, entry.title, entry.summary, ...entry.dependencies]
      .join(' ')
      .toLowerCase()
      .includes(q)
  })
}
`

writeFileSync(outFile, output, 'utf8')
console.log(`已生成 ${outFile}：${entries.length} 条，${allDependencies.length} 种依赖`)
