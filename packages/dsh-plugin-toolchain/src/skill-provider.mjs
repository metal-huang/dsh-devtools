// 原生 DSH SkillProvider 实现：零外部依赖，按 DSH SkillProvider/SkillCandidate 契约提供内置工具链技能。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const BUNDLED_SKILL_RANK = 600
export const SKILL_PROVIDER_NAME = 'dsh-plugin-toolchain'
export const DEFAULT_SKILL_ENTRY = fileURLToPath(
  new URL('../skills/dsh-plugin-toolchain/SKILL.md', import.meta.url),
)

const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u

export function isSkillName(value) {
  return typeof value === 'string' && SKILL_NAME_RE.test(value)
}

function unquoteScalar(value) {
  const trimmed = value.trim()
  if (trimmed.length < 2) return trimmed
  const quote = trimmed[0]
  if ((quote === '"' || quote === "'") && trimmed[trimmed.length - 1] === quote) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function parseSimpleYamlMap(block) {
  const map = {}
  const lines = block.split(/\r?\n/)
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    i += 1
    if (!line.trim() || /^\s*#/.test(line)) continue
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line)
    if (!match) continue
    const key = match[1]
    const rest = match[2].trim()
    if (rest === '>' || rest === '|') {
      const collected = []
      while (i < lines.length && (/^\s+/.test(lines[i]) || lines[i].trim() === '')) {
        collected.push(lines[i].replace(/^\s+/, ''))
        i += 1
      }
      map[key] = (rest === '>' ? collected.join(' ') : collected.join('\n')).trim()
    } else {
      map[key] = unquoteScalar(rest)
    }
  }
  return map
}

export function parseSkillFrontmatter(raw, label = 'SKILL.md') {
  const match = FRONTMATTER_RE.exec(String(raw || ''))
  if (!match || match[1] === undefined) {
    throw new Error(`${SKILL_PROVIDER_NAME}: ${label} has no YAML frontmatter`)
  }
  const fields = parseSimpleYamlMap(match[1])
  if (!isSkillName(fields.name)) {
    throw new Error(
      `${SKILL_PROVIDER_NAME}: ${label} requires a valid kebab-case skill name in frontmatter`,
    )
  }
  if (typeof fields.description !== 'string' || fields.description.trim().length === 0) {
    throw new Error(
      `${SKILL_PROVIDER_NAME}: ${label} requires a non-empty description in frontmatter`,
    )
  }
  const whenToUse = fields.whenToUse || fields['when-to-use'] || undefined
  const content = raw.slice(match[0].length).trim()
  return {
    name: fields.name,
    description: fields.description.trim(),
    ...(whenToUse ? { whenToUse } : {}),
    content,
  }
}

export function readBundledSkill(entryPath = DEFAULT_SKILL_ENTRY) {
  const resolvedEntry = resolve(entryPath)
  const raw = readFileSync(resolvedEntry, 'utf8')
  const parsed = parseSkillFrontmatter(raw, resolvedEntry)
  return {
    ...parsed,
    entryPath: resolvedEntry,
    skillDir: dirname(resolvedEntry),
    raw,
  }
}

export function installBundledSkill(
  targetDir,
  { force = false, entryPath = DEFAULT_SKILL_ENTRY } = {},
) {
  if (typeof targetDir !== 'string' || !targetDir.trim()) {
    throw new Error('targetDir must be a non-empty directory path')
  }
  const skill = readBundledSkill(entryPath)
  const destDir = join(resolve(targetDir), skill.name)
  const destFile = join(destDir, 'SKILL.md')
  if (existsSync(destFile) && !force) {
    throw new Error(`skill already exists at ${destFile} (pass --force to overwrite)`)
  }
  mkdirSync(destDir, { recursive: true })
  writeFileSync(destFile, skill.raw, 'utf8')
  return {
    name: skill.name,
    destDir,
    destFile,
    bytes: Buffer.byteLength(skill.raw, 'utf8'),
  }
}

export class ToolchainSkillProvider {
  name = SKILL_PROVIDER_NAME

  constructor(entryPath = DEFAULT_SKILL_ENTRY) {
    const skill = readBundledSkill(entryPath)
    this.content = skill.content
    this.summary = {
      name: skill.name,
      description: skill.description,
      ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
      path: skill.entryPath,
      invocation: { modelInvocable: true, userInvocable: true },
      provider: this.name,
      source: 'bundled',
      resourceBase: { kind: 'directory', path: skill.skillDir },
    }
    this.candidate = {
      ...this.summary,
      rank: BUNDLED_SKILL_RANK,
      locator: skill.entryPath,
    }
  }

  list() {
    return Promise.resolve([this.candidate])
  }

  get(candidate) {
    if (candidate && candidate.name && candidate.name !== this.candidate.name) {
      return Promise.resolve(undefined)
    }
    return Promise.resolve({ ...this.summary, content: this.content })
  }
}
