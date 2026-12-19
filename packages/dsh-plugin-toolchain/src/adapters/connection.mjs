// Host Connection Fetch 路由适配器：仅暴露经过严格 Schema 白名单与并发限流的只读/规划接口。
// 遵循官方 DSH 0.3 `ctx.connection.fetch.register({ path, methods, requestBody: 'buffered', fetch })`：
// 精确 Fetch 路由由官方 Connection 校验 owner 身份与 Origin/Host 边界；本适配器绝不放宽跨域策略，
// 绝不接受任意磁盘路径/profileDir/dshCli/registry URL，也不向浏览器暴露任意脚本执行接口。

export const CONNECTION_ROUTES = Object.freeze({
  overview: '/api/dsh-plugin-toolchain/overview',
  audit: '/api/dsh-plugin-toolchain/audit',
  inspectProject: '/api/dsh-plugin-toolchain/inspect-project',
  prototypes: '/api/dsh-plugin-toolchain/prototypes',
  projectPlan: '/api/dsh-plugin-toolchain/project-plan',
  verifyPlan: '/api/dsh-plugin-toolchain/verify-plan',
})

const MAX_CONCURRENT_STATIC_OPS = 4

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function assertAllowedKeys(body, allowedKeys) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Request body must be a JSON object')
  }
  const allowSet = new Set(allowedKeys)
  for (const key of Object.keys(body)) {
    if (!allowSet.has(key)) {
      throw new Error(`Unexpected request field: ${key}`)
    }
  }
}

async function parseStrictJsonBody(request, allowedKeys) {
  const ct = String(request.headers?.get?.('content-type') || '').toLowerCase()
  if (ct && !ct.includes('application/json')) {
    return {
      error: jsonResponse({ ok: false, error: 'Content-Type must be application/json' }, 415),
    }
  }
  let raw = ''
  try {
    raw = await request.text()
  } catch {
    return { error: jsonResponse({ ok: false, error: 'Failed to read request body' }, 400) }
  }
  if (raw.length > 64 * 1024) {
    return { error: jsonResponse({ ok: false, error: 'Request payload too large' }, 413) }
  }
  let parsed = {}
  if (raw.trim()) {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { error: jsonResponse({ ok: false, error: 'Invalid JSON payload' }, 400) }
    }
  }
  try {
    assertAllowedKeys(parsed, allowedKeys)
  } catch (err) {
    return { error: jsonResponse({ ok: false, error: err.message }, 400) }
  }
  return { body: parsed }
}

/**
 * 将 ToolchainService 绑定到官方 `ctx.connection.fetch.register`，并返回清理函数。
 */
export function registerConnectionRoutes(ctx, service) {
  const register = ctx?.connection?.fetch?.register
  if (typeof register !== 'function') return () => {}

  let inflightStatic = 0
  const wrapStatic = (allowedKeys, handler) => async (request) => {
    const parsed = await parseStrictJsonBody(request, allowedKeys)
    if (parsed.error) return parsed.error
    if (inflightStatic >= MAX_CONCURRENT_STATIC_OPS) {
      return jsonResponse(
        { ok: false, error: 'Too many concurrent static checks; retry shortly' },
        429,
      )
    }
    inflightStatic += 1
    try {
      const data = await handler(parsed.body, request.signal)
      return jsonResponse(data, 200)
    } catch (err) {
      const status = err?.name === 'AbortError' ? 499 : 400
      return jsonResponse({ ok: false, error: err?.message || String(err) }, status)
    } finally {
      inflightStatic -= 1
    }
  }

  const defs = [
    {
      path: CONNECTION_ROUTES.overview,
      handler: wrapStatic(['cachedPackage'], (body) => {
        // Detail-page browse only checks in-memory cache; never triggers workspace directory scans.
        if (typeof body.cachedPackage === 'string' && body.cachedPackage.trim()) {
          return { ok: true, cachedAudit: service.getCachedAudit(body.cachedPackage) }
        }
        return service.getOverview()
      }),
    },
    {
      path: CONNECTION_ROUTES.audit,
      handler: wrapStatic(['packageSpec', 'bundleName', 'depsTree'], (body, signal) =>
        service.auditPackage({
          packageSpec: typeof body.packageSpec === 'string' ? body.packageSpec : undefined,
          bundleName: typeof body.bundleName === 'string' ? body.bundleName : undefined,
          depsTree: Boolean(body.depsTree),
          signal,
        }),
      ),
    },
    {
      path: CONNECTION_ROUTES.inspectProject,
      handler: wrapStatic(['projectId'], (body, signal) =>
        service.inspectProject({ projectId: body.projectId, signal }),
      ),
    },
    {
      path: CONNECTION_ROUTES.prototypes,
      handler: wrapStatic(['workspaceId'], (body) =>
        service.listPrototypes({ workspaceId: body.workspaceId }),
      ),
    },
    {
      path: CONNECTION_ROUTES.projectPlan,
      handler: wrapStatic(
        [
          'action',
          'workspaceId',
          'projectId',
          'name',
          'template',
          'prototypeId',
          'targetName',
          'profile',
        ],
        (body) => service.planProject(body),
      ),
    },
    {
      path: CONNECTION_ROUTES.verifyPlan,
      handler: wrapStatic(['projectId', 'stages'], (body) =>
        service.planVerification({
          projectId: body.projectId,
          stages: Array.isArray(body.stages) ? body.stages : ['static', 'unit', 'load'],
        }),
      ),
    },
  ]

  const disposers = defs.map((d) =>
    register({
      path: d.path,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: d.handler,
    }),
  )

  return () => {
    for (const dispose of disposers) {
      if (typeof dispose === 'function') {
        try {
          dispose()
        } catch {}
      }
    }
  }
}
