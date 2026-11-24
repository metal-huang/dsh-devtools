// 版本指纹：version + 能力探测 → 一个可对比的 signature。用于 compat matrix 与 doctor 的版本规则沉淀。
import { createHash } from 'node:crypto'
import { detectVersion } from './version.mjs'
import { probeProfile } from './capabilities.mjs'

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16)

export function fingerprint({ dshCli, profile = 'web', keepHome = false } = {}) {
  const v = detectVersion(dshCli)
  const caps = probeProfile(dshCli, profile, { keepHome })
  const signature = sha(`${v.version}|${caps.dumpConfig.sha}|${caps.dumpSchema.sha}`)
  return {
    dshCli,
    version: v.version,
    versionOk: v.ok,
    profile,
    capabilities: caps,
    signature,
  }
}

/** 对比多个指纹，产出差异（供 compat matrix 报告）。 */
export function compareFingerprints(fps) {
  const base = fps[0]
  return {
    count: fps.length,
    signatures: fps.map((f) => ({ version: f.version, signature: f.signature })),
    allSameSignature: fps.every((f) => f.signature === base.signature),
    perVersion: fps.map((f) => ({
      version: f.version,
      dumpLines: f.capabilities.dumpConfig.lines,
      schemaLines: f.capabilities.dumpSchema.lines,
      dumpExit: f.capabilities.dumpConfig.exitCode,
      schemaExit: f.capabilities.dumpSchema.exitCode,
    })),
  }
}
