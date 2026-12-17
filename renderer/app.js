(() => {
  const api = window.apkgo
  const $ = (sel, root = document) => root.querySelector(sel)
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel))

  const STORE_META = {
    huawei: { name: '华为', short: '华', color: '#e11d48', bg: '#ffe4e6' },
    harmony: { name: '鸿蒙市场', short: '鸿', color: '#0f766e', bg: '#ccfbf1' },
    honor: { name: '荣耀', short: '荣', color: '#2563eb', bg: '#dbeafe' },
    xiaomi: { name: '小米', short: '米', color: '#ea580c', bg: '#ffedd5' },
    oppo: { name: 'OPPO', short: 'O', color: '#059669', bg: '#d1fae5' },
    vivo: { name: 'vivo', short: 'v', color: '#4f46e5', bg: '#e0e7ff' },
    tencent: { name: '应用宝', short: '应', color: '#0284c7', bg: '#e0f2fe' },
    googleplay: { name: 'Google Play', short: 'G', color: '#16a34a', bg: '#dcfce7' },
    samsung: { name: '三星应用商店', short: '三', color: '#1d4ed8', bg: '#dbeafe' },
    meizu: { name: '魅族应用商店', short: '魅', color: '#0891b2', bg: '#cffafe' },
    pgyer: { name: '蒲公英', short: '蒲', color: '#f43f5e', bg: '#ffe4e6' },
    fir: { name: 'fir.im', short: 'f', color: '#f59e0b', bg: '#fef3c7' },
    script: { name: '自定义脚本', short: '脚', color: '#64748b', bg: '#f1f5f9' }
  }

  const STORE_ORDER = ['huawei', 'xiaomi', 'oppo', 'vivo', 'honor', 'tencent', 'harmony', 'googleplay', 'samsung', 'meizu', 'pgyer', 'fir', 'script']

  const FIELD_LABELS = {
    service_account: 'Service Account JSON',
    service_account_file: 'Service Account 文件',
    client_id: 'Client ID',
    client_secret: 'Client Secret',
    email: '开发者账号邮箱',
    private_key: '私钥 / 接口密钥',
    cert: '证书内容',
    cert_file: '证书文件',
    access_key: 'Access Key',
    access_secret: 'Access Secret',
    sandbox_access_key: '沙箱 Access Key',
    sandbox_access_secret: '沙箱 Access Secret',
    app_id: 'App ID',
    app_id_map: 'App ID 映射 (JSON)',
    package_name: '包名',
    track: '发布轨道 (track)',
    test_desc: '测试附加说明',
    user_id: 'User ID',
    service_account_id: 'Service Account ID',
    content_id: 'Content ID',
    json_key_file: 'JSON 密钥文件',
    api_key: 'API Key',
    api_token: 'API Token',
    command: '脚本命令',
    url_push_min_mb: 'URL 拉包最小大小 (MB)',
    lang: '更新日志语言',
    chinese_mainland_flag: '中国大陆分发标记'
  }

  const FILE_FIELDS = new Set(['service_account_file', 'json_key_file', 'cert_file'])
  const TEXTAREA_FIELDS = new Set(['service_account', 'private_key', 'cert', 'app_id_map'])
  const SECRET_FIELDS = new Set(['client_secret', 'access_secret', 'api_key', 'api_token', 'sandbox_access_secret'])

  const state = {
    route: 'publish',
    theme: 'light',
    platform: (api && api.platform) || 'darwin',
    settingsTab: 'general',
    historyFilter: 'all',
    historyQuery: '',
    appsGroupFilter: 'all',
    credStatusFilter: 'all',
    credGroupFilter: 'all',
    drawerReleaseId: null,
    modalKind: '',
    pendingImportRequestId: '',
    bridge: {
      running: false, port: 43728, error: '', pairCode: '', pairCodeExpiresAt: '',
      pairedCount: 0, sessions: [], task: null, pendingImport: false, stores: []
    },

    accounts: [],
    apps: [],
    releases: [],
    notifications: [],
    audits: {},
    schemas: [],
    engine: { available: false, version: '', error: '' },
    preferences: {
      theme: 'light', launchAtLogin: false, autoCheckReview: false, reviewPollMin: 15,
      archiveDir: '', archiveKeepDays: 30, timeoutMin: 10, useProxy: false, proxyUrl: '',
      notifyComplete: true, notifyReview: true
    },
    paths: {},
    archive: { bytes: 0, files: 0 },
    vaultMode: 'plain',
    activeReleaseId: null,

    loadedPkg: null,
    selectedStoreIds: [],
    releaseNotes: '',
    releaseMode: 'immediate',
    releaseTime: '',
    dryRun: false,
    sandbox: false,
    archiveCopy: false,
    oppoTestDesc: '',
    activeJobReleaseId: null,
    inspecting: false,
    starting: false,
    auditing: false,
    busy: false
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]))
  }

  function friendlyError(error) {
    const raw = error?.message || String(error || '操作失败')
    return raw
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^Error:\s*/i, '')
      .trim()
  }

  function showToast(message) {
    const stack = $('#toastStack')
    const el = document.createElement('div')
    el.className = 'toast'
    el.textContent = message
    stack.appendChild(el)
    setTimeout(() => {
      el.style.opacity = '0'
      el.style.transition = 'opacity 0.2s'
      setTimeout(() => el.remove(), 220)
    }, 3200)
  }

  function pad2(n) { return String(n).padStart(2, '0') }

  function formatTime(iso) {
    if (!iso) return '—'
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return String(iso)
    return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  }

  function formatDate(iso) {
    if (!iso) return '—'
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return String(iso)
    return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`
  }

  function relativeTime(iso) {
    if (!iso) return '—'
    const diff = Date.now() - new Date(iso).getTime()
    if (!Number.isFinite(diff)) return formatTime(iso)
    if (diff < 60 * 1000) return '刚刚'
    if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`
    if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前`
    if (diff < 30 * 24 * 60 * 60 * 1000) return `${Math.floor(diff / 86400000)} 天前`
    return formatDate(iso)
  }

  function formatDuration(ms) {
    const value = Number(ms) || 0
    if (value <= 0) return '—'
    if (value < 60000) return `${(value / 1000).toFixed(1)}s`
    const totalSec = Math.round(value / 1000)
    const min = Math.floor(totalSec / 60)
    const sec = totalSec % 60
    return `${pad2(min)}:${pad2(sec)}`
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0
    if (value <= 0) return '0 B'
    const units = ['B', 'KB', 'MB', 'GB']
    let idx = 0
    let n = value
    while (n >= 1024 && idx < units.length - 1) { n /= 1024; idx += 1 }
    return `${n.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`
  }

  function shortHash(hash) {
    if (!hash) return '—'
    if (hash.length <= 20) return hash
    return `${hash.slice(0, 12)}…${hash.slice(-8)}`
  }

  function statusBadge(status, customLabel) {
    const map = {
      completed: ['pill-success', '已完成'],
      approved: ['pill-success', '已通过'],
      ok: ['pill-success', '可用'],
      running: ['pill-info', '进行中'],
      waiting: ['pill-info', '准备中'],
      reviewing: ['pill-info', '审核中'],
      reviewing_inferred: ['pill-info', '审核中(推断)'],
      partial: ['pill-warning', '部分成功'],
      pending: ['pill-warning', '待验证'],
      withdrawn: ['pill-warning', '已撤回'],
      rejected: ['pill-error', '已驳回'],
      failed: ['pill-error', '失败'],
      error: ['pill-error', '查询失败'],
      cancelled: ['pill-neutral', '已取消'],
      unknown: ['pill-neutral', '未知'],
      idle: ['pill-neutral', '未发布']
    }
    const [cls, def] = map[status] || ['pill-neutral', status]
    return `<span class="pill ${cls}">${esc(customLabel || def)}</span>`
  }

  function credStatusBadge(status) {
    return statusBadge(status, status === 'ok' ? '可用' : status === 'pending' ? '待验证' : '校验失败')
  }

  function storeInfo(storeId) {
    const meta = STORE_META[storeId] || { name: storeId, short: '?', color: '#64748b', bg: '#f1f5f9' }
    const schema = state.schemas.find((item) => item.name === storeId)
    return { ...meta, id: storeId, schema, platform: schema?.platform || 'android' }
  }

  function storeName(storeId) {
    return storeInfo(storeId).name
  }

  function orderedSchemas() {
    const byName = new Map(state.schemas.map((item) => [item.name, item]))
    const ordered = []
    for (const name of STORE_ORDER) if (byName.has(name)) ordered.push(byName.get(name))
    for (const item of state.schemas) if (!ordered.includes(item)) ordered.push(item)
    return ordered
  }

  function schemaFields(storeId) {
    return storeInfo(storeId).schema?.fields || []
  }

  function isCompatible(storeId, platform, ext) {
    const key = platform === 'harmony' || platform === 'HarmonyOS' ? 'harmony'
      : platform === 'ios' || platform === 'iOS' ? 'ios' : 'android'
    if (key === 'ios') return false
    const schema = storeInfo(storeId).schema
    if (!schema) return false
    const storePlatform = schema.platform || 'android'
    if (key === 'harmony') return storePlatform === 'harmony'
    if (storePlatform === 'harmony') return false
    if (ext === '.aab') return Boolean(schema.accepts_aab)
    return true
  }

  function compatibleAccounts(platform, ext) {
    return state.accounts.filter((account) => isCompatible(account.storeId, platform, ext))
  }

  function latestReleaseForApp(pkg) {
    return state.releases.find((release) => release.pkg === pkg)
  }

  function appStoreMatrix(app) {
    const accounts = compatibleAccounts(app.platform, '')
    return accounts.map((account) => {
      const storeId = account.storeId
      const audit = state.audits[app.pkg]?.stores?.[storeId]
      const release = state.releases.find((item) => item.pkg === app.pkg && (item.pipeline || []).some((p) => p.storeId === storeId))
      const item = release?.pipeline?.find((p) => p.storeId === storeId)
      // 小米官方接口查不到审核结果：只有明确的通过/驳回/撤回才算真实状态，其余保留「审核中(推断)」
      const auditConfirmed = audit && (storeId !== 'xiaomi' || ['approved', 'rejected', 'withdrawn'].includes(audit.status))
      if (auditConfirmed) {
        return {
          storeId,
          version: audit.version || (release ? `v${release.version}` : '—'),
          status: audit.status,
          note: audit.note || audit.detail || audit.error || '—'
        }
      }
      if (item) {
        let status = 'reviewing'
        if (item.status === 'failed') status = 'failed'
        else if (item.status === 'cancelled') status = 'cancelled'
        else if (item.status === 'approved') status = 'approved'
        else if (item.status === 'running' || item.status === 'waiting') status = 'running'
        if (storeId === 'xiaomi' && status === 'reviewing') {
          return {
            storeId,
            version: release.version ? `v${release.version}` : '—',
            status: 'reviewing_inferred',
            note: '发布成功，审核状态为推断 · 实际查询到审核通过后更新'
          }
        }
        return {
          storeId,
          version: release.version ? `v${release.version}` : '—',
          status,
          note: item.error || item.stepText || '已提交'
        }
      }
      if (audit) {
        return {
          storeId,
          version: audit.version || '—',
          status: audit.status,
          note: audit.note || audit.detail || audit.error || '—'
        }
      }
      return { storeId, version: '—', status: 'idle', note: '尚未发布' }
    })
  }

  function engineBanner() {
    if (state.engine.available) return ''
    return `
      <div class="banner-warn">
        <span>内置发布引擎不可用：${esc(state.engine.error || '未知错误')}</span>
        <button class="btn btn-secondary btn-sm" data-nav="settings" type="button">检查引擎</button>
      </div>
    `
  }

  // ---------------------------------------------------------------------------
  // Theme & chrome
  // ---------------------------------------------------------------------------
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme)
    const sun = $('#themeIconSun')
    const moon = $('#themeIconMoon')
    if (sun) sun.classList.toggle('hidden', state.theme === 'dark')
    if (moon) moon.classList.toggle('hidden', state.theme !== 'dark')
  }

  async function setTheme(theme) {
    state.theme = theme
    applyTheme()
    try { await api.updatePrefs({ theme }) } catch (error) { showToast(friendlyError(error)) }
  }

  function updateChrome() {
    const titles = {
      publish: '发布新版本',
      history: '发布记录',
      apps: '应用管理',
      credentials: '商店账号',
      settings: '本地设置'
    }
    $('#windowBreadcrumb').textContent = `发版台 · ${titles[state.route] || ''}`
    $$('.nav-item').forEach((btn) => btn.classList.toggle('active', btn.dataset.route === state.route))

    const runningCount = state.releases.filter((r) => r.status === 'running').length
    const navBadge = $('#navRunningBadge')
    navBadge.textContent = runningCount
    navBadge.classList.toggle('hidden', runningCount === 0)

    const qInd = $('#queueIndicator')
    const qText = $('#queueIndicatorText')
    if (!state.engine.available) {
      qInd.classList.remove('is-idle', 'is-running')
      qInd.classList.add('is-warn')
      qText.textContent = '引擎不可用'
    } else if (runningCount > 0) {
      qInd.classList.remove('is-idle', 'is-warn')
      qInd.classList.add('is-running')
      qText.textContent = `${runningCount} 个分发任务进行中`
    } else {
      qInd.classList.remove('is-running', 'is-warn')
      qInd.classList.add('is-idle')
      qText.textContent = '引擎就绪'
    }

    const pendingCreds = state.accounts.filter((c) => c.status !== 'ok').length
    $('#navCredWarnDot').classList.toggle('hidden', pendingCreds === 0)
    $('#sidebarCredCount').textContent = `${state.accounts.length} 个凭证`
    $('#brandVer').textContent = state.engine.available ? `v${state.engine.version} · Desktop` : 'ShipDesk'
    $('#cmdKeyHint').textContent = state.platform === 'darwin' ? '⌘K' : 'Ctrl K'

    const vaultTitle = $('#vaultTitle')
    const vaultSub = $('#vaultSub')
    if (state.vaultMode === 'keychain') {
      vaultTitle.textContent = '本地密钥库已加密保护'
      vaultSub.textContent = '系统钥匙串加密 · 凭证不落盘'
    } else {
      vaultTitle.textContent = '本地密钥库（基础保护）'
      vaultSub.textContent = '系统钥匙串不可用 · 本地编码存储'
    }

    const unread = state.notifications.filter((n) => n.unread).length
    const badge = $('#notifBadge')
    badge.textContent = unread
    badge.classList.toggle('hidden', unread === 0)
    renderNotifications()
  }

  function renderNotifications() {
    const list = $('#notifList')
    if (!state.notifications.length) {
      list.innerHTML = `<div class="empty-hint">暂无通知</div>`
      return
    }
    list.innerHTML = state.notifications.map((n) => `
      <button class="notif-item ${n.unread ? 'is-unread' : ''}" data-notif-id="${esc(n.id)}" type="button">
        <span class="mini-dot ${n.unread ? 'ok' : ''}" style="margin-top:5px;${n.unread ? '' : 'background:var(--border-strong)'}"></span>
        <div style="flex:1;min-width:0;">
          <div class="notif-item-title">${esc(n.title)}</div>
          <div class="notif-item-body">${esc(n.body)}</div>
          <div class="notif-item-time">${esc(relativeTime(n.time))}</div>
        </div>
      </button>
    `).join('')
    $$('[data-notif-id]', list).forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = state.notifications.find((x) => x.id === btn.dataset.notifId)
        if (!item) return
        $('#notifPanel').classList.add('hidden')
        try { await api.markNotificationsRead([item.id]) } catch (_) {}
        item.unread = false
        navigate(item.route)
        updateChrome()
      })
    })
  }

  function navigate(route) {
    state.route = route
    updateChrome()
    renderMain()
  }

  // ---------------------------------------------------------------------------
  // Snapshot & events
  // ---------------------------------------------------------------------------
  function applySnapshot(snap) {
    state.accounts = snap.accounts || []
    state.apps = snap.apps || []
    state.releases = snap.releases || []
    state.notifications = snap.notifications || []
    state.audits = snap.audits || {}
    state.schemas = snap.schemas || []
    state.engine = snap.engine || { available: false, version: '', error: '' }
    state.paths = snap.paths || {}
    state.archive = snap.archive || { bytes: 0, files: 0 }
    state.vaultMode = snap.vaultMode || 'plain'
    state.bridge = snap.bridge || state.bridge
    state.platform = snap.platform || state.platform
    state.preferences = { ...state.preferences, ...(snap.preferences || {}) }
    state.theme = state.preferences.theme || state.theme
    state.activeReleaseId = snap.activeReleaseId || null
    document.body.dataset.platform = state.platform
    if (snap.activeReleaseId) state.activeJobReleaseId = snap.activeReleaseId
    if (state.activeJobReleaseId && !state.releases.some((r) => r.id === state.activeJobReleaseId)) {
      state.activeJobReleaseId = null
    }
  }

  async function reload(render = true) {
    try {
      const snap = await api.state()
      applySnapshot(snap)
      applyTheme()
      updateChrome()
      if (render) renderMain()
    } catch (error) {
      showToast(friendlyError(error))
    }
  }

  function handleEvent(event) {
    if (!event || !event.type) return
    if (event.type === 'release-update' && event.release) {
      const idx = state.releases.findIndex((r) => r.id === event.release.id)
      if (idx >= 0) state.releases[idx] = event.release
      else state.releases.unshift(event.release)
      if (event.release.status === 'running') state.activeJobReleaseId = event.release.id
      updateChrome()
      if (state.route === 'publish' || state.route === 'history') renderMain()
      if (state.drawerReleaseId === event.release.id) openReleaseDrawer(event.release.id, false)
      return
    }
    if (event.type === 'bridge-update') {
      state.bridge = event.bridge || state.bridge
      const modalOpen = !$('#modalBackdrop').classList.contains('hidden')
      if (state.modalKind === 'bridge-task') {
        if (modalOpen) renderBridgeTaskModal()
        else if (state.bridge.task) openBridgeTaskModal()
      } else if (!modalOpen && state.route === 'settings' && state.settingsTab === 'assistant') {
        renderMain()
      }
      return
    }
    if (event.type === 'bridge-import-request' && event.request) {
      openBridgeImportModal(event.request)
      return
    }
    if (event.type === 'bridge-import-dismiss') {
      if (state.modalKind === 'bridge-import') {
        state.pendingImportRequestId = ''
        closeModal()
        showToast('导入确认已超时，已自动取消')
      }
      return
    }
    if (event.type === 'bridge-import-done') {
      const account = event.account || null
      const verification = event.verification || {}
      reload().then(() => {
        if (verification.verified) {
          showToast(`已从浏览器导入「${account?.alias || ''}」，只读验证通过`)
        } else {
          showToast(`已保存「${account?.alias || ''}」，但只读验证未通过`)
          if (account) showVerificationModal(account, { probes: verification.probes || [], error: verification.message || '' })
        }
      })
      return
    }
    if (event.type === 'bridge-import-error') {
      showToast(`浏览器导入失败：${event.error || '未知错误'}`)
      return
    }
    if (event.type === 'refresh') {
      const modalOpen = !$('#modalBackdrop').classList.contains('hidden')
      const cmdOpen = !$('#cmdBackdrop').classList.contains('hidden')
      reload(!modalOpen && !cmdOpen).then(() => {
        if (modalOpen || cmdOpen) updateChrome()
        if (state.drawerReleaseId) openReleaseDrawer(state.drawerReleaseId, false)
      })
    }
  }

  function renderMain() {
    const canvas = $('#mainCanvas')
    if (!canvas) return
    if (state.route === 'publish') renderPublish(canvas)
    else if (state.route === 'history') renderHistory(canvas)
    else if (state.route === 'apps') renderApps(canvas)
    else if (state.route === 'credentials') renderCredentials(canvas)
    else if (state.route === 'settings') renderSettings(canvas)
  }

  // ---------------------------------------------------------------------------
  // Publish workbench
  // ---------------------------------------------------------------------------
  function renderPublish(canvas) {
    const recent = state.releases.slice(0, 6)
    const previewCreds = state.accounts.slice(0, 4)
    const moreCreds = Math.max(0, state.accounts.length - 4)
    const completedCount = state.releases.filter((r) => r.status === 'completed' || r.status === 'partial').length
    const prefs = state.preferences

    canvas.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">发布新版本</h1>
          <p class="page-subtitle">拖入安装包，勾选目标应用商店，本地发布引擎并发提交</p>
        </div>
      </div>

      ${engineBanner()}

      <div class="publish-grid">
        <div class="publish-main">
          <section class="card dropzone-card" id="publishComposerCard">
            ${renderPublishComposerInner()}
          </section>

          <section class="card">
            <div class="card-head">
              <span class="card-title">最近发布</span>
              <button class="text-btn" id="goAllHistoryBtn" type="button">全部记录 →</button>
            </div>
            <div class="release-list">
              ${recent.length ? recent.map((r) => `
                <button class="release-row" data-open-release="${esc(r.id)}" type="button">
                  <div class="app-avatar sm" style="background:${esc(r.color || '#f97316')}">${esc(r.initial || 'A')}</div>
                  <div class="release-main">
                    <div class="release-title">
                      <span>${esc(r.appName)}</span>
                      <span class="release-ver">v${esc(r.version)}</span>
                      <span class="mono" style="font-size:11.5px;color:var(--fg-faint)">${esc(r.pkg)}</span>
                    </div>
                    <div class="release-sub">
                      <span>${esc(relativeTime(r.startedAt))} · ${esc(r.size || '—')}</span>
                      <span class="store-tag-row">
                        ${(r.pipeline || []).map((p) => `<span class="store-tag">${esc(storeName(p.storeId))}</span>`).join('')}
                      </span>
                    </div>
                  </div>
                  ${statusBadge(r.status)}
                </button>
              `).join('') : `<div class="empty-hint">还没有发布记录，拖入安装包开始第一次分发</div>`}
            </div>
          </section>
        </div>

        <aside class="publish-side">
          <section class="card">
            <div class="card-head">
              <span class="card-title">商店账号</span>
              <button class="text-btn" data-nav="credentials" type="button">管理</button>
            </div>
            <div class="card-body">
              ${previewCreds.length ? `
                <div class="mini-list">
                  ${previewCreds.map((c) => `
                    <div class="mini-cred-row">
                      <span class="mini-dot ${c.status === 'ok' ? 'ok' : c.status === 'error' ? 'error' : 'warn'}"></span>
                      <div class="mini-cred-label">
                        <span class="mini-cred-store">${esc(storeName(c.storeId))}</span>
                        <span class="mini-cred-alias">${esc(c.alias)}</span>
                      </div>
                      ${credStatusBadge(c.status)}
                    </div>
                  `).join('')}
                </div>
              ` : `<div class="empty-hint" style="padding:12px 0;">尚未配置商店账号</div>`}
              <div class="side-card-footer">
                <button class="text-btn" data-nav="credentials" type="button">${moreCreds > 0 ? `还有 ${moreCreds} 个 →` : '查看全部 →'}</button>
                <button class="text-btn" id="quickAddCredBtn" type="button">+ 添加</button>
              </div>
            </div>
          </section>

          <section class="card">
            <div class="card-head">
              <span class="card-title">应用</span>
              <button class="text-btn" data-nav="apps" type="button">商店版本与审核</button>
            </div>
            <div class="card-body" style="padding-top:10px;padding-bottom:10px;">
              ${state.apps.length ? state.apps.slice(0, 4).map((a) => `
                <button class="mini-app-row" data-nav="apps" type="button">
                  <div class="app-avatar sm" style="background:${esc(a.color || '#f97316')}">${esc(a.initial || 'A')}</div>
                  <div style="min-width:0;flex:1;">
                    <div class="mini-app-name">${esc(a.name)}</div>
                    <div class="mini-app-pkg">${esc(a.pkg)}</div>
                  </div>
                  <span class="pill pill-neutral">${esc(a.platform)}</span>
                </button>
              `).join('') : `<div class="empty-hint" style="padding:12px 0;">发布后自动收录应用</div>`}
            </div>
          </section>

          <section class="card">
            <div class="card-head">
              <span class="card-title">本地工作台状态</span>
              <button class="text-btn" data-nav="settings" type="button">设置</button>
            </div>
            <div class="card-body">
              <div class="env-stat-row">
                <span>内置发布引擎</span>
                <span>${state.engine.available ? `v${esc(state.engine.version)}` : '不可用'}</span>
              </div>
              <div class="env-stat-row">
                <span>上传全局超时</span>
                <span>${esc(prefs.timeoutMin)} 分钟</span>
              </div>
              <div class="env-stat-row">
                <span>本地归档占用</span>
                <span>${esc(formatBytes(state.archive?.bytes || 0))}</span>
              </div>
              <div class="env-stat-row">
                <span>累计本地分发</span>
                <span>${completedCount} 次</span>
              </div>
              <div class="progress-track" style="margin-top:10px;">
                <div class="progress-fill" style="width: ${state.engine.available ? 100 : 0}%;"></div>
              </div>
              <div style="margin-top:8px;font-size:11.5px;color:var(--fg-muted);display:flex;justify-content:space-between;">
                <span>网络：${prefs.useProxy ? '本地代理' : '直连商店 API'}</span>
                <span class="mono" style="color:var(--accent)">${state.engine.available ? 'READY' : 'OFFLINE'}</span>
              </div>
            </div>
          </section>
        </aside>
      </div>
    `

    bindPublishEvents(canvas)
  }

  function renderPublishComposerInner() {
    if (state.activeJobReleaseId) {
      const job = state.releases.find((r) => r.id === state.activeJobReleaseId)
      if (job) {
        const done = job.status !== 'running'
        const statusText = job.status === 'completed' ? '分发完成' : job.status === 'partial' ? '部分成功' : job.status === 'failed' ? '分发失败' : job.status === 'cancelled' ? '已取消' : '正在分发'
        return `
          <div class="pipeline-box">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;">
              <div style="display:flex;align-items:center;gap:10px;">
                <div class="app-avatar sm" style="background:${esc(job.color || '#f97316')}">${esc(job.initial || 'A')}</div>
                <div>
                  <div style="font-size:14px;font-weight:700;">${statusText} ${esc(job.appName)} v${esc(job.version)}</div>
                  <div style="font-size:12px;color:var(--fg-muted);" class="mono">${esc(job.pkg)} · ${esc(job.size || '—')} · ${job.pipeline.length} 个商店${job.options?.dryRun ? ' · 仅校验' : ''}${job.options?.sandbox ? ' · 沙箱' : ''}</div>
                </div>
              </div>
              ${done
                ? `<div style="display:flex;gap:8px;">
                     <button class="btn btn-secondary btn-sm" id="viewJobDetailBtn" type="button">查看详情</button>
                     <button class="btn btn-primary btn-sm" id="resetComposerBtn" type="button">发布下一个</button>
                   </div>`
                : `<div style="display:flex;align-items:center;gap:8px;">
                     <span class="pill pill-info">并发上传中…</span>
                     <button class="btn btn-secondary btn-sm" id="cancelJobBtn" type="button">取消任务</button>
                   </div>`}
            </div>
            ${job.pipeline.map((it) => `
              <div class="pipeline-item">
                <div class="pipeline-item-top">
                  <div style="display:flex;align-items:center;gap:8px;">
                    <strong>${esc(storeName(it.storeId))}</strong>
                    <span style="font-size:12px;color:var(--fg-muted);">${esc(it.stepText || '准备上传…')}</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;">
                    <span class="mono" style="font-size:11.5px;color:var(--fg-muted);">${Math.round(Number(it.progress) || 0)}%</span>
                    ${statusBadge(it.status, it.label)}
                  </div>
                </div>
                <div class="progress-track">
                  <div class="progress-fill ${it.status === 'failed' || it.status === 'cancelled' ? 'is-error' : ''}" style="width:${Math.min(100, Math.max(0, Number(it.progress) || 0))}%"></div>
                </div>
                ${it.error ? `<div class="field-hint" style="margin-top:6px;color:var(--error);">${esc(it.error)}</div>` : ''}
              </div>
            `).join('')}
          </div>
        `
      }
      state.activeJobReleaseId = null
    }

    if (!state.loadedPkg) {
      return `
        <div class="dropzone ${state.inspecting ? 'is-busy' : ''}" id="dropzoneArea" tabindex="0" role="button" aria-label="拖入或选择安装包">
          <div class="dropzone-icon">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M12 12v9"/><path d="m16 16-4-4-4 4"/></svg>
          </div>
          <div class="dropzone-title">${state.inspecting ? '正在解析安装包…' : '把安装包拖到这里'}</div>
          <div class="dropzone-sub">
            或 <span class="link-like">选择本地文件</span> · .apk / .aab / 鸿蒙 .app · 本地解析并计算 SHA-256，不经第三方中转
          </div>
          <div class="engine-hint-bar">
            <span>内置引擎</span>
            <span class="mono">发布引擎 ${state.engine.available ? 'v' + esc(state.engine.version) : '不可用'}</span>
            <span>·</span>
            <span>凭证通过 stdin 传入，不写入磁盘</span>
          </div>
        </div>
      `
    }

    const pkg = state.loadedPkg
    const compatAccounts = compatibleAccounts(pkg.platform, pkg.ext)
    const selected = state.selectedStoreIds
    const hasOppo = selected.includes('oppo')

    return `
      <div class="pkg-banner">
        <div class="app-avatar" style="background:${esc(pkg.color || '#f97316')}">${esc(pkg.initial || 'A')}</div>
        <div class="pkg-info">
          <div class="pkg-title-row">
            <span class="pkg-name">${esc(pkg.appName)}</span>
            <span class="pill pill-success">v${esc(pkg.version)} (build ${esc(pkg.build)})</span>
            <span class="pill pill-neutral mono">${esc(pkg.ext)}</span>
          </div>
          <div class="pkg-meta">
            <span class="mono">${esc(pkg.pkg)}</span>
            <span>·</span>
            <span>${esc(pkg.size)}</span>
            <span>·</span>
            <span>${esc(pkg.abi)}</span>
            <span>·</span>
            <span class="mono" title="${esc(pkg.sha256)}">SHA-256: ${esc(shortHash(pkg.sha256))}</span>
          </div>
          <div class="field-hint" style="margin-top:2px;">${esc(pkg.fileName || pkg.filePath)}</div>
        </div>
        <button class="btn btn-secondary btn-sm" id="clearPkgBtn" type="button">更换安装包</button>
      </div>

      <div style="margin-top:16px;">
        <div class="section-label">
          <span>勾选目标应用商店 (${selected.length} 已选)</span>
          <button class="text-btn" id="toggleAllStoresBtn" type="button">全选可用商店</button>
        </div>
        ${compatAccounts.length ? `
          <div class="store-select-grid">
            ${compatAccounts.map((c) => {
              const st = storeInfo(c.storeId)
              const disabled = c.status !== 'ok'
              const checked = selected.includes(c.storeId)
              const sub = disabled ? (c.status === 'error' ? '凭证异常，请先验证' : '凭证待验证') : c.alias
              return `
                <button class="store-check-card ${checked ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''}" data-toggle-store="${esc(c.storeId)}" data-disabled="${disabled}" type="button" title="${esc(c.statusMessage || '')}">
                  <span class="store-checkbox">${checked ? '✓' : ''}</span>
                  <div style="min-width:0;flex:1;">
                    <div class="store-check-name">${esc(st.name)}</div>
                    <div class="store-check-sub">${esc(sub)}</div>
                  </div>
                </button>
              `
            }).join('')}
          </div>
        ` : `
          <div class="card" style="padding:18px;text-align:center;">
            <div class="field-hint" style="margin-bottom:10px;">没有兼容当前安装包类型的商店账号（${esc(pkg.ext)}）</div>
            <button class="btn btn-primary btn-sm" data-nav="credentials" type="button">去添加商店账号</button>
          </div>
        `}
      </div>

      <div class="form-grid-2" style="margin-top:16px;">
        <div class="field">
          <label for="releaseNotesInput">更新日志 (What's New)</label>
          <textarea class="textarea" id="releaseNotesInput" placeholder="填写本次版本更新说明（大多数商店要求必填）">${esc(state.releaseNotes)}</textarea>
        </div>
        <div class="field">
          <label for="releaseModeSelect">发布方式</label>
          <select class="select" id="releaseModeSelect">
            <option value="immediate" ${state.releaseMode === 'immediate' ? 'selected' : ''}>审核通过后立即全量发布</option>
            <option value="scheduled" ${state.releaseMode === 'scheduled' ? 'selected' : ''}>定时发布（指定时间）</option>
          </select>
          ${state.releaseMode === 'scheduled' ? `
            <input class="input" type="datetime-local" id="releaseTimeInput" value="${esc(state.releaseTime)}" style="margin-top:6px;" />
            <div class="field-hint">支持定时发布的商店会按指定时间发布，其余商店立即发布</div>
          ` : ''}
          <div style="margin-top:8px;display:flex;flex-direction:column;gap:6px;">
            <label class="check-inline">
              <input type="checkbox" id="chkDryRun" ${state.dryRun ? 'checked' : ''} />
              <span>仅校验配置与安装包（--dry-run，不上传）</span>
            </label>
            <label class="check-inline">
              <input type="checkbox" id="chkSandbox" ${state.sandbox ? 'checked' : ''} />
              <span>沙箱模式（仅 vivo 沙箱真实调用，其余仅校验）</span>
            </label>
            <label class="check-inline">
              <input type="checkbox" id="chkArchiveCopy" ${state.archiveCopy ? 'checked' : ''} />
              <span>归档安装包副本到本地（便于失败重试）</span>
            </label>
          </div>
          ${hasOppo ? `
            <div class="field" style="margin-top:4px;">
              <label for="oppoTestDescInput">OPPO 测试附加说明（可选）</label>
              <input class="input" id="oppoTestDescInput" placeholder="测试账号 demo / 123456" value="${esc(state.oppoTestDesc)}" />
            </div>
          ` : ''}
        </div>
      </div>

      <div class="composer-footer">
        <span style="font-size:12px;color:var(--fg-muted);">将由内置发布引擎本机直连各商店开放平台提交，全局超时 ${esc(state.preferences.timeoutMin)} 分钟</span>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-secondary" id="clearPkgBtn2" type="button">取消</button>
          <button class="btn btn-accent" id="startPublishBtn" type="button" ${selected.length === 0 || state.starting || !state.engine.available ? 'disabled' : ''}>
            ${state.starting ? '正在启动…' : `一键分发到 ${selected.length} 个商店`}
          </button>
        </div>
      </div>
    `
  }

  function bindPublishEvents(canvas) {
    $$('[data-nav]', canvas).forEach((el) => el.addEventListener('click', () => navigate(el.dataset.nav)))
    $('#goAllHistoryBtn', canvas)?.addEventListener('click', () => navigate('history'))
    $('#quickAddCredBtn', canvas)?.addEventListener('click', () => openCredModal())
    $$('[data-open-release]', canvas).forEach((btn) => btn.addEventListener('click', () => openReleaseDrawer(btn.dataset.openRelease)))

    const dz = $('#dropzoneArea', canvas)
    if (dz) {
      dz.addEventListener('click', () => pickPackage())
      dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-dragover') })
      dz.addEventListener('dragleave', () => dz.classList.remove('is-dragover'))
      dz.addEventListener('drop', (e) => {
        e.preventDefault()
        dz.classList.remove('is-dragover')
        const file = e.dataTransfer.files[0]
        if (file) loadDroppedFile(file)
      })
    }

    $('#clearPkgBtn', canvas)?.addEventListener('click', () => { state.loadedPkg = null; state.selectedStoreIds = []; renderMain() })
    $('#clearPkgBtn2', canvas)?.addEventListener('click', () => { state.loadedPkg = null; state.selectedStoreIds = []; renderMain() })

    $$('[data-toggle-store]', canvas).forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.disabled === 'true') {
          showToast('该商店凭证尚未通过验证，请先在商店账号页完成验证')
          return
        }
        const sid = btn.dataset.toggleStore
        if (state.selectedStoreIds.includes(sid)) {
          state.selectedStoreIds = state.selectedStoreIds.filter((x) => x !== sid)
        } else {
          state.selectedStoreIds.push(sid)
        }
        renderMain()
      })
    })

    $('#toggleAllStoresBtn', canvas)?.addEventListener('click', () => {
      const pkg = state.loadedPkg
      if (!pkg) return
      const valid = compatibleAccounts(pkg.platform, pkg.ext).filter((c) => c.status === 'ok').map((c) => c.storeId)
      state.selectedStoreIds = state.selectedStoreIds.length === valid.length ? [] : valid
      renderMain()
    })

    $('#releaseNotesInput', canvas)?.addEventListener('input', (e) => { state.releaseNotes = e.target.value })
    $('#releaseModeSelect', canvas)?.addEventListener('change', (e) => {
      state.releaseMode = e.target.value
      renderMain()
    })
    $('#releaseTimeInput', canvas)?.addEventListener('input', (e) => { state.releaseTime = e.target.value })
    $('#chkDryRun', canvas)?.addEventListener('change', (e) => {
      state.dryRun = e.target.checked
      if (state.dryRun) {
        state.sandbox = false
        const sb = $('#chkSandbox', canvas)
        if (sb) sb.checked = false
      }
    })
    $('#chkSandbox', canvas)?.addEventListener('change', (e) => {
      state.sandbox = e.target.checked
      if (state.sandbox) {
        state.dryRun = false
        const dr = $('#chkDryRun', canvas)
        if (dr) dr.checked = false
      }
    })
    $('#chkArchiveCopy', canvas)?.addEventListener('change', (e) => { state.archiveCopy = e.target.checked })
    $('#oppoTestDescInput', canvas)?.addEventListener('input', (e) => { state.oppoTestDesc = e.target.value })

    $('#startPublishBtn', canvas)?.addEventListener('click', startPublish)
    $('#resetComposerBtn', canvas)?.addEventListener('click', () => {
      state.activeJobReleaseId = null
      state.loadedPkg = null
      state.selectedStoreIds = []
      state.releaseNotes = ''
      state.releaseTime = ''
      state.releaseMode = 'immediate'
      state.dryRun = false
      state.sandbox = false
      state.archiveCopy = false
      state.oppoTestDesc = ''
      renderMain()
    })
    $('#viewJobDetailBtn', canvas)?.addEventListener('click', () => {
      if (state.activeJobReleaseId) openReleaseDrawer(state.activeJobReleaseId)
    })
    $('#cancelJobBtn', canvas)?.addEventListener('click', async () => {
      if (!state.activeJobReleaseId) return
      try {
        await api.cancelPublish(state.activeJobReleaseId)
        showToast('已取消分发任务')
        await reload()
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
  }

  async function pickPackage() {
    if (state.inspecting) return
    state.inspecting = true
    renderMain()
    try {
      const pkg = await api.choosePackage()
      if (pkg) loadPackageIntoComposer(pkg)
    } catch (error) {
      showToast(friendlyError(error))
    } finally {
      state.inspecting = false
      renderMain()
    }
  }

  async function loadDroppedFile(file) {
    if (state.inspecting) return
    state.inspecting = true
    renderMain()
    try {
      const pkg = await api.inspectDrop(file)
      if (pkg) loadPackageIntoComposer(pkg)
    } catch (error) {
      showToast(friendlyError(error))
    } finally {
      state.inspecting = false
      renderMain()
    }
  }

  function loadPackageIntoComposer(pkg) {
    state.loadedPkg = pkg
    state.selectedStoreIds = compatibleAccounts(pkg.platform, pkg.ext)
      .filter((c) => c.status === 'ok')
      .map((c) => c.storeId)
    state.oppoTestDesc = ''
    state.activeJobReleaseId = null
    showToast(`已解析安装包：${pkg.appName} v${pkg.version}`)
    renderMain()
  }

  async function startPublish() {
    if (!state.loadedPkg || state.selectedStoreIds.length === 0 || state.starting) return
    if (state.releaseMode === 'scheduled' && !state.releaseTime) {
      showToast('请选择定时发布时间')
      return
    }
    state.starting = true
    renderMain()
    try {
      const result = await api.startPublish({
        pkg: state.loadedPkg,
        stores: state.selectedStoreIds,
        notes: state.releaseNotes,
        releaseTime: state.releaseMode === 'scheduled' && state.releaseTime ? new Date(state.releaseTime).toISOString() : '',
        dryRun: state.dryRun,
        sandbox: state.sandbox,
        oppoTestDesc: state.oppoTestDesc,
        archiveCopy: state.archiveCopy
      })
      state.activeJobReleaseId = result.releaseId
      state.starting = false
      await reload()
    } catch (error) {
      state.starting = false
      showToast(friendlyError(error))
      renderMain()
    }
  }

  // ---------------------------------------------------------------------------
  // History
  // ---------------------------------------------------------------------------
  function historyMatches(release, filter, query) {
    const matchesFilter = filter === 'all' ||
      (filter === 'failed' ? (release.status === 'failed' || release.status === 'cancelled') : release.status === filter)
    if (!matchesFilter) return false
    if (!query) return true
    const q = query.toLowerCase()
    return String(release.appName || '').toLowerCase().includes(q) ||
      String(release.pkg || '').toLowerCase().includes(q) ||
      String(release.version || '').includes(q)
  }

  function renderHistory(canvas) {
    const counts = {
      all: state.releases.length,
      running: state.releases.filter((r) => r.status === 'running').length,
      completed: state.releases.filter((r) => r.status === 'completed').length,
      partial: state.releases.filter((r) => r.status === 'partial').length,
      failed: state.releases.filter((r) => r.status === 'failed' || r.status === 'cancelled').length
    }
    const filtered = state.releases.filter((r) => historyMatches(r, state.historyFilter, state.historyQuery))
    const tabs = [
      ['all', '全部', counts.all],
      ['running', '进行中', counts.running],
      ['completed', '已完成', counts.completed],
      ['partial', '部分成功', counts.partial],
      ['failed', '失败 / 取消', counts.failed]
    ]

    canvas.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">发布记录</h1>
          <p class="page-subtitle">${counts.all} 条本地记录 · ${counts.running} 进行中 · 含 CLI 本地历史</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary" id="syncHistoryBtn" type="button">同步 CLI 历史</button>
          <button class="btn btn-primary" id="histNewPubBtn" type="button">+ 发布新版本</button>
        </div>
      </div>

      ${engineBanner()}

      <div class="filter-bar">
        <div class="pill-tabs">
          ${tabs.map(([k, label, cnt]) => `
            <button class="pill-tab ${state.historyFilter === k ? 'active' : ''}" data-hfilter="${k}" type="button">
              <span>${label}</span><span class="cnt">${cnt}</span>
            </button>
          `).join('')}
        </div>
        <input class="input" id="historySearchInput" style="width:240px;height:32px;" placeholder="搜索应用名、包名或版本号…" value="${esc(state.historyQuery)}" />
      </div>

      <div class="card" style="overflow:hidden;">
        <table class="data-table">
          <thead>
            <tr>
              <th>应用 / 版本</th>
              <th>包名</th>
              <th>目标商店</th>
              <th>状态</th>
              <th>大小</th>
              <th>时间</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length ? filtered.map((r) => `
              <tr data-open-release="${esc(r.id)}">
                <td>
                  <div style="display:flex;align-items:center;gap:10px;">
                    <div class="app-avatar sm" style="background:${esc(r.color || '#f97316')}">${esc(r.initial || 'A')}</div>
                    <div>
                      <div style="font-weight:600;">${esc(r.appName)} <span class="mono" style="font-size:12px;color:var(--fg-muted)">v${esc(r.version)}</span></div>
                      <div class="mono" style="font-size:11px;color:var(--fg-faint)">build ${esc(r.build || '—')}</div>
                    </div>
                  </div>
                </td>
                <td class="mono" style="color:var(--fg-secondary);font-size:12.5px;">${esc(r.pkg)}</td>
                <td>
                  <div class="store-tag-row">
                    ${(r.pipeline || []).map((p) => `<span class="store-tag">${esc(storeName(p.storeId))}</span>`).join('')}
                  </div>
                </td>
                <td>${statusBadge(r.status)}</td>
                <td class="mono" style="font-size:12.5px;color:var(--fg-secondary);">${esc(r.size || '—')}</td>
                <td class="mono" style="font-size:12px;color:var(--fg-muted);">${esc(formatTime(r.startedAt))}</td>
              </tr>
            `).join('') : `
              <tr><td colspan="6" style="text-align:center;padding:40px;color:var(--fg-muted);">没有匹配的发布记录</td></tr>
            `}
          </tbody>
        </table>
      </div>
    `

    $('#histNewPubBtn', canvas).addEventListener('click', () => navigate('publish'))
    $('#syncHistoryBtn', canvas).addEventListener('click', async () => {
      try {
        const result = await api.syncHistory()
        showToast(result.imported > 0 ? `已从 CLI 历史导入 ${result.imported} 条记录` : '没有新的 CLI 历史记录')
        await reload()
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
    $$('[data-hfilter]', canvas).forEach((b) => b.addEventListener('click', () => {
      state.historyFilter = b.dataset.hfilter
      renderMain()
    }))
    $('#historySearchInput', canvas).addEventListener('input', (e) => {
      state.historyQuery = e.target.value
      renderMain()
      const inp = $('#historySearchInput')
      if (inp) {
        inp.focus()
        inp.setSelectionRange(inp.value.length, inp.value.length)
      }
    })
    $$('[data-open-release]', canvas).forEach((tr) => tr.addEventListener('click', () => openReleaseDrawer(tr.dataset.openRelease)))
  }

  function openReleaseDrawer(releaseId, show = true) {
    const r = state.releases.find((x) => x.id === releaseId)
    if (!r) return
    state.drawerReleaseId = releaseId
    const drawer = $('#detailDrawer')
    const running = r.status === 'running'
    const totalDuration = formatDuration(r.durationMs)
    const optionTags = []
    if (r.options?.dryRun) optionTags.push('仅校验 dry-run')
    if (r.options?.sandbox) optionTags.push('沙箱模式')
    if (r.options?.releaseTime) optionTags.push(`定时发布 ${formatTime(r.options.releaseTime)}`)
    if (r.options?.imported) optionTags.push('CLI 历史导入')

    drawer.innerHTML = `
      <div class="drawer-head">
        <div style="display:flex;align-items:center;gap:12px;">
          <div class="app-avatar" style="background:${esc(r.color || '#f97316')}">${esc(r.initial || 'A')}</div>
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <h2 style="font-size:16px;font-weight:700;">${esc(r.appName)} v${esc(r.version)}</h2>
              ${statusBadge(r.status)}
            </div>
            <div class="mono" style="font-size:12px;color:var(--fg-muted);margin-top:2px;">
              ${esc(r.pkg)} · build ${esc(r.build || '—')} · ${esc(r.size || '—')}
            </div>
          </div>
        </div>
        <button class="btn btn-ghost btn-sm" id="closeDrawerBtn" type="button">关闭</button>
      </div>

      <div class="drawer-body">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-radius:10px;background:var(--bg-subtle);border:1px solid var(--border);font-size:13px;gap:10px;flex-wrap:wrap;">
          <span>分发商店数：<strong>${(r.pipeline || []).length}</strong></span>
          <span class="mono" style="color:var(--fg-muted);">总耗时 ${esc(totalDuration)}</span>
          ${running ? `<button class="btn btn-secondary btn-sm" id="drawerCancelBtn" type="button">取消任务</button>` : ''}
        </div>

        ${optionTags.length ? `<div class="store-tag-row">${optionTags.map((t) => `<span class="pill pill-neutral">${esc(t)}</span>`).join('')}</div>` : ''}

        <div>
          <div class="section-label"><span>DISTRIBUTION PIPELINE · 分发流水线</span></div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${(r.pipeline || []).map((p, idx) => `
              <div style="padding:11px 13px;border-radius:10px;border:1px solid var(--border);background:var(--bg-card);">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                  <div style="display:flex;align-items:center;gap:9px;">
                    <span class="mono" style="font-size:11px;color:var(--fg-faint);">${pad2(idx + 1)}</span>
                    <strong>${esc(storeName(p.storeId))}</strong>
                    ${p.stepText ? `<span style="font-size:11.5px;color:var(--fg-muted);">${esc(p.stepText)}</span>` : ''}
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;">
                    <span class="mono" style="font-size:11.5px;color:var(--fg-muted);">${esc(formatDuration(p.durationMs))}</span>
                    ${statusBadge(p.status, p.label)}
                  </div>
                </div>
                ${p.error ? `
                  <div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:var(--error-bg);color:var(--error);font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
                    <span style="word-break:break-word;">${esc(p.error)}</span>
                    ${!running && p.status === 'failed' && r.filePath ? `<button class="btn btn-secondary btn-sm" data-retry-store="${esc(p.storeId)}" type="button">重试</button>` : ''}
                  </div>
                ` : ''}
              </div>
            `).join('')}
          </div>
        </div>

        <div>
          <div class="section-label"><span>RELEASE NOTES · 更新日志</span></div>
          <div style="padding:12px 14px;border-radius:10px;border:1px solid var(--border);font-size:13px;white-space:pre-line;color:var(--fg-secondary);">${esc(r.notes || '（未填写更新日志）')}</div>
        </div>

        <div>
          <div class="section-label"><span>ACTIVITY · 活动时间线</span></div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${(r.timeline || []).map((t) => `
              <div style="display:flex;justify-content:space-between;gap:12px;font-size:12.5px;">
                <span>${esc(t.label)}</span>
                <span class="mono" style="color:var(--fg-muted);white-space:nowrap;">${esc(formatTime(t.time))}</span>
              </div>
            `).join('')}
          </div>
        </div>

        <div>
          <div class="section-label"><span>LOCAL ENGINE LOG · 本地传输日志</span></div>
          <pre class="log-terminal">${esc((r.logs || []).join('\n') || '暂无日志')}</pre>
        </div>
      </div>

      <div class="drawer-foot">
        <span class="mono" style="font-size:11.5px;color:var(--fg-muted);">ID: ${esc(r.id)}</span>
        <button class="btn btn-secondary btn-sm" id="closeDrawerBtn2" type="button">关闭</button>
      </div>
    `

    if (show) $('#drawerBackdrop').classList.remove('hidden')
    $('#closeDrawerBtn', drawer).addEventListener('click', closeDrawer)
    $('#closeDrawerBtn2', drawer).addEventListener('click', closeDrawer)
    $('#drawerCancelBtn', drawer)?.addEventListener('click', async () => {
      try {
        await api.cancelPublish(r.id)
        showToast('已取消分发任务')
        await reload()
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
    $$('[data-retry-store]', drawer).forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true
        try {
          await api.retryRelease({ releaseId: r.id, stores: [btn.dataset.retryStore] })
          showToast(`已重新提交 ${storeName(btn.dataset.retryStore)}`)
          await reload()
          openReleaseDrawer(r.id, false)
        } catch (error) {
          btn.disabled = false
          showToast(friendlyError(error))
        }
      })
    })
  }

  function closeDrawer() {
    state.drawerReleaseId = null
    $('#drawerBackdrop').classList.add('hidden')
  }

  // ---------------------------------------------------------------------------
  // Apps
  // ---------------------------------------------------------------------------
  function renderApps(canvas) {
    const groups = [...new Set(state.apps.map((a) => a.group || '默认分组'))]
    const filteredApps = state.appsGroupFilter === 'all'
      ? state.apps
      : state.apps.filter((a) => (a.group || '默认分组') === state.appsGroupFilter)
    const grouped = groups
      .filter((g) => state.appsGroupFilter === 'all' || g === state.appsGroupFilter)
      .map((g) => ({ name: g, items: filteredApps.filter((a) => (a.group || '默认分组') === g) }))

    canvas.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">应用</h1>
          <p class="page-subtitle">${state.apps.length} 个本地管理应用 · 追踪各应用商店版本与审核状态</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary" id="refreshAllAppsBtn" type="button" ${state.auditing ? 'disabled' : ''}>${state.auditing ? '正在刷新…' : '刷新全部审核状态'}</button>
          <button class="btn btn-primary" id="addAppBtn" type="button">+ 手动添加应用</button>
        </div>
      </div>

      ${engineBanner()}

      <div class="filter-bar">
        <div class="pill-tabs">
          <button class="pill-tab ${state.appsGroupFilter === 'all' ? 'active' : ''}" data-agroup="all" type="button">
            <span>全部</span><span class="cnt">${state.apps.length}</span>
          </button>
          ${groups.map((g) => `
            <button class="pill-tab ${state.appsGroupFilter === g ? 'active' : ''}" data-agroup="${esc(g)}" type="button">
              <span>${esc(g)}</span><span class="cnt">${state.apps.filter((a) => (a.group || '默认分组') === g).length}</span>
            </button>
          `).join('')}
        </div>
      </div>

      ${state.apps.length === 0 ? `
        <div class="card"><div class="empty-hint">还没有应用。发布安装包后会自动收录，也可以手动添加。</div></div>
      ` : grouped.map((grp) => `
        <section class="group-section">
          <div class="group-header">
            <span class="group-name">${esc(grp.name)}</span>
            <span class="pill pill-neutral">${grp.items.length}</span>
          </div>
          <div class="apps-grid">
            ${grp.items.map((app) => {
              const matrix = appStoreMatrix(app)
              return `
                <article class="card app-card">
                  <div class="app-card-top">
                    <div class="app-card-id">
                      <div class="app-avatar" style="background:${esc(app.color || '#f97316')}">${esc(app.initial || 'A')}</div>
                      <div>
                        <div class="app-card-name">${esc(app.name)}</div>
                        <div class="app-card-pkg">${esc(app.pkg)}</div>
                      </div>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;">
                      <span class="pill pill-neutral">${esc(app.platform)}</span>
                      <button class="btn btn-ghost btn-sm" data-toggle-app="${esc(app.id)}" type="button">${app.enabled === false ? '已禁用' : '已启用'}</button>
                    </div>
                  </div>

                  <div class="matrix-box">
                    <div class="matrix-head">
                      <span>商店版本 · 审核状态</span>
                      <button class="text-btn" data-refresh-app="${esc(app.id)}" type="button">刷新</button>
                    </div>
                    <div class="matrix-list">
                      ${matrix.length ? matrix.map((s) => `
                        <div class="matrix-row" title="${esc(s.note || '')}">
                          <div>
                            <span class="matrix-store">${esc(storeName(s.storeId))}</span>
                            <span class="matrix-ver">${esc(s.version)}</span>
                          </div>
                          <button type="button" data-store-note="${encodeURIComponent(storeName(s.storeId) + ' · ' + s.version + '：' + (s.note || '无附加说明'))}">
                            ${statusBadge(s.status)}
                          </button>
                        </div>
                      `).join('') : `<div class="field-hint" style="grid-column:1/-1;">未配置兼容的商店账号，或平台暂不支持审核查询</div>`}
                    </div>
                  </div>

                  <div class="app-card-actions">
                    <button class="btn btn-primary btn-sm" data-pub-app="${esc(app.id)}" type="button">发布新版本</button>
                    <button class="btn btn-secondary btn-sm" data-listing-app="${esc(app.id)}" type="button">商店资料</button>
                    <button class="btn btn-secondary btn-sm" data-edit-app="${esc(app.id)}" type="button">编辑应用</button>
                    <button class="btn btn-secondary btn-sm" data-copy-pkg="${esc(app.pkg)}" type="button">复制包名</button>
                  </div>
                </article>
              `
            }).join('')}
          </div>
        </section>
      `).join('')}
    `

    $$('[data-agroup]', canvas).forEach((b) => b.addEventListener('click', () => {
      state.appsGroupFilter = b.dataset.agroup
      renderMain()
    }))
    $('#refreshAllAppsBtn', canvas)?.addEventListener('click', async () => {
      if (state.auditing) return
      state.auditing = true
      renderMain()
      try {
        const result = await api.auditAll()
        if (result.skipped) {
          showToast('审核状态刷新正在进行中')
        } else if (result.errors?.length) {
          showToast(`已刷新 ${result.ok}/${result.apps} 个应用，${result.errors.length} 个失败：${result.errors[0].error}`)
        } else if (result.apps === 0) {
          showToast('没有可查询的应用（请先配置商店账号并发布应用）')
        } else {
          showToast(`已刷新 ${result.ok} 个应用的审核状态`)
        }
      } catch (error) {
        showToast(friendlyError(error))
      } finally {
        state.auditing = false
        await reload()
      }
    })
    $('#addAppBtn', canvas)?.addEventListener('click', () => openAppModal())

    $$('[data-refresh-app]', canvas).forEach((b) => b.addEventListener('click', async () => {
      const app = state.apps.find((a) => a.id === b.dataset.refreshApp)
      if (!app) return
      b.disabled = true
      try {
        await api.auditApp({ pkg: app.pkg, platform: app.platform, appName: app.name })
        showToast(`已刷新「${app.name}」的各商店审核状态`)
      } catch (error) {
        showToast(friendlyError(error))
      } finally {
        await reload()
      }
    }))

    $$('[data-store-note]', canvas).forEach((b) => b.addEventListener('click', () => {
      showToast(decodeURIComponent(b.dataset.storeNote))
    }))

    $$('[data-toggle-app]', canvas).forEach((b) => b.addEventListener('click', async () => {
      const app = state.apps.find((a) => a.id === b.dataset.toggleApp)
      if (!app) return
      try {
        await api.saveApp({ id: app.id, name: app.name, pkg: app.pkg, platform: app.platform, group: app.group, enabled: app.enabled === false })
        await reload()
      } catch (error) {
        showToast(friendlyError(error))
      }
    }))

    $$('[data-pub-app]', canvas).forEach((b) => b.addEventListener('click', () => {
      const app = state.apps.find((a) => a.id === b.dataset.pubApp)
      navigate('publish')
      if (app) showToast(`请拖入「${app.name}」的安装包`)
    }))

    $$('[data-edit-app]', canvas).forEach((b) => b.addEventListener('click', () => {
      const app = state.apps.find((a) => a.id === b.dataset.editApp)
      if (app) openAppModal(app)
    }))

    $$('[data-copy-pkg]', canvas).forEach((b) => b.addEventListener('click', async () => {
      try {
        await api.copy(b.dataset.copyPkg)
        showToast('已复制包名')
      } catch (error) {
        showToast(friendlyError(error))
      }
    }))

    $$('[data-listing-app]', canvas).forEach((b) => b.addEventListener('click', async () => {
      const app = state.apps.find((a) => a.id === b.dataset.listingApp)
      if (!app) return
      b.disabled = true
      const oldText = b.textContent
      b.textContent = '读取中…'
      try {
        const report = await api.fetchListing({ pkg: app.pkg, platform: app.platform })
        openListingModal(app, report)
      } catch (error) {
        showToast(friendlyError(error))
      } finally {
        b.disabled = false
        b.textContent = oldText
      }
    }))
  }

  function openListingModal(app, report) {
    const stores = report?.stores || []
    const body = stores.length ? stores.map((s) => {
      const st = storeInfo(s.store)
      if (!s.supported) {
        return `
          <div class="listing-store-block">
            <div class="listing-store-title"><span>${esc(st.name)}</span><span class="pill pill-neutral">不支持查询</span></div>
          </div>
        `
      }
      if (s.error) {
        return `
          <div class="listing-store-block">
            <div class="listing-store-title"><span>${esc(st.name)}</span>${statusBadge('error')}</div>
            <div class="field-hint" style="color:var(--error);">${esc(s.error)}</div>
          </div>
        `
      }
      const parts = []
      if (s.brief) parts.push(`<div><strong style="font-size:12px;">一句话介绍</strong><div class="listing-text">${esc(s.brief)}</div></div>`)
      if (s.description) parts.push(`<div><strong style="font-size:12px;">长描述</strong><div class="listing-text">${esc(s.description)}</div></div>`)
      parts.push(`<div class="field-hint">图标：${s.icon ? '已配置' : '未返回'} · 截图：${Array.isArray(s.screenshots) ? s.screenshots.length : 0} 张</div>`)
      if (Array.isArray(s.unavailable) && s.unavailable.length) parts.push(`<div class="field-hint">商店未返回：${esc(s.unavailable.join(', '))}</div>`)
      if (Array.isArray(s.notes) && s.notes.length) parts.push(`<div class="field-hint">${s.notes.map((n) => esc(n)).join('；')}</div>`)
      return `
        <div class="listing-store-block">
          <div class="listing-store-title"><span>${esc(st.name)}</span><span class="pill pill-success">已读取</span></div>
          ${parts.join('')}
        </div>
      `
    }).join('') : `<div class="empty-hint">没有可读取的商店资料</div>`
    openModal(`商店资料 · ${app.name}`, body, `<button class="btn btn-secondary" id="modalCancelBtn" type="button">关闭</button>`, { wide: true })
    $('#modalCancelBtn').addEventListener('click', closeModal)
  }

  function openAppModal(existing) {
    const isEdit = Boolean(existing)
    openModal(
      isEdit ? `编辑应用 · ${existing.name}` : '手动添加应用',
      `
        <div class="form-grid-2">
          <div class="field">
            <label>应用名称</label>
            <input class="input" id="newAppName" placeholder="例如：车e兴 商户版" value="${esc(existing?.name || '')}" />
          </div>
          <div class="field">
            <label>平台类型</label>
            <select class="select" id="newAppPlatform">
              <option value="Android" ${(existing?.platform || 'Android') === 'Android' ? 'selected' : ''}>Android</option>
              <option value="HarmonyOS" ${existing?.platform === 'HarmonyOS' ? 'selected' : ''}>HarmonyOS</option>
              <option value="iOS" ${existing?.platform === 'iOS' ? 'selected' : ''}>iOS</option>
            </select>
          </div>
        </div>
        <div class="form-grid-2">
          <div class="field">
            <label>包名 / Bundle ID</label>
            <input class="input mono" id="newAppPkg" placeholder="com.company.app" value="${esc(existing?.pkg || '')}" ${isEdit ? 'disabled' : ''} />
          </div>
          <div class="field">
            <label>归属分组</label>
            <input class="input" id="newAppGroup" value="${esc(existing?.group || '默认分组')}" />
          </div>
        </div>
        <div class="field">
          <label>应用描述</label>
          <textarea class="textarea" id="newAppDesc" placeholder="可选">${esc(existing?.description || '')}</textarea>
        </div>
      `,
      `<button class="btn btn-secondary" id="modalCancelBtn" type="button">取消</button>
       <button class="btn btn-accent" id="confirmAddAppBtn" type="button">${isEdit ? '保存更改' : '添加应用'}</button>`
    )
    $('#modalCancelBtn').addEventListener('click', closeModal)
    $('#confirmAddAppBtn').addEventListener('click', async () => {
      const name = $('#newAppName').value.trim()
      const pkg = $('#newAppPkg').value.trim()
      if (!name || !pkg) {
        showToast('请填写应用名称与包名')
        return
      }
      const btn = $('#confirmAddAppBtn')
      btn.disabled = true
      try {
        await api.saveApp({
          id: existing?.id,
          name,
          pkg,
          platform: $('#newAppPlatform').value,
          group: $('#newAppGroup').value.trim() || '默认分组',
          description: $('#newAppDesc').value,
          color: existing?.color,
          enabled: existing?.enabled
        })
        closeModal()
        await reload()
        showToast(isEdit ? `已更新应用「${name}」` : `已添加应用「${name}」`)
      } catch (error) {
        btn.disabled = false
        showToast(friendlyError(error))
      }
    })
  }

  // ---------------------------------------------------------------------------
  // Credentials
  // ---------------------------------------------------------------------------
  function renderCredentials(canvas) {
    const groups = [...new Set(state.accounts.map((c) => c.group || '默认分组'))]
    const counts = {
      all: state.accounts.length,
      ok: state.accounts.filter((c) => c.status === 'ok').length,
      pending: state.accounts.filter((c) => c.status === 'pending').length,
      error: state.accounts.filter((c) => c.status === 'error').length
    }
    const filtered = state.accounts.filter((c) => {
      if (state.credStatusFilter === 'pending' && c.status !== 'pending') return false
      if (state.credStatusFilter === 'ok' && c.status !== 'ok') return false
      if (state.credStatusFilter === 'error' && c.status !== 'error') return false
      if (state.credGroupFilter !== 'all' && (c.group || '默认分组') !== state.credGroupFilter) return false
      return true
    })

    canvas.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">商店账号</h1>
          <p class="page-subtitle">各应用商店开放平台的 API 凭证，发布时经 stdin 传给发布引擎 · 加密保存在本机系统钥匙串</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary" id="importFromBrowserBtn" type="button">从浏览器导入</button>
          <button class="btn btn-primary" id="addCredPageBtn" type="button">+ 添加商店账号</button>
        </div>
      </div>

      ${engineBanner()}

      <div class="filter-bar">
        <div class="pill-tabs">
          <button class="pill-tab ${state.credStatusFilter === 'all' ? 'active' : ''}" data-cstatus="all" type="button">全部 <span class="cnt">${counts.all}</span></button>
          <button class="pill-tab ${state.credStatusFilter === 'ok' ? 'active' : ''}" data-cstatus="ok" type="button">可用 <span class="cnt">${counts.ok}</span></button>
          <button class="pill-tab ${state.credStatusFilter === 'pending' ? 'active' : ''}" data-cstatus="pending" type="button">待验证 <span class="cnt">${counts.pending}</span></button>
          <button class="pill-tab ${state.credStatusFilter === 'error' ? 'active' : ''}" data-cstatus="error" type="button">异常 <span class="cnt">${counts.error}</span></button>
        </div>
        <div class="pill-tabs">
          <button class="pill-tab ${state.credGroupFilter === 'all' ? 'active' : ''}" data-cgroup="all" type="button">全部分组</button>
          ${groups.map((g) => `<button class="pill-tab ${state.credGroupFilter === g ? 'active' : ''}" data-cgroup="${esc(g)}" type="button">${esc(g)}</button>`).join('')}
        </div>
      </div>

      <div class="card" style="overflow:hidden;">
        ${filtered.length ? filtered.map((c) => {
          const st = storeInfo(c.storeId)
          const pkgList = [...new Set([...(c.packageNames || []), c.packageName].filter(Boolean))]
          return `
            <div class="cred-row">
              <div class="cred-left">
                <div class="store-badge-icon" style="background:${st.bg};color:${st.color};">${esc(st.short)}</div>
                <div style="min-width:0;">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <span style="font-weight:600;font-size:14px;">${esc(c.alias)}</span>
                    ${credStatusBadge(c.status)}
                    <span class="pill pill-neutral">${esc(c.group || '默认分组')}</span>
                  </div>
                  <div style="font-size:12px;color:var(--fg-muted);margin-top:2px;">
                    ${esc(st.name)} · ${esc(c.summary || '已配置凭证')} · 最近使用 ${esc(c.lastUsed ? formatDate(c.lastUsed) : '未使用')}
                  </div>
                  ${pkgList.length ? `<div class="field-hint" style="margin-top:3px;">包名：<span class="mono">${esc(pkgList.join('、'))}</span></div>` : ''}
                  ${c.status === 'error' && c.statusMessage ? `<div class="field-hint" style="color:var(--error);margin-top:3px;">${esc(c.statusMessage)}</div>` : ''}
                </div>
              </div>
              <div class="cred-actions">
                <button class="btn btn-secondary btn-sm" data-verify-cred="${esc(c.id)}" type="button">${c.status === 'ok' ? '测试连通' : '立即验证'}</button>
                <button class="btn btn-ghost btn-sm" data-edit-cred="${esc(c.id)}" type="button">编辑</button>
                <button class="btn btn-ghost btn-sm" style="color:var(--error);" data-del-cred="${esc(c.id)}" type="button">删除</button>
              </div>
            </div>
          `
        }).join('') : `<div class="empty-hint">${state.accounts.length === 0 ? '还没有配置商店账号，点击右上角「添加商店账号」开始' : '没有匹配的商店账号'}</div>`}
      </div>
    `

    $('#addCredPageBtn', canvas).addEventListener('click', () => openCredModal())
    $('#importFromBrowserBtn', canvas).addEventListener('click', () => openBrowserImportModal())
    $$('[data-cstatus]', canvas).forEach((b) => b.addEventListener('click', () => { state.credStatusFilter = b.dataset.cstatus; renderMain() }))
    $$('[data-cgroup]', canvas).forEach((b) => b.addEventListener('click', () => { state.credGroupFilter = b.dataset.cgroup; renderMain() }))

    $$('[data-verify-cred]', canvas).forEach((b) => b.addEventListener('click', async () => {
      const c = state.accounts.find((x) => x.id === b.dataset.verifyCred)
      if (!c) return
      b.disabled = true
      b.textContent = '验证中…'
      try {
        const result = await api.verifyAccount(c.id)
        await reload()
        showVerificationModal(result.account, result)
        if (result.account?.status === 'ok') showToast(`「${c.alias}」连通性校验通过`)
        else showToast(`「${c.alias}」校验未通过`)
      } catch (error) {
        showToast(friendlyError(error))
        await reload()
      }
    }))

    $$('[data-edit-cred]', canvas).forEach((b) => b.addEventListener('click', () => {
      const c = state.accounts.find((x) => x.id === b.dataset.editCred)
      if (c) openCredModal(c)
    }))

    $$('[data-del-cred]', canvas).forEach((b) => b.addEventListener('click', () => {
      const c = state.accounts.find((x) => x.id === b.dataset.delCred)
      if (!c) return
      openModal(
        `删除商店账号 · ${c.alias}`,
        `<div style="font-size:13px;color:var(--fg-secondary);line-height:1.6;">确定从本地密钥库移除「${esc(c.alias)}」吗？<br/>移除后该商店将无法用于发布与审核查询，此操作不可恢复。</div>`,
        `<button class="btn btn-secondary" id="modalCancelBtn" type="button">取消</button>
         <button class="btn btn-danger-soft" id="confirmDelCredBtn" type="button">确认删除</button>`
      )
      $('#modalCancelBtn').addEventListener('click', closeModal)
      $('#confirmDelCredBtn').addEventListener('click', async () => {
        try {
          await api.deleteAccount(c.id)
          closeModal()
          await reload()
          showToast(`已从本地密钥库移除「${c.alias}」`)
        } catch (error) {
          showToast(friendlyError(error))
        }
      })
    }))
  }

  function renderCredFieldInputs(storeId, values) {
    const fields = schemaFields(storeId)
    if (!fields.length) return `<div class="field-hint">该商店暂无额外配置字段</div>`
    return fields.map((field) => {
      const key = field.key
      const value = values?.[key] ?? ''
      const label = FIELD_LABELS[key] || key
      const hint = field.desc ? `<div class="field-hint">${esc(field.desc)}</div>` : ''
      const req = field.required ? '<span class="field-required">*</span>' : ''
      let control
      if (FILE_FIELDS.has(key)) {
        control = `
          <div class="input-with-btn">
            <input class="input mono" data-field="${esc(key)}" id="cf_${esc(key)}" value="${esc(value)}" placeholder="文件路径" />
            <button class="btn btn-secondary btn-sm" data-pick-file="${esc(key)}" type="button">选择文件</button>
          </div>
        `
      } else if (TEXTAREA_FIELDS.has(key)) {
        control = `<textarea class="textarea textarea-mono" data-field="${esc(key)}" id="cf_${esc(key)}" placeholder="${esc(key)}">${esc(value)}</textarea>`
      } else if (SECRET_FIELDS.has(key)) {
        control = `<input class="input mono" type="password" data-field="${esc(key)}" id="cf_${esc(key)}" value="${esc(value)}" autocomplete="new-password" />`
      } else {
        control = `<input class="input mono" data-field="${esc(key)}" id="cf_${esc(key)}" value="${esc(value)}" />`
      }
      return `
        <div class="field">
          <label for="cf_${esc(key)}">${esc(label)}${req} <span class="mono" style="font-weight:400;color:var(--fg-faint);font-size:11px;">${esc(key)}</span></label>
          ${control}
          ${hint}
        </div>
      `
    }).join('')
  }

  async function openCredModal(existing) {
    let values = {}
    if (existing) {
      try { values = await api.accountFields(existing.id) } catch (_) { values = {} }
    }
    const schemas = orderedSchemas()
    if (!schemas.length) {
      showToast('未加载到商店配置信息，请检查发布引擎')
      return
    }
    const defaultStore = existing?.storeId || schemas[0].name
    const defaultGroup = existing?.group || state.accounts[0]?.group || '默认分组'
    const defaultPackages = existing
      ? [...new Set([...(existing.packageNames || []), existing.packageName].filter(Boolean))]
      : []
    const groupOptions = [...new Set([
      '默认分组',
      ...state.accounts.map((c) => c.group || '默认分组'),
      ...(state.apps || []).map((a) => a.group).filter(Boolean),
      defaultGroup
    ])]

    openModal(
      existing ? `编辑商店账号 · ${existing.alias}` : '添加商店账号',
      `
        <div class="form-grid-2">
          <div class="field">
            <label for="credStoreSel">应用商店平台</label>
            <select class="select" id="credStoreSel" ${existing ? 'disabled' : ''}>
              ${schemas.map((s) => `<option value="${esc(s.name)}" ${defaultStore === s.name ? 'selected' : ''}>${esc(storeName(s.name))} (${esc(s.name)})</option>`).join('')}
            </select>
            ${existing ? `<div class="field-hint">编辑时不可更换平台；如需更换请新建账号</div>` : ''}
          </div>
          <div class="field">
            <label for="credAliasInp">账号备注名称</label>
            <input class="input" id="credAliasInp" placeholder="如：华为账号-视博" value="${esc(existing?.alias || '')}" />
          </div>
        </div>
        <div class="field">
          <label for="credGroupSel">归属分组</label>
          <select class="select" id="credGroupSel">
            ${groupOptions.map((g) => `<option value="${esc(g)}" ${defaultGroup === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}
            <option value="__new__">+ 新建分组…</option>
          </select>
          <input class="input" id="credGroupInp" placeholder="输入新的分组名称" value="" style="display:none;margin-top:8px;" />
          <div class="field-hint">${existing ? '更换分组不会重新校验凭证' : '可选择已有分组，或新建分组'}</div>
        </div>
        <div class="field">
          <label for="credPackageNamesInp">绑定包名（可添加多个）</label>
          <textarea class="textarea textarea-mono" id="credPackageNamesInp" rows="3" placeholder="每行一个包名，如：&#10;com.example.app&#10;com.example.app.pad">${esc(defaultPackages.join('\n'))}</textarea>
          <div class="field-hint">每行填写一个包名，也可用逗号分隔；用于标记该账号可发布的多个应用包</div>
        </div>
        <div id="credFieldsContainer" style="display:flex;flex-direction:column;gap:12px;">
          ${renderCredFieldInputs(defaultStore, values)}
        </div>
        <div class="field-hint">密钥只保存在本机，由系统钥匙串加密；发布时通过 stdin 传给发布引擎，不会写入配置文件。</div>
      `,
      `<button class="btn btn-secondary" id="modalCancelBtn" type="button">取消</button>
       <button class="btn btn-accent" id="saveCredBtn" type="button">${existing ? '保存并验证' : '加密保存并验证'}</button>`,
      { wide: true }
    )

    const container = $('#credFieldsContainer')
    const bindPickButtons = () => {
      $$('[data-pick-file]', container).forEach((btn) => {
        btn.addEventListener('click', async () => {
          const key = btn.dataset.pickFile
          try {
            const picked = await api.chooseFile({ title: `选择 ${FIELD_LABELS[key] || key}` })
            if (picked) {
              const input = $(`[data-field="${key}"]`, container)
              if (input) input.value = picked
            }
          } catch (error) {
            showToast(friendlyError(error))
          }
        })
      })
    }
    bindPickButtons()

    const storeSel = $('#credStoreSel')
    storeSel.addEventListener('change', () => {
      container.innerHTML = renderCredFieldInputs(storeSel.value, {})
      bindPickButtons()
    })

    const groupSel = $('#credGroupSel')
    const groupInp = $('#credGroupInp')
    groupSel.addEventListener('change', () => {
      const isNew = groupSel.value === '__new__'
      groupInp.style.display = isNew ? '' : 'none'
      if (isNew) { groupInp.value = ''; groupInp.focus() }
    })

    $('#modalCancelBtn').addEventListener('click', closeModal)
    $('#saveCredBtn').addEventListener('click', async () => {
      const storeId = storeSel.value
      const alias = $('#credAliasInp').value.trim()
      if (groupSel.value === '__new__' && !groupInp.value.trim()) {
        showToast('请输入新的分组名称')
        groupInp.focus()
        return
      }
      const group = groupSel.value === '__new__' ? groupInp.value.trim() : groupSel.value
      const packageNames = $('#credPackageNamesInp').value.split(/[\s,，;；]+/).map((s) => s.trim()).filter(Boolean)
      const fields = {}
      $$('[data-field]', container).forEach((el) => { fields[el.dataset.field] = el.value })
      const btn = $('#saveCredBtn')
      btn.disabled = true
      btn.textContent = '保存中…'
      try {
        if (existing && storeId === existing.storeId && alias === (existing.alias || '')) {
          const schemaKeys = schemaFields(existing.storeId).map((f) => f.key)
          const fieldsUnchanged = schemaKeys.every((k) => String(fields[k] ?? '').trim() === String(values?.[k] ?? '').trim())
          const hasExtraFields = Object.keys(values || {}).some((k) => !schemaKeys.includes(k) && String(values[k] ?? '').trim())
          if (fieldsUnchanged && !hasExtraFields) {
            const updated = await api.updateAccountMeta(existing.id, { group, packageNames })
            closeModal()
            await reload()
            if ((existing.group || '默认分组') !== (updated?.group || group)) {
              showToast(`已将「${existing.alias}」移至分组「${updated?.group || group}」`)
            } else {
              showToast(`已保存「${existing.alias}」的账号信息`)
            }
            return
          }
        }
        const result = await api.saveAccount({ id: existing?.id, storeId, alias, group, packageNames, fields })
        closeModal()
        await reload()
        if (result.verification?.error) {
          showToast(`已保存「${result.account.alias}」，但连通性校验未通过`)
          showVerificationModal(result.account, result.verification)
        } else {
          showToast(`已保存并验证「${result.account.alias}」`)
        }
      } catch (error) {
        btn.disabled = false
        btn.textContent = existing ? '保存并验证' : '加密保存并验证'
        showToast(friendlyError(error))
      }
    })
  }

  function showVerificationModal(account, verification) {
    if (!account) return
    const ok = account.status === 'ok'
    const probes = verification?.probes || []
    const body = `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <strong style="font-size:14px;">${esc(account.alias)}</strong>
        <span class="pill pill-neutral">${esc(storeName(account.storeId))}</span>
        ${credStatusBadge(account.status)}
      </div>
      <div class="field-hint">${esc(account.statusMessage || verification?.error || (ok ? '连通性校验通过' : '校验未通过'))}</div>
      ${probes.length ? `
        <div class="probe-list">
          ${probes.map((p) => {
            const pill = p.status === 'ok' ? statusBadge('approved', '通过') : p.status === 'fail' ? statusBadge('failed', '失败') : statusBadge('idle', '跳过')
            const msg = p.error || p.detail || ''
            return `
              <div class="probe-row">
                <div style="min-width:0;">
                  <strong>${esc(p.name)}</strong>
                  ${msg ? `<div class="field-hint" style="${p.status === 'fail' ? 'color:var(--error);' : ''}">${esc(msg)}</div>` : ''}
                </div>
                ${pill}
              </div>
            `
          }).join('')}
        </div>
      ` : ''}
    `
    openModal(`凭证校验 · ${account.alias}`, body, `<button class="btn btn-secondary" id="modalCancelBtn" type="button">关闭</button>`, { wide: true })
    $('#modalCancelBtn').addEventListener('click', closeModal)
  }

  // ---------------------------------------------------------------------------
  // Browser assistant import
  // ---------------------------------------------------------------------------
  function bridgeStoreLabel(platform) {
    const found = (state.bridge.stores || []).find((s) => s.id === platform)
    return found?.name || storeName(platform)
  }

  function bridgeStoreConsole(platform) {
    const found = (state.bridge.stores || []).find((s) => s.id === platform)
    return found?.consoleUrl || ''
  }

  function openBrowserImportModal() {
    const b = state.bridge || {}
    const stores = (b.stores || []).filter((s) => state.schemas.length === 0 || state.schemas.some((sc) => sc.name === s.id))
    if (!stores.length) {
      showToast('未加载到可用的商店配置，请检查发布引擎')
      return
    }
    const pkgs = [...new Set(state.apps.map((a) => a.pkg).filter(Boolean))]
    const selectedPkg = state.loadedPkg?.pkg || pkgs[0] || ''
    const defaultStore = stores.some((s) => s.id === state.accounts[0]?.storeId) ? state.accounts[0].storeId : stores[0].id
    const bridgeWarn = !b.running
      ? `<div class="banner-warn" style="margin-bottom:0;">浏览器桥接服务未启动：${esc(b.error || '请确认端口 43728 未被占用后重启应用')}</div>`
      : ''
    openModal(
      '从浏览器导入商店账号',
      `
        ${bridgeWarn}
        <div class="field-hint">桌面端会生成一条「获取任务」；在 Chrome 安装并连接「发版台助手」后，扩展会自动采集密钥并回传到这里确认保存，密钥无需复制粘贴。</div>
        <div class="form-grid-2">
          <div class="field">
            <label for="bridgeStoreSel">应用商店渠道</label>
            <select class="select" id="bridgeStoreSel">
              ${stores.map((s) => `<option value="${esc(s.id)}" ${s.id === defaultStore ? 'selected' : ''}>${esc(s.name)} (${esc(s.id)})</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="bridgePkgInp">目标应用包名<span class="field-required">*</span></label>
            <input class="input mono" id="bridgePkgInp" list="bridgePkgList" placeholder="如 com.example.app" value="${esc(selectedPkg)}" autocomplete="off" />
            <datalist id="bridgePkgList">${pkgs.map((p) => `<option value="${esc(p)}"></option>`).join('')}</datalist>
            <div class="field-hint">账号按包名绑定，助手会优先采集该应用的凭据</div>
          </div>
        </div>
        <div class="form-grid-2">
          <div class="field" id="bridgeAppIdField" style="display:none;">
            <label for="bridgeAppIdInp">App ID（应用宝必填）<span class="field-required">*</span></label>
            <input class="input mono" id="bridgeAppIdInp" placeholder="数字 App ID" autocomplete="off" />
            <div class="field-hint">应用宝按「包名 + App ID」绑定，助手可在应用列表页自动匹配</div>
          </div>
          <div class="field">
            <label for="bridgeLabelInp">账号备注名称</label>
            <input class="input" id="bridgeLabelInp" placeholder="留空则使用默认名称" autocomplete="off" />
          </div>
        </div>
      `,
      `<button class="btn btn-secondary" id="modalCancelBtn" type="button">取消</button>
       <button class="btn btn-accent" id="startBridgeImportBtn" type="button">生成获取任务</button>`,
      { wide: true, kind: 'bridge-import-wizard' }
    )
    const storeSel = $('#bridgeStoreSel')
    const appIdField = $('#bridgeAppIdField')
    const syncFields = () => { appIdField.style.display = storeSel.value === 'tencent' ? '' : 'none' }
    syncFields()
    storeSel.addEventListener('change', syncFields)
    $('#modalCancelBtn').addEventListener('click', closeModal)
    $('#startBridgeImportBtn').addEventListener('click', async () => {
      const platform = storeSel.value
      const packageName = $('#bridgePkgInp').value.trim()
      const appId = $('#bridgeAppIdInp').value.trim()
      const label = $('#bridgeLabelInp').value.trim()
      if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)) {
        showToast('请填写有效的目标应用包名（如 com.example.app）')
        return
      }
      if (platform === 'tencent' && !/^\d+$/.test(appId)) {
        showToast('应用宝需要填写数字格式的 App ID')
        return
      }
      const btn = $('#startBridgeImportBtn')
      btn.disabled = true
      btn.textContent = '正在创建任务…'
      try {
        const task = await api.bridgeCreateTask({ platform, packageName, appId, label })
        state.bridge = { ...state.bridge, task }
        closeModal()
        openBridgeTaskModal()
      } catch (error) {
        btn.disabled = false
        btn.textContent = '生成获取任务'
        showToast(friendlyError(error))
      }
    })
  }

  function openBridgeTaskModal() {
    const task = state.bridge?.task
    if (!task) {
      if (state.modalKind === 'bridge-task') {
        closeModal()
        showToast('获取任务已过期或已取消')
      }
      return
    }
    const storeLabel = bridgeStoreLabel(task.platform)
    const b = state.bridge
    const pairCode = b.pairCode
    const pairedCount = b.pairedCount || 0
    const pairBlock = pairedCount > 0
      ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><span class="pill pill-success">已连接 ${pairedCount} 个浏览器助手</span><span class="field-hint">可直接在商店后台页面点击「一键获取并导入」</span></div>`
      : pairCode
        ? `
          <div class="bridge-code-row">
            <span class="bridge-code">${esc(pairCode)}</span>
            <button class="btn btn-secondary btn-sm" id="bridgeCopyCodeBtn" type="button">复制配对码</button>
            <button class="btn btn-ghost btn-sm" id="bridgeRegenCodeBtn" type="button">重新生成</button>
          </div>
          <div class="field-hint">有效期至 ${esc(formatTime(b.pairCodeExpiresAt))}，仅可使用一次。在商店后台页面的「发版台助手」面板中粘贴即可连接。</div>
        `
        : `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><button class="btn btn-primary btn-sm" id="bridgeGenCodeBtn" type="button">生成一次性配对码</button><span class="field-hint">先生成配对码，再到商店后台页面的「发版台助手」中粘贴连接</span></div>`
    openModal(
      `从浏览器导入 · ${storeLabel}`,
      `
        <div class="bridge-task-card">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="pill pill-neutral">${esc(storeLabel)}</span>
            <strong class="mono" style="font-size:13px;">${esc(task.packageName)}</strong>
            ${task.appId ? `<span class="pill pill-neutral mono">App ID ${esc(task.appId)}</span>` : ''}
            <span class="pill pill-neutral">${esc(task.label || '')}</span>
          </div>
          <div class="field-hint">任务编号 ${esc(task.id)} · 有效期至 ${esc(formatTime(task.expiresAt))}（30 分钟）</div>
        </div>
        <div class="field">
          <label>1. 浏览器助手连接桌面端</label>
          ${pairBlock}
        </div>
        <div class="field">
          <label>2. 在商店后台采集并回传</label>
          <ol class="bridge-steps">
            <li>Chrome 打开 <code>chrome://extensions</code>，开启「开发者模式」，点「加载已解压的扩展程序」选择插件目录（首次使用）。</li>
            <li>点击下方「打开商店后台」并登录，在页面右下角打开「发版台助手」面板，确认渠道与目标包名后点击一键获取。</li>
            <li>助手会把采集到的密钥发送到桌面端，桌面端弹出确认框后点击「加密导入并验证」。</li>
          </ol>
          <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-secondary btn-sm" id="bridgeOpenExtDirBtn" type="button">打开插件目录</button>
            <span class="field-hint" style="align-self:center;">${esc(state.paths.extensionDir || '')}</span>
          </div>
        </div>
      `,
      `<button class="btn btn-secondary" id="bridgeCancelTaskBtn" type="button">取消任务</button>
       <button class="btn btn-accent" id="bridgeOpenConsoleBtn" type="button">打开商店后台</button>`,
      { wide: true, kind: 'bridge-task' }
    )

    const bindCode = async () => {
      try {
        const result = await api.bridgeGeneratePairCode()
        state.bridge = { ...state.bridge, pairCode: result.code, pairCodeExpiresAt: result.expiresAt }
        renderBridgeTaskModal()
      } catch (error) {
        showToast(friendlyError(error))
      }
    }
    $('#bridgeGenCodeBtn')?.addEventListener('click', bindCode)
    $('#bridgeRegenCodeBtn')?.addEventListener('click', bindCode)
    $('#bridgeCopyCodeBtn')?.addEventListener('click', async () => {
      try {
        await api.copy(state.bridge.pairCode)
        showToast('配对码已复制')
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
    $('#bridgeOpenExtDirBtn')?.addEventListener('click', async () => {
      try { await api.openExtensionDir() } catch (error) { showToast(friendlyError(error)) }
    })
    $('#bridgeOpenConsoleBtn')?.addEventListener('click', () => {
      const url = bridgeStoreConsole(task.platform)
      if (url) api.openExternal(url).catch((error) => showToast(friendlyError(error)))
    })
    $('#bridgeCancelTaskBtn')?.addEventListener('click', async () => {
      try {
        await api.bridgeCancelTask()
        state.bridge = { ...state.bridge, task: null }
        closeModal()
        showToast('已取消浏览器获取任务')
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
  }
  function renderBridgeTaskModal() { openBridgeTaskModal() }

  function openBridgeImportModal(request) {
    state.pendingImportRequestId = request.requestId
    const storeLabel = request.storeName || bridgeStoreLabel(request.platform)
    const rows = [
      ['商店渠道', storeLabel],
      ['目标应用包名', request.packageName || '—'],
      ['App ID', request.appId || '—'],
      ['账号备注', request.label || '—'],
      ['来源', '发版台助手 · 浏览器采集']
    ]
    const fields = request.fields || []
    openModal(
      `浏览器导入确认 · ${storeLabel}`,
      `
        <div class="field-hint">浏览器助手请求将以下凭证加密导入本机。请核对渠道与目标包名，确认后立即保存并执行只读验证（不会修改商店线上内容）。</div>
        <dl class="bridge-kv">
          ${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd class="${k === '目标应用包名' ? 'mono' : ''}">${esc(v)}</dd>`).join('')}
        </dl>
        ${fields.length ? `
          <div class="bridge-field-list">
            ${fields.map((f) => `<div class="bridge-field-row"><span>${esc(f.label)}${f.secret ? ' · 已脱敏' : ''}</span><code>${esc(f.value)}</code></div>`).join('')}
          </div>
        ` : `<div class="empty-hint" style="padding:12px;">请求未携带字段，请确认助手版本与采集结果</div>`}
        <div class="field-hint">确认后将使用系统钥匙串加密保存到本机密钥库；同一商店已有账号时将以本次采集的凭证覆盖更新。</div>
      `,
      `<button class="btn btn-secondary" id="modalCancelBtn" type="button">取消</button>
       <button class="btn btn-accent" id="confirmBridgeImportBtn" type="button">加密导入并验证</button>`,
      { wide: true, kind: 'bridge-import' }
    )
    $('#modalCancelBtn').addEventListener('click', () => closeModal())
    $('#confirmBridgeImportBtn').addEventListener('click', async () => {
      const btn = $('#confirmBridgeImportBtn')
      btn.disabled = true
      btn.textContent = '正在提交…'
      const id = state.pendingImportRequestId
      state.pendingImportRequestId = ''
      try {
        await api.bridgeResolveImport({ requestId: id, accept: true })
        closeModal()
        showToast('正在加密保存并验证，请稍候…')
      } catch (error) {
        showToast(friendlyError(error))
        closeModal()
      }
    })
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------
  function renderSettings(canvas) {
    const prefs = state.preferences
    const tabs = [
      ['general', '常规与外观'],
      ['storage', '本地存储与引擎'],
      ['network', '网络与超时'],
      ['assistant', '浏览器助手'],
      ['vault', '密钥库与备份']
    ]

    let panelHtml = ''
    if (state.settingsTab === 'general') {
      const pollOptions = [5, 15, 30, 60]
      if (!pollOptions.includes(Number(prefs.reviewPollMin))) pollOptions.push(Number(prefs.reviewPollMin))
      pollOptions.sort((a, b) => a - b)
      panelHtml = `
        <div class="setting-row">
          <div>
            <div class="setting-title">外观主题</div>
            <div class="setting-desc">切换浅色或深色界面，适配长时间发版工作</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-sm ${state.theme === 'light' ? 'btn-primary' : 'btn-secondary'}" data-set-theme="light" type="button">浅色</button>
            <button class="btn btn-sm ${state.theme === 'dark' ? 'btn-primary' : 'btn-secondary'}" data-set-theme="dark" type="button">深色</button>
          </div>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">开机自动启动</div>
            <div class="setting-desc">登录系统后自动启动发版台（打包安装版本生效）</div>
          </div>
          <button class="switch ${prefs.launchAtLogin ? 'is-on' : ''}" data-toggle-pref="launchAtLogin" type="button"></button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">自动轮询商店审核结果</div>
            <div class="setting-desc">定期查询在审版本状态，审核通过或驳回时发送系统通知</div>
          </div>
          <button class="switch ${prefs.autoCheckReview ? 'is-on' : ''}" data-toggle-pref="autoCheckReview" type="button"></button>
        </div>
        ${prefs.autoCheckReview ? `
          <div class="setting-row">
            <div>
              <div class="setting-title">审核轮询间隔</div>
              <div class="setting-desc">每隔多少分钟自动检查一次审核状态</div>
            </div>
            <div class="settings-inline">
              <select class="select" id="reviewPollSelect">
                ${pollOptions.map((m) => `<option value="${m}" ${Number(prefs.reviewPollMin) === m ? 'selected' : ''}>${m} 分钟</option>`).join('')}
              </select>
            </div>
          </div>
        ` : ''}
        <div class="setting-row">
          <div>
            <div class="setting-title">分发完成系统通知</div>
            <div class="setting-desc">分发任务完成、部分成功或失败时发送系统通知</div>
          </div>
          <button class="switch ${prefs.notifyComplete ? 'is-on' : ''}" data-toggle-pref="notifyComplete" type="button"></button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">审核结果变更通知</div>
            <div class="setting-desc">自动轮询发现商店审核通过 / 驳回时发送系统通知</div>
          </div>
          <button class="switch ${prefs.notifyReview ? 'is-on' : ''}" data-toggle-pref="notifyReview" type="button"></button>
        </div>
      `
    } else if (state.settingsTab === 'storage') {
      panelHtml = `
        <div class="setting-row">
          <div>
            <div class="setting-title">本地安装包归档目录</div>
            <div class="setting-desc mono">${esc(prefs.archiveDir)}</div>
            <div class="setting-desc">当前占用 ${esc(formatBytes(state.archive?.bytes || 0))} · ${state.archive?.files || 0} 个文件 · 保留 ${esc(prefs.archiveKeepDays)} 天</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
            <button class="btn btn-secondary btn-sm" id="chooseArchiveDirBtn" type="button">选择目录</button>
            <button class="btn btn-secondary btn-sm" id="openArchiveDirBtn" type="button">打开目录</button>
            <button class="btn btn-secondary btn-sm" id="cleanCacheBtn" type="button">清理过期缓存</button>
          </div>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">内置发布引擎</div>
            <div class="setting-desc mono" style="word-break:break-all;">${esc(state.engine.path || '—')}</div>
            <div class="setting-desc">用于解析安装包、上传分发、审核查询、凭证体检与商店资料读取</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
            ${state.engine.available
              ? `<span class="pill pill-success mono">发布引擎 v${esc(state.engine.version)} ✓</span><span class="pill pill-neutral mono">${esc(state.engine.platform)}-${esc(state.engine.arch)}</span>`
              : `<span class="pill pill-error">引擎不可用</span>`}
          </div>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">本地数据目录</div>
            <div class="setting-desc mono">${esc(state.paths.userData || '')}</div>
            <div class="setting-desc">保存发布记录、应用列表、偏好设置与加密凭证</div>
          </div>
          <button class="btn btn-secondary btn-sm" id="openDataDirBtn" type="button">打开数据目录</button>
        </div>
      `
    } else if (state.settingsTab === 'network') {
      panelHtml = `
        <div class="setting-row">
          <div>
            <div class="setting-title">上传全局超时</div>
            <div class="setting-desc">单次上传任务的全局超时时间（--timeout，1 - 240 分钟）</div>
          </div>
          <div class="settings-inline">
            <input class="input mono" type="number" min="1" max="240" id="timeoutInput" value="${esc(prefs.timeoutMin)}" style="width:90px;" />
            <span style="font-size:12.5px;color:var(--fg-muted);">分钟</span>
          </div>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">启用本地 HTTP / SOCKS5 代理</div>
            <div class="setting-desc">通过 HTTP_PROXY / HTTPS_PROXY 环境变量传递给发布引擎，用于加速访问海外商店 API</div>
          </div>
          <button class="switch ${prefs.useProxy ? 'is-on' : ''}" data-toggle-pref="useProxy" type="button"></button>
        </div>
        ${prefs.useProxy ? `
          <div class="setting-row">
            <div style="flex:1;">
              <div class="setting-title">代理地址</div>
              <div class="setting-desc">例如 http://127.0.0.1:7890 或 socks5://127.0.0.1:1080</div>
              <input class="input mono" id="proxyUrlInput" value="${esc(prefs.proxyUrl)}" placeholder="http://127.0.0.1:7890" style="margin-top:8px;" />
            </div>
            <button class="btn btn-secondary btn-sm" id="saveProxyBtn" type="button">保存</button>
          </div>
        ` : ''}
        <div class="setting-row">
          <div>
            <div class="setting-title">并发提交</div>
            <div class="setting-desc">发布引擎会自动并发向所选商店提交，无需手动配置并发数</div>
          </div>
          <span class="pill pill-success">引擎自动并发</span>
        </div>
      `
    } else if (state.settingsTab === 'assistant') {
      const b = state.bridge || {}
      const pairCode = b.pairCode
      const pairedCount = b.pairedCount || 0
      const task = b.task
      panelHtml = `
        <div class="setting-row">
          <div>
            <div class="setting-title">本机浏览器桥接服务</div>
            <div class="setting-desc mono">http://127.0.0.1:${esc(b.port || 43728)}</div>
            <div class="setting-desc">「发版台助手」Chrome 扩展通过该地址把商店后台采集到的密钥回传到桌面端，仅监听本机回环地址</div>
            ${b.error ? `<div class="setting-desc" style="color:var(--error);">${esc(b.error)}</div>` : ''}
          </div>
          <div>${b.running ? '<span class="pill pill-success">运行中 ✓</span>' : '<span class="pill pill-error">未启动</span>'}</div>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">浏览器扩展目录</div>
            <div class="setting-desc mono" style="word-break:break-all;">${esc(state.paths.extensionDir || '—')}</div>
            <div class="setting-desc">Chrome 打开 chrome://extensions → 开启「开发者模式」→「加载已解压的扩展程序」→ 选择该目录</div>
          </div>
          <button class="btn btn-secondary btn-sm" id="openExtDirBtn" type="button">打开插件目录</button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">一次性配对码</div>
            <div class="setting-desc">${pairCode
              ? `在商店后台页面的「发版台助手」面板中粘贴配对码完成连接，有效期至 ${esc(formatTime(b.pairCodeExpiresAt))}，仅可使用一次`
              : '生成后 5 分钟内有效且仅可使用一次；重启发版台或浏览器后需要重新配对'}</div>
            ${pairCode
              ? `<div class="bridge-code-row">
                  <span class="bridge-code">${esc(pairCode)}</span>
                  <button class="btn btn-secondary btn-sm" id="copyPairCodeBtn" type="button">复制</button>
                  <button class="btn btn-ghost btn-sm" id="regenPairCodeBtn" type="button">重新生成</button>
                </div>`
              : `<div style="margin-top:10px;"><button class="btn btn-primary btn-sm" id="genPairCodeBtn" type="button">生成一次性配对码</button></div>`}
          </div>
          <div style="text-align:right;">${pairedCount > 0 ? `<span class="pill pill-success">已连接 ${pairedCount} 个助手</span>` : '<span class="pill pill-neutral">未连接</span>'}</div>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">浏览器助手连接</div>
            <div class="setting-desc">${pairedCount > 0 ? `当前有 ${pairedCount} 个浏览器扩展会话处于连接状态` : '尚未有浏览器扩展连接；连接后可在「商店账号」页发起自动导入'}</div>
          </div>
          <button class="btn btn-secondary btn-sm" id="revokeBridgeBtn" type="button" ${pairedCount > 0 ? '' : 'disabled'}>断开全部连接</button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">自动导入商店账号</div>
            <div class="setting-desc">${task
              ? `进行中的获取任务：${esc(storeName(task.platform))} · ${esc(task.packageName)}${task.appId ? ` · App ID ${esc(task.appId)}` : ''}`
              : '生成获取任务后，在商店后台使用助手采集密钥并回传桌面端确认保存'}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
            ${task ? `<button class="btn btn-ghost btn-sm" id="cancelBridgeTaskBtn" type="button">取消任务</button>` : ''}
            <button class="btn btn-primary btn-sm" id="openBrowserImportBtn" type="button">从浏览器导入</button>
          </div>
        </div>
      `
    } else {
      panelHtml = `
        <div class="setting-row">
          <div>
            <div class="setting-title">导出加密密钥库 (.shipdesk-vault)</div>
            <div class="setting-desc">将商店账号、加密凭证、应用配置与偏好打包为 AES-256-GCM 加密文件，方便换机迁移</div>
          </div>
          <button class="btn btn-secondary btn-sm" id="exportVaultBtn" type="button">导出加密备份</button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">导入密钥库备份</div>
            <div class="setting-desc">从本地 .shipdesk-vault 加密备份恢复商店账号与应用配置（将覆盖当前账号与应用）</div>
          </div>
          <button class="btn btn-secondary btn-sm" id="importVaultBtn" type="button">选择备份文件</button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">本地密钥库状态</div>
            <div class="setting-desc">${state.vaultMode === 'keychain' ? '由操作系统钥匙串（macOS Keychain / Windows DPAPI）加密保护' : '当前系统钥匙串不可用，凭证使用本地编码存储'}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${state.vaultMode === 'keychain' ? '<span class="pill pill-success">系统钥匙串 ✓</span>' : '<span class="pill pill-warning">基础保护</span>'}
            <span class="pill pill-neutral">${state.accounts.length} 个凭证</span>
          </div>
        </div>
      `
    }

    canvas.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">本地设置</h1>
          <p class="page-subtitle">桌面端偏好、本地存储、网络超时与离线密钥库管理（所有数据均保存在本机）</p>
        </div>
      </div>

      <div class="settings-layout">
        <div class="settings-nav">
          ${tabs.map(([k, label]) => `
            <button class="settings-tab ${state.settingsTab === k ? 'active' : ''}" data-stab="${k}" type="button">${label}</button>
          `).join('')}
        </div>
        <div class="card">
          <div class="card-body">${panelHtml}</div>
        </div>
      </div>
    `

    $$('[data-stab]', canvas).forEach((b) => b.addEventListener('click', () => { state.settingsTab = b.dataset.stab; renderMain() }))
    $$('[data-set-theme]', canvas).forEach((b) => b.addEventListener('click', async () => {
      await setTheme(b.dataset.setTheme)
      renderMain()
    }))
    $$('[data-toggle-pref]', canvas).forEach((b) => b.addEventListener('click', async () => {
      const key = b.dataset.togglePref
      try {
        await api.updatePrefs({ [key]: !state.preferences[key] })
        showToast('偏好设置已保存')
        await reload()
      } catch (error) {
        showToast(friendlyError(error))
      }
    }))
    $('#reviewPollSelect', canvas)?.addEventListener('change', async (e) => {
      try {
        await api.updatePrefs({ reviewPollMin: Number(e.target.value) })
        showToast('审核轮询间隔已更新')
        await reload()
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
    $('#timeoutInput', canvas)?.addEventListener('change', async (e) => {
      try {
        await api.updatePrefs({ timeoutMin: Number(e.target.value) })
        showToast('上传全局超时已更新')
        await reload()
      } catch (error) {
        showToast(friendlyError(error))
        await reload()
      }
    })
    $('#saveProxyBtn', canvas)?.addEventListener('click', async () => {
      const value = $('#proxyUrlInput', canvas)?.value.trim() || ''
      if (state.preferences.useProxy && value && !/^(https?|socks5?):\/\//i.test(value)) {
        showToast('代理地址需以 http://、https:// 或 socks5:// 开头')
        return
      }
      try {
        await api.updatePrefs({ proxyUrl: value })
        showToast('代理地址已保存')
        await reload()
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
    $('#chooseArchiveDirBtn', canvas)?.addEventListener('click', async () => {
      try {
        const picked = await api.chooseDirectory()
        if (!picked) return
        await api.updatePrefs({ archiveDir: picked })
        showToast('归档目录已更新')
        await reload()
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
    $('#openArchiveDirBtn', canvas)?.addEventListener('click', async () => {
      try { await api.openPath(state.preferences.archiveDir) } catch (error) { showToast(friendlyError(error)) }
    })
    $('#openDataDirBtn', canvas)?.addEventListener('click', async () => {
      try { await api.openPath(state.paths.userData) } catch (error) { showToast(friendlyError(error)) }
    })
    $('#cleanCacheBtn', canvas)?.addEventListener('click', async () => {
      try {
        const result = await api.cleanArchive()
        showToast(result.removed > 0 ? `已清理 ${result.removed} 个过期归档文件，释放 ${formatBytes(result.bytes)}` : '没有需要清理的过期归档文件')
        await reload()
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
    $('#exportVaultBtn', canvas)?.addEventListener('click', () => openPassphraseModal('export'))
    $('#importVaultBtn', canvas)?.addEventListener('click', () => openPassphraseModal('import'))
    const genPair = async () => {
      try {
        const result = await api.bridgeGeneratePairCode()
        state.bridge = { ...state.bridge, pairCode: result.code, pairCodeExpiresAt: result.expiresAt }
        renderMain()
      } catch (error) {
        showToast(friendlyError(error))
      }
    }
    $('#genPairCodeBtn', canvas)?.addEventListener('click', genPair)
    $('#regenPairCodeBtn', canvas)?.addEventListener('click', genPair)
    $('#copyPairCodeBtn', canvas)?.addEventListener('click', async () => {
      try {
        await api.copy(state.bridge.pairCode)
        showToast('配对码已复制')
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
    $('#revokeBridgeBtn', canvas)?.addEventListener('click', async () => {
      try {
        await api.bridgeRevoke()
        showToast('已断开全部浏览器助手连接')
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
    $('#openExtDirBtn', canvas)?.addEventListener('click', async () => {
      try { await api.openExtensionDir() } catch (error) { showToast(friendlyError(error)) }
    })
    $('#cancelBridgeTaskBtn', canvas)?.addEventListener('click', async () => {
      try {
        await api.bridgeCancelTask()
        showToast('已取消浏览器获取任务')
      } catch (error) {
        showToast(friendlyError(error))
      }
    })
    $('#openBrowserImportBtn', canvas)?.addEventListener('click', () => openBrowserImportModal())
  }

  function openPassphraseModal(mode) {
    const isExport = mode === 'export'
    openModal(
      isExport ? '导出加密密钥库' : '导入密钥库备份',
      `
        <div class="field-hint">${isExport
          ? '将使用密码通过 scrypt + AES-256-GCM 加密导出当前商店账号、凭证、应用与偏好设置，请牢记密码。'
          : '请选择 .shipdesk-vault 备份文件并输入导出时设置的密码。导入会覆盖当前账号与应用配置。'}</div>
        <div class="field">
          <label for="vaultPassInp">备份密码</label>
          <input class="input mono" type="password" id="vaultPassInp" placeholder="${isExport ? '至少 4 位' : '输入备份密码'}" autocomplete="new-password" />
        </div>
      `,
      `<button class="btn btn-secondary" id="modalCancelBtn" type="button">取消</button>
       <button class="btn btn-accent" id="confirmVaultBtn" type="button">${isExport ? '选择保存位置并导出' : '选择备份文件并导入'}</button>`
    )
    $('#modalCancelBtn').addEventListener('click', closeModal)
    $('#confirmVaultBtn').addEventListener('click', async () => {
      const passphrase = $('#vaultPassInp').value
      if (isExport && passphrase.length < 4) {
        showToast('备份密码至少 4 位')
        return
      }
      if (!isExport && !passphrase) {
        showToast('请输入备份密码')
        return
      }
      const btn = $('#confirmVaultBtn')
      btn.disabled = true
      try {
        const result = isExport ? await api.exportVault(passphrase) : await api.importVault(passphrase)
        if (result.canceled) {
          btn.disabled = false
          return
        }
        closeModal()
        if (isExport) {
          showToast(`已导出加密备份：${result.path}`)
        } else {
          showToast(`已导入 ${result.accounts} 个账号、${result.apps} 个应用`)
          await reload()
        }
      } catch (error) {
        btn.disabled = false
        showToast(friendlyError(error))
      }
    })
  }

  // ---------------------------------------------------------------------------
  // Modals & command palette
  // ---------------------------------------------------------------------------
  function openModal(title, bodyHtml, footHtml, options = {}) {
    const dialog = $('#modalDialog')
    state.modalKind = options.kind || ''
    dialog.classList.toggle('wide', Boolean(options.wide))
    dialog.innerHTML = `
      <div class="modal-head">
        <span class="modal-title">${esc(title)}</span>
        <button class="btn btn-ghost btn-sm" id="modalCloseX" type="button">✕</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-foot">${footHtml}</div>
    `
    $('#modalBackdrop').classList.remove('hidden')
    $('#modalCloseX').addEventListener('click', closeModal)
  }

  function closeModal() {
    if (state.modalKind === 'bridge-import' && state.pendingImportRequestId) {
      const requestId = state.pendingImportRequestId
      state.pendingImportRequestId = ''
      api.bridgeResolveImport({ requestId, accept: false }).catch(() => {})
    }
    state.modalKind = ''
    state.pendingImportRequestId = ''
    $('#modalBackdrop').classList.add('hidden')
    const dialog = $('#modalDialog')
    dialog.classList.remove('wide')
    dialog.innerHTML = ''
  }
  window.__closeModal = closeModal

  function openCmdPalette() {
    $('#cmdBackdrop').classList.remove('hidden')
    const inp = $('#cmdInput')
    inp.value = ''
    renderCmdResults('')
    setTimeout(() => inp.focus(), 10)
  }

  function closeCmdPalette() {
    $('#cmdBackdrop').classList.add('hidden')
  }

  function renderCmdResults(query) {
    const q = query.trim().toLowerCase()
    const actions = [
      { label: '前往：发布新版本', sub: '拖入安装包一键分发', run: () => navigate('publish') },
      { label: '前往：发布记录', sub: `${state.releases.length} 条本地记录`, run: () => navigate('history') },
      { label: '前往：应用管理与审核矩阵', sub: `${state.apps.length} 个应用`, run: () => navigate('apps') },
      { label: '前往：商店账号管理', sub: `${state.accounts.length} 个本地加密凭证`, run: () => navigate('credentials') },
      { label: '前往：本地设置', sub: '外观、存储、代理与密钥库备份', run: () => navigate('settings') },
      { label: '操作：切换浅色 / 深色主题', sub: `当前：${state.theme === 'dark' ? '深色' : '浅色'}`, run: () => { setTheme(state.theme === 'dark' ? 'light' : 'dark'); if (state.route === 'settings') renderMain() } },
      { label: '操作：添加商店账号', sub: '打开商店凭证配置向导', run: () => openCredModal() },
      { label: '操作：从浏览器导入商店账号', sub: '通过发版台助手自动采集并回传', run: () => openBrowserImportModal() },
      { label: '操作：同步 CLI 历史', sub: '导入本机 CLI 历史记录', run: async () => { try { const r = await api.syncHistory(); showToast(r.imported > 0 ? `已导入 ${r.imported} 条记录` : '没有新的 CLI 历史记录'); await reload() } catch (e) { showToast(friendlyError(e)) } } },
      ...state.apps.map((a) => ({ label: `应用：${a.name}`, sub: `${a.pkg} · ${a.platform}`, run: () => navigate('apps') })),
      ...state.releases.slice(0, 4).map((r) => ({ label: `记录：${r.appName} v${r.version}`, sub: `${r.pkg} · ${formatTime(r.startedAt)}`, run: () => openReleaseDrawer(r.id) }))
    ]
    const list = q ? actions.filter((a) => a.label.toLowerCase().includes(q) || a.sub.toLowerCase().includes(q)) : actions
    const container = $('#cmdResults')
    container.innerHTML = list.map((it, i) => `
      <button class="cmd-item" data-cmd-idx="${i}" type="button">
        <span>${esc(it.label)}</span>
        <span class="cmd-item-sub">${esc(it.sub)}</span>
      </button>
    `).join('') || `<div class="empty-hint">未找到匹配命令</div>`

    $$('[data-cmd-idx]', container).forEach((btn) => {
      btn.addEventListener('click', () => {
        closeCmdPalette()
        list[Number(btn.dataset.cmdIdx)].run()
      })
    })
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  async function boot() {
    document.body.dataset.platform = state.platform
    try {
      const snap = await api.state()
      applySnapshot(snap)
    } catch (error) {
      showToast(friendlyError(error))
    }
    applyTheme()

    $$('.nav-item').forEach((btn) => btn.addEventListener('click', () => navigate(btn.dataset.route)))

    $('#themeToggleBtn').addEventListener('click', async () => {
      await setTheme(state.theme === 'dark' ? 'light' : 'dark')
      if (state.route === 'settings') renderMain()
    })

    $('#queueIndicator').addEventListener('click', () => navigate('history'))

    $('#notifBtn').addEventListener('click', (e) => {
      e.stopPropagation()
      $('#notifPanel').classList.toggle('hidden')
    })
    $('#markAllReadBtn').addEventListener('click', async () => {
      try { await api.markNotificationsRead([]) } catch (_) {}
      state.notifications.forEach((n) => { n.unread = false })
      updateChrome()
    })
    document.addEventListener('click', (e) => {
      const panel = $('#notifPanel')
      if (!panel.classList.contains('hidden') && !panel.contains(e.target) && e.target !== $('#notifBtn')) {
        panel.classList.add('hidden')
      }
    })

    $('#drawerBackdrop').addEventListener('click', (e) => { if (e.target.id === 'drawerBackdrop') closeDrawer() })
    $('#modalBackdrop').addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') closeModal() })

    $('#cmdTrigger').addEventListener('click', openCmdPalette)
    $('#cmdBackdrop').addEventListener('click', (e) => { if (e.target.id === 'cmdBackdrop') closeCmdPalette() })
    $('#cmdInput').addEventListener('input', (e) => renderCmdResults(e.target.value))

    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if ($('#cmdBackdrop').classList.contains('hidden')) openCmdPalette()
        else closeCmdPalette()
      } else if (e.key === 'Escape') {
        closeCmdPalette()
        closeModal()
        closeDrawer()
        $('#notifPanel').classList.add('hidden')
      }
    })

    api.subscribe(handleEvent)
    updateChrome()
    renderMain()
  }

  boot()
})()
