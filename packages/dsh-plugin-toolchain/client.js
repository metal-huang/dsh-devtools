// dsh-plugin-toolchain 官方 Plugins 页轻量工作台 UI（零构建纯 JS 真源，由 build-client.mjs 校验体积与边界）。
// 严格遵循 DSH 0.3 官方 UI 规范：
// - 零官方 Client UI 内部包运行时引用（仅使用 React 与原生 DOM）；
// - 仅使用 --dsw-alias-* 主题变量与原生可访问控件；
// - 零启动期后台扫描、零空闲定时器、卸载自动取消在途请求；
// - 体检后衔接官方精确版本安装（绝不装 latest、绝不自动安装、绝不替用户批准 approvedBuilds）。

window.__ModuleLoader__.load({
  id: 'dsh-plugin-toolchain',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dshPluginToolchain'

    const ROUTES = {
      overview: '/api/dsh-plugin-toolchain/overview',
      audit: '/api/dsh-plugin-toolchain/audit',
      inspectProject: '/api/dsh-plugin-toolchain/inspect-project',
      prototypes: '/api/dsh-plugin-toolchain/prototypes',
      projectPlan: '/api/dsh-plugin-toolchain/project-plan',
      verifyPlan: '/api/dsh-plugin-toolchain/verify-plan',
    }

    const FALLBACK_EN = {
      tabTitle: 'Plugin Tools',
      auditHeading: 'Pre-install Package Check',
      auditPlaceholder: 'Enter npm package name or exact version',
      auditButton: 'Run Static Check',
      auditRunning: 'Checking...',
      auditDepsTree: 'Also scan transitive dependency install scripts',
      auditNote: 'Static analysis only — never executes target plugin code.',
      installExact: 'Continue install',
      riskClean: 'No covered risk findings',
      riskReview: 'Review required',
      riskNative: 'Contains native code',
      riskIncomplete: 'Incomplete scan',
      riskError: 'Check failed',
      devHeading: 'Plugin Development',
      modeInspect: 'Inspect Workspace Plugin',
      modeCreate: 'Create New Project',
      modeGraduate: 'Graduate Create-Mode Prototype',
      noWorkspaceHint: 'No authorized workspace detected. Run CLI inside your plugin directory:',
      runStaticInspect: 'Run Static Check',
      verifyNotice:
        'Isolated verification (--unit / --load) isolates DSH_HOME state, not OS permissions.',
      recentHeading: 'Recent Checks',
      detailHeading: 'Plugin Security & Health Check',
      detailOfficialNote: 'Official bundle — static inspection available on demand.',
      detailScan: 'Inspect Plugin',
      detailRescan: 'Re-check',
      addActionTitle: 'Audit npm package before installing',
      addActionDesc: 'Inspect install scripts, native binaries, and size without running code.',
    }

    const FALLBACK_ZH = {
      tabTitle: '体检与开发',
      auditHeading: '安装前体检',
      auditPlaceholder: '输入 npm 包名或精确版本（如 dsh-session-recap@0.1.1）',
      auditButton: '开始体检',
      auditRunning: '体检中...',
      auditDepsTree: '同时检查间接依赖的安装脚本',
      auditNote: '纯静态分析，绝不执行目标插件代码；查询 npm 注册表需要联网。',
      installExact: '继续安装',
      riskClean: '本次静态检查未发现已覆盖风险项',
      riskReview: '需要审阅',
      riskNative: '包含本机代码',
      riskIncomplete: '检查不完整',
      riskError: '检查失败',
      devHeading: '插件开发',
      modeInspect: '检查工作区插件',
      modeCreate: '新建工程计划',
      modeGraduate: '导出创造模式原型',
      noWorkspaceHint: '当前页面未检测到已授权工作区，可直接在插件目录运行以下命令：',
      runStaticInspect: '运行静态检查',
      verifyNotice:
        '隔离验证（--unit / --load）使用临时 DSH_HOME 软件状态隔离，目标代码仍以当前系统用户权限运行。',
      recentHeading: '最近检查',
      detailHeading: '插件体检',
      detailOfficialNote: '官方组合包，可按需运行静态体检。',
      detailScan: '检查此插件',
      detailRescan: '重新检查',
      addActionTitle: '安装前安全体检',
      addActionDesc: '不执行对方代码，先查看安装脚本、原生二进制与包体大小。',
    }

    function resolveApiUrl(path) {
      try {
        const base =
          typeof document !== 'undefined' && document.baseURI
            ? document.baseURI
            : 'http://127.0.0.1/'
        const clean = path.replace(/^\//, '')
        return new URL(clean, base).toString()
      } catch {
        return path
      }
    }

    async function postJson(path, body, signal) {
      const res = await fetch(resolveApiUrl(path), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
        signal,
      })
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      return data
    }

    const styles = {
      root: {
        display: 'flex',
        flexDirection: 'column',
        gap: '20px',
        padding: '16px 4px',
        color: 'var(--dsw-alias-text-primary, inherit)',
        fontSize: '13px',
        lineHeight: 1.5,
      },
      card: {
        border: '1px solid var(--dsw-alias-border-subtle, #e2e8f0)',
        borderRadius: '10px',
        padding: '16px',
        background: 'var(--dsw-alias-bg-elevated, transparent)',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
      },
      heading: { margin: 0, fontSize: '14px', fontWeight: 600 },
      muted: { color: 'var(--dsw-alias-text-secondary, #64748b)', fontSize: '12px', margin: 0 },
      row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      input: {
        flex: '1 1 240px',
        minWidth: '180px',
        padding: '7px 10px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-default, #cbd5e1)',
        background: 'var(--dsw-alias-bg-primary, transparent)',
        color: 'var(--dsw-alias-text-primary, inherit)',
        fontSize: '13px',
      },
      btnPrimary: {
        padding: '7px 14px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-strong, #3b82f6)',
        background: 'var(--dsw-alias-brand-primary, #2563eb)',
        color: 'var(--dsw-alias-text-on-brand, #ffffff)',
        fontSize: '13px',
        fontWeight: 500,
        cursor: 'pointer',
      },
      btnSecondary: {
        padding: '6px 12px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-default, #cbd5e1)',
        background: 'var(--dsw-alias-bg-secondary, transparent)',
        color: 'var(--dsw-alias-text-primary, inherit)',
        fontSize: '12px',
        cursor: 'pointer',
      },
      code: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: '12px',
        padding: '8px 10px',
        borderRadius: '6px',
        background: 'var(--dsw-alias-bg-secondary, rgba(148,163,184,0.12))',
        overflowX: 'auto',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
      },
      badge: (tone) => ({
        display: 'inline-block',
        padding: '2px 8px',
        borderRadius: '999px',
        fontSize: '11px',
        fontWeight: 600,
        border: '1px solid var(--dsw-alias-border-subtle, #cbd5e1)',
        background:
          tone === 'clean'
            ? 'var(--dsw-alias-status-success-bg, rgba(16,185,129,0.14))'
            : tone === 'error' || tone === 'native_code'
              ? 'var(--dsw-alias-status-danger-bg, rgba(239,68,68,0.14))'
              : 'var(--dsw-alias-status-warning-bg, rgba(245,158,11,0.14))',
      }),
    }

    function riskLabel(risk, t) {
      if (risk === 'clean') return t('riskClean')
      if (risk === 'native_code') return t('riskNative')
      if (risk === 'incomplete') return t('riskIncomplete')
      if (risk === 'error') return t('riskError')
      return t('riskReview')
    }

    function formatBytes(n) {
      if (!Number.isFinite(n) || n <= 0) return '0 B'
      if (n < 1024) return `${n} B`
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`
      return `${(n / (1024 * 1024)).toFixed(2)} MiB`
    }

    function renderAuditReportCard(report, t, onInstall) {
      if (!report) return null
      const canInstall =
        typeof onInstall === 'function' &&
        report.packageName &&
        report.resolvedVersion &&
        report.source === 'registry'
      return h(
        'div',
        {
          'data-testid': 'toolchain-audit-result',
          role: 'status',
          style: {
            borderTop: '1px solid var(--dsw-alias-border-subtle, #e2e8f0)',
            paddingTop: '10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          },
        },
        h(
          'div',
          { style: styles.row },
          h('strong', null, report.resolvedSpec || report.packageName || 'Package'),
          h('span', { style: styles.badge(report.risk) }, riskLabel(report.risk, t)),
          h(
            'span',
            { style: styles.muted },
            `${report.fileCount} files · ${formatBytes(report.unpackedBytes)} · ` +
              (report.source === 'local' ? 'local static' : 'registry static') +
              ' · targetCodeExecuted=false',
          ),
        ),
        report.findings && report.findings.length > 0
          ? h(
              'ul',
              { style: { margin: 0, paddingLeft: '18px', fontSize: '12px' } },
              report.findings
                .slice(0, 8)
                .map((f, idx) =>
                  h(
                    'li',
                    { key: `${f.code}-${idx}` },
                    `[${f.severity}] ${f.code} (${f.path}): ${f.detail}`,
                  ),
                ),
            )
          : null,
        canInstall
          ? h(
              'div',
              { style: styles.row },
              h(
                'button',
                {
                  type: 'button',
                  style: styles.btnPrimary,
                  'data-testid': 'toolchain-install-exact',
                  onClick: () =>
                    onInstall({
                      spec: `${report.packageName}@${report.resolvedVersion}`,
                      title: report.packageName,
                      version: report.resolvedVersion,
                    }),
                },
                `${t('installExact')} ${report.resolvedVersion}`,
              ),
            )
          : null,
      )
    }

    function PluginToolsTab(props) {
      const t = props && typeof props.t === 'function' ? props.t : (k) => FALLBACK_EN[k] || k
      const [overview, setOverview] = React.useState(null)
      const [spec, setSpec] = React.useState('')
      const [depsTree, setDepsTree] = React.useState(false)
      const [auditBusy, setAuditBusy] = React.useState(false)
      const [auditErr, setAuditErr] = React.useState(null)
      const [auditReport, setAuditReport] = React.useState(null)

      const [devMode, setDevMode] = React.useState('inspect')
      const [selectedWs, setSelectedWs] = React.useState('')
      const [selectedProj, setSelectedProj] = React.useState('')
      const [devBusy, setDevBusy] = React.useState(false)
      const [devErr, setDevErr] = React.useState(null)
      const [projReport, setProjReport] = React.useState(null)
      const [planPreview, setPlanPreview] = React.useState(null)
      const [prototypes, setPrototypes] = React.useState([])
      const [newName, setNewName] = React.useState('dsh-my-plugin')
      const [newTpl, setNewTpl] = React.useState('host-tool')
      const [newProfile, setNewProfile] = React.useState('minimal')
      const [selectedProto, setSelectedProto] = React.useState('')

      const abortRef = React.useRef(null)

      React.useEffect(() => {
        const ac = new AbortController()
        abortRef.current = ac
        postJson(ROUTES.overview, {}, ac.signal)
          .then((data) => {
            setOverview(data)
            if (data.workspaces?.length) setSelectedWs(data.workspaces[0].workspaceId)
            if (data.projects?.length) setSelectedProj(data.projects[0].projectId)
          })
          .catch(() => {})
        return () => ac.abort()
      }, [])

      const runAudit = () => {
        const clean = spec.trim()
        if (!clean || auditBusy) return
        setAuditBusy(true)
        setAuditErr(null)
        postJson(ROUTES.audit, { packageSpec: clean, depsTree }, abortRef.current?.signal)
          .then((rep) => {
            setAuditReport(rep)
            return postJson(ROUTES.overview, {}, abortRef.current?.signal)
              .then(setOverview)
              .catch(() => {})
          })
          .catch((e) => setAuditErr(e.message || String(e)))
          .finally(() => setAuditBusy(false))
      }

      const runInspectProject = () => {
        if (!selectedProj || devBusy) return
        setDevBusy(true)
        setDevErr(null)
        postJson(ROUTES.inspectProject, { projectId: selectedProj }, abortRef.current?.signal)
          .then((rep) => setProjReport(rep))
          .catch((e) => setDevErr(e.message || String(e)))
          .finally(() => setDevBusy(false))
      }

      const runProjectPlan = (action) => {
        if (!selectedWs || devBusy) return
        setDevBusy(true)
        setDevErr(null)
        const payload =
          action === 'create'
            ? {
                action: 'create',
                workspaceId: selectedWs,
                name: newName.trim(),
                template: newTpl,
                profile: newProfile,
              }
            : {
                action: 'graduate',
                workspaceId: selectedWs,
                prototypeId: selectedProto,
                name: newName.trim(),
                profile: newProfile,
              }
        postJson(ROUTES.projectPlan, payload, abortRef.current?.signal)
          .then((plan) => setPlanPreview(plan))
          .catch((e) => setDevErr(e.message || String(e)))
          .finally(() => setDevBusy(false))
      }

      const loadPrototypes = () => {
        if (!selectedWs || devBusy) return
        setDevBusy(true)
        setDevErr(null)
        postJson(ROUTES.prototypes, { workspaceId: selectedWs }, abortRef.current?.signal)
          .then((res) => {
            setPrototypes(res.prototypes || [])
            if (res.prototypes?.length) setSelectedProto(res.prototypes[0].id)
          })
          .catch((e) => setDevErr(e.message || String(e)))
          .finally(() => setDevBusy(false))
      }

      const workspaces = overview?.workspaces || []
      const projects = overview?.projects || []
      const recent = overview?.recentReports || []

      return h(
        'div',
        {
          style: styles.root,
          'data-dsh-plugin': 'dsh-plugin-toolchain',
          'data-testid': 'toolchain-tab',
        },
        // Section 1: Pre-install Package Check (all users)
        h(
          'section',
          { style: styles.card, 'aria-label': t('auditHeading') },
          h('h3', { style: styles.heading }, t('auditHeading')),
          h(
            'div',
            { style: styles.row },
            h('input', {
              type: 'text',
              value: spec,
              placeholder: t('auditPlaceholder'),
              'aria-label': t('auditHeading'),
              'data-testid': 'toolchain-audit-input',
              style: styles.input,
              onChange: (e) => setSpec(e.target.value),
              onKeyDown: (e) => {
                if (e.key === 'Enter') runAudit()
              },
            }),
            h(
              'button',
              {
                type: 'button',
                disabled: auditBusy || !spec.trim(),
                style: styles.btnPrimary,
                'data-testid': 'toolchain-audit-btn',
                onClick: runAudit,
              },
              auditBusy ? t('auditRunning') : t('auditButton'),
            ),
          ),
          h(
            'label',
            { style: { ...styles.row, fontSize: '12px', cursor: 'pointer' } },
            h('input', {
              type: 'checkbox',
              checked: depsTree,
              onChange: (e) => setDepsTree(e.target.checked),
            }),
            t('auditDepsTree'),
          ),
          h('p', { style: styles.muted }, t('auditNote')),
          auditErr
            ? h(
                'p',
                {
                  style: { ...styles.muted, color: 'var(--dsw-alias-status-danger-text, #ef4444)' },
                },
                auditErr,
              )
            : null,
          renderAuditReportCard(auditReport, t, props?.install),
        ),
        // Section 2: Plugin Development (plugin authors)
        h(
          'section',
          { style: styles.card, 'aria-label': t('devHeading') },
          h('h3', { style: styles.heading }, t('devHeading')),
          h(
            'div',
            { style: styles.row },
            h(
              'button',
              {
                type: 'button',
                style: devMode === 'inspect' ? styles.btnPrimary : styles.btnSecondary,
                onClick: () => setDevMode('inspect'),
              },
              t('modeInspect'),
            ),
            h(
              'button',
              {
                type: 'button',
                style: devMode === 'create' ? styles.btnPrimary : styles.btnSecondary,
                onClick: () => setDevMode('create'),
              },
              t('modeCreate'),
            ),
            h(
              'button',
              {
                type: 'button',
                style: devMode === 'graduate' ? styles.btnPrimary : styles.btnSecondary,
                onClick: () => {
                  setDevMode('graduate')
                  loadPrototypes()
                },
              },
              t('modeGraduate'),
            ),
          ),
          workspaces.length === 0
            ? h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                h('p', { style: styles.muted }, t('noWorkspaceHint')),
                h(
                  'pre',
                  { style: styles.code },
                  [
                    'npx dsh-plugin-toolchain create my-dsh-plugin --template host-tool',
                    'npx dsh-plugin-toolchain graduate --list',
                    'npx dsh-plugin-toolchain verify --dir . --unit --load',
                  ].join('\n'),
                ),
              )
            : devMode === 'inspect'
              ? h(
                  'div',
                  { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
                  h(
                    'div',
                    { style: styles.row },
                    h(
                      'select',
                      {
                        value: selectedProj,
                        style: styles.input,
                        onChange: (e) => setSelectedProj(e.target.value),
                      },
                      projects.map((p) =>
                        h(
                          'option',
                          { key: p.projectId, value: p.projectId },
                          `${p.name} (${p.label})`,
                        ),
                      ),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        disabled: devBusy || !selectedProj,
                        style: styles.btnPrimary,
                        onClick: runInspectProject,
                      },
                      t('runStaticInspect'),
                    ),
                  ),
                  projReport
                    ? h(
                        'div',
                        { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                        h(
                          'div',
                          { style: styles.row },
                          h('strong', null, `${projReport.name}@${projReport.version || '-'}`),
                          h(
                            'span',
                            {
                              style: styles.badge(
                                projReport.checks.structure.status === 'passed' ? 'clean' : 'error',
                              ),
                            },
                            `Structure: ${projReport.checks.structure.status}`,
                          ),
                          h(
                            'span',
                            {
                              style: styles.badge(
                                projReport.checks.declaredCompat.status === 'passed'
                                  ? 'clean'
                                  : 'review',
                              ),
                            },
                            `Compat: ${projReport.checks.declaredCompat.status}`,
                          ),
                          h(
                            'span',
                            {
                              style: styles.badge(
                                projReport.checks.releaseReadiness.status === 'passed'
                                  ? 'clean'
                                  : 'review',
                              ),
                            },
                            `Release: ${projReport.checks.releaseReadiness.status}`,
                          ),
                        ),
                        h('p', { style: styles.muted }, t('verifyNotice')),
                        h(
                          'pre',
                          { style: styles.code },
                          projReport.checks.verification.recommendedCommand,
                        ),
                      )
                    : null,
                )
              : devMode === 'create'
                ? h(
                    'div',
                    { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
                    h(
                      'div',
                      { style: styles.row },
                      h('input', {
                        type: 'text',
                        value: newName,
                        style: styles.input,
                        onChange: (e) => setNewName(e.target.value),
                      }),
                      h(
                        'select',
                        {
                          value: newTpl,
                          style: styles.btnSecondary,
                          onChange: (e) => setNewTpl(e.target.value),
                        },
                        h('option', { value: 'host-tool' }, 'host-tool'),
                        h('option', { value: 'ui-panel' }, 'ui-panel'),
                        h('option', { value: 'fullstack' }, 'fullstack'),
                      ),
                      h(
                        'select',
                        {
                          value: newProfile,
                          style: styles.btnSecondary,
                          onChange: (e) => setNewProfile(e.target.value),
                        },
                        h('option', { value: 'minimal' }, 'minimal'),
                        h('option', { value: 'e2e' }, 'e2e'),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          disabled: devBusy,
                          style: styles.btnPrimary,
                          onClick: () => runProjectPlan('create'),
                        },
                        'Preview Plan',
                      ),
                    ),
                    planPreview && planPreview.kind === 'create'
                      ? h(
                          'div',
                          { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                          h(
                            'p',
                            { style: styles.muted },
                            `${planPreview.files.length} files · target: ${planPreview.target}`,
                          ),
                          h('pre', { style: styles.code }, planPreview.recommendedCommand),
                        )
                      : null,
                  )
                : h(
                    'div',
                    { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
                    prototypes.length === 0
                      ? h(
                          'p',
                          { style: styles.muted },
                          'No .dsh-created-plugins prototypes found in workspace.',
                        )
                      : h(
                          'div',
                          { style: styles.row },
                          h(
                            'select',
                            {
                              value: selectedProto,
                              style: styles.input,
                              onChange: (e) => setSelectedProto(e.target.value),
                            },
                            prototypes.map((p) =>
                              h(
                                'option',
                                { key: p.id, value: p.id },
                                `${p.id} (${p.packageName || 'unknown'})`,
                              ),
                            ),
                          ),
                          h('input', {
                            type: 'text',
                            value: newName,
                            style: styles.input,
                            onChange: (e) => setNewName(e.target.value),
                          }),
                          h(
                            'button',
                            {
                              type: 'button',
                              disabled: devBusy || !selectedProto,
                              style: styles.btnPrimary,
                              onClick: () => runProjectPlan('graduate'),
                            },
                            'Preview Graduate',
                          ),
                        ),
                    planPreview && planPreview.kind === 'graduate'
                      ? h(
                          'div',
                          { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                          h(
                            'p',
                            { style: styles.muted },
                            `${planPreview.oldPackageName} -> ${planPreview.packageName} · ${planPreview.files.length} files · ${planPreview.unresolvedReferences.length} unresolved ref(s)`,
                          ),
                          h('pre', { style: styles.code }, planPreview.recommendedCommand),
                        )
                      : null,
                  ),
          devErr
            ? h(
                'p',
                {
                  style: { ...styles.muted, color: 'var(--dsw-alias-status-danger-text, #ef4444)' },
                },
                devErr,
              )
            : null,
        ),
        // Section 3: Recent Checks
        recent.length > 0
          ? h(
              'section',
              { style: styles.card, 'aria-label': t('recentHeading') },
              h('h3', { style: styles.heading }, t('recentHeading')),
              h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                recent.slice(0, 8).map((item, idx) =>
                  h(
                    'div',
                    {
                      key: `${item.label}-${idx}`,
                      style: { ...styles.row, justifyContent: 'space-between' },
                    },
                    h('span', null, item.label),
                    h('span', { style: styles.badge(item.risk) }, riskLabel(item.risk, t)),
                  ),
                ),
              ),
            )
          : null,
      )
    }

    function PluginDetailAuditSection(props) {
      const subject = props && props.subject
      const pkg =
        subject && (subject.kind === 'bundle' || subject.kind === 'row') && subject.pkg?.name
          ? subject.pkg
          : null
      const pkgName = pkg ? pkg.name : ''
      const pkgVersion = pkg && typeof pkg.version === 'string' ? pkg.version : ''
      const t = props && typeof props.t === 'function' ? props.t : (k) => FALLBACK_EN[k] || k
      const [report, setReport] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [err, setErr] = React.useState(null)
      const abortRef = React.useRef(null)

      // Read cached report only; zero network or disk scan on browse.
      React.useEffect(() => {
        if (!pkgName) return undefined
        const ac = new AbortController()
        abortRef.current = ac
        setReport(null)
        setErr(null)
        postJson(ROUTES.overview, { cachedPackage: pkgName }, ac.signal)
          .then((data) => {
            const cached = data?.cachedAudit
            if (!cached) return
            if (pkgVersion && cached.resolvedVersion && cached.resolvedVersion !== pkgVersion) {
              return
            }
            setReport(cached)
          })
          .catch(() => {})
        return () => ac.abort()
      }, [pkgName, pkgVersion])

      // `item` subjects have no `pkg`; render null cleanly after unconditional hooks.
      if (!pkg) return null

      const triggerScan = () => {
        if (busy) return
        setBusy(true)
        setErr(null)
        postJson(ROUTES.audit, { bundleName: pkg.name, depsTree: false }, abortRef.current?.signal)
          .then(setReport)
          .catch((e) => setErr(e.message || String(e)))
          .finally(() => setBusy(false))
      }

      return h(
        'section',
        {
          'data-dsh-plugin': 'dsh-plugin-toolchain-detail',
          'data-testid': 'toolchain-detail-section',
          style: { ...styles.card, marginTop: '12px' },
        },
        h(
          'div',
          { style: { ...styles.row, justifyContent: 'space-between' } },
          h('h4', { style: styles.heading }, t('detailHeading')),
          h(
            'button',
            {
              type: 'button',
              disabled: busy,
              style: styles.btnSecondary,
              'data-testid': 'toolchain-detail-scan-btn',
              onClick: triggerScan,
            },
            busy ? t('auditRunning') : report ? t('detailRescan') : t('detailScan'),
          ),
        ),
        pkg.official && !report ? h('p', { style: styles.muted }, t('detailOfficialNote')) : null,
        err
          ? h(
              'p',
              { style: { ...styles.muted, color: 'var(--dsw-alias-status-danger-text, #ef4444)' } },
              err,
            )
          : null,
        renderAuditReportCard(report, t, null),
      )
    }

    function AddPluginAuditAction(props) {
      const t = props && typeof props.t === 'function' ? props.t : (k) => FALLBACK_EN[k] || k
      return h(
        'button',
        {
          type: 'button',
          'data-testid': 'toolchain-add-action',
          style: {
            width: '100%',
            textAlign: 'left',
            padding: '10px 12px',
            border: 'none',
            background: 'transparent',
            color: 'var(--dsw-alias-text-primary, inherit)',
            cursor: 'pointer',
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
          },
          onClick: () => {
            if (typeof props?.onDismiss === 'function') props.onDismiss()
          },
        },
        h('span', { style: { fontWeight: 600, fontSize: '13px' } }, t('addActionTitle')),
        h('span', { style: styles.muted }, t('addActionDesc')),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        if (ctx?.locale && typeof ctx.locale.register === 'function') {
          ctx.effect(
            () => ctx.locale.register(NS, { en: FALLBACK_EN, zh: FALLBACK_ZH }),
            'dsh-plugin-toolchain: locale',
          )
        }
        const t =
          ctx?.locale && typeof ctx.locale.bind === 'function'
            ? ctx.locale.bind(NS)
            : (key) => FALLBACK_EN[key] || key

        if (ctx?.slots && typeof ctx.slots.inject === 'function') {
          ctx.slots.inject('plugins.tab', () =>
            ctx.slots.register(
              {
                name: 'plugins.tab',
                id: 'dsh-plugin-toolchain',
                order: 20,
                label: () => t('tabTitle'),
                locale: NS,
              },
              PluginToolsTab,
            ),
          )
          ctx.slots.inject('plugins.detail.section', () =>
            ctx.slots.register(
              {
                name: 'plugins.detail.section',
                id: 'dsh-plugin-toolchain.detail',
                order: 10,
                locale: NS,
              },
              PluginDetailAuditSection,
            ),
          )
          ctx.slots.inject('plugins.add.actions', () =>
            ctx.slots.register(
              {
                name: 'plugins.add.actions',
                id: 'dsh-plugin-toolchain.audit-action',
                order: 15,
                locale: NS,
              },
              AddPluginAuditAction,
            ),
          )
        }
      },
    }
  },
})
