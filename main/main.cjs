'use strict'

const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { randomUUID, randomBytes } = require('node:crypto')
const {
  app, BrowserWindow, ipcMain, dialog, shell, clipboard, safeStorage, Notification
} = require('electron')

const { createWorkspace, accountSummary, defaultPreferences } = require('./workspace.cjs')
const { inspectPackage } = require('./packages.cjs')
const engine = require('./engine.cjs')
const { createBridge } = require('./bridge.cjs')
const importer = require('./importer.cjs')

app.setName('发版台')

// 兼容曾用名 apkgo Desktop 的旧工作区数据：新目录没有数据时从旧目录复制
function migrateLegacyUserData() {
  try {
    const currentDir = app.getPath('userData')
    const legacyDir = path.join(app.getPath('appData'), 'apkgo Desktop')
    if (fs.existsSync(path.join(currentDir, 'state.json')) || !fs.existsSync(path.join(legacyDir, 'state.json'))) return
    fs.mkdirSync(currentDir, { recursive: true, mode: 0o700 })
    for (const name of ['state.json', 'vault.dat']) {
      const source = path.join(legacyDir, name)
      if (fs.existsSync(source)) fs.copyFileSync(source, path.join(currentDir, name))
    }
  } catch (_) {}
}

const STORE_LABELS = {
  huawei: '华为', harmony: '鸿蒙市场', honor: '荣耀', xiaomi: '小米', oppo: 'OPPO',
  vivo: 'vivo', tencent: '应用宝', googleplay: 'Google Play', samsung: '三星应用商店',
  meizu: '魅族应用商店', pgyer: '蒲公英', fir: 'fir.im', script: '自定义脚本'
}

const PHASE_TEXT = {
  auth: '验证商店凭证…',
  uploading: '正在上传安装包…',
  hashing: '计算文件校验…',
  'url push': '通知商店从 URL 拉取安装包…',
  'submitting url': '提交下载地址…',
  'release notes': '提交更新日志…',
  listing: '同步商店资料…',
  submitting: '提交版本说明与审核申请…',
  publishing: '发布版本…',
  compiling: '商店编译解析中…',
  polling: '等待商店处理结果…',
  processing: '商店处理中…',
  query: '查询应用信息…',
  'binding package': '绑定软件包…',
  committing: '提交 Google Play 编辑…',
  edit: '创建 Google Play 编辑…',
  icon: '处理应用图标…',
  running: '执行脚本…',
  'waiting for huawei': '等待华为处理…',
  x: '处理中…'
}

const PHASE_PROGRESS = {
  auth: 8, hashing: 6, 'url push': 28, uploading: 15, 'submitting url': 28,
  'release notes': 70, listing: 72, submitting: 88, publishing: 92,
  compiling: 60, polling: 70, processing: 70, query: 28, 'binding package': 45,
  committing: 95, edit: 18, icon: 60, running: 20, 'waiting for huawei': 75, x: 45
}

let win = null
let workspace = null
let binaryPath = ''
let schemas = []
let engineInfo = { available: false, version: '', error: '', path: '', platform: process.platform, arch: process.arch }
const liveReleases = new Map()
const activeJobs = new Map()
let activeReleaseId = null
let auditTimer = null
let auditRunning = false
let bridge = null
let pendingBridgeImport = null

function resolveExtensionDir() {
  const candidates = [
    path.resolve(app.getAppPath(), '..', '插件'),
    path.resolve(__dirname, '../../插件'),
    path.join(process.resourcesPath || '', '插件'),
    path.join(process.resourcesPath || '', 'extension')
  ]
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(path.join(candidate, 'manifest.json'))) return candidate
    } catch (_) {}
  }
  return candidates[0]
}

function nowIso() { return new Date().toISOString() }

function emitEvent(payload) {
  if (win && !win.isDestroyed()) win.webContents.send('apkgo:event', payload)
}

function emitRefresh() {
  emitEvent({ type: 'refresh' })
}

function emitRelease(release) {
  emitEvent({ type: 'release-update', release: structuredClone(release) })
}

function getSchema(storeId) {
  return schemas.find((item) => item.name === storeId)
}

function storePlatform(storeId) {
  const schema = getSchema(storeId)
  return schema?.platform || 'android'
}

function platformKey(value) {
  const v = String(value || '').toLowerCase()
  if (v === 'harmonyos' || v === 'harmony') return 'harmony'
  if (v === 'ios' || v === 'appstore') return 'ios'
  return 'android'
}

function compatibleStoreIds(platform, ext) {
  const key = platformKey(platform)
  if (key === 'ios') return []
  return schemas
    .filter((schema) => {
      const p = schema.platform || 'android'
      if (key === 'harmony') return p === 'harmony'
      if (p === 'harmony') return false
      if (ext === '.aab' && !schema.accepts_aab) return false
      return true
    })
    .map((schema) => schema.name)
}

function storeName(storeId) {
  return STORE_LABELS[storeId] || storeId
}

function getAccountByStore(storeId) {
  return workspace.read().accounts.find((account) => account.storeId === storeId)
}

function getStoreEntries(storeIds) {
  const accounts = workspace.read().accounts
  return storeIds.map((storeId) => {
    const account = accounts.find((item) => item.storeId === storeId)
    if (!account) throw new Error(`尚未配置「${storeName(storeId)}」商店账号`)
    return { storeId, fields: workspace.getAccountFields(account.id), accountId: account.id }
  })
}

function baseEnv() {
  return engine.proxyEnv(workspace.read().preferences)
}

function currentSnapshot() {
  const snap = workspace.snapshot()
  const releases = snap.releases.map((release) => liveReleases.get(release.id) || release)
  return {
    ...snap,
    releases,
    schemas,
    engine: engineInfo,
    platform: process.platform,
    arch: process.arch,
    paths: {
      userData: workspace.directory,
      archiveDir: snap.preferences.archiveDir,
      extensionDir: resolveExtensionDir()
    },
    bridge: bridge ? bridge.status() : null,
    archive: workspace.archiveUsage(),
    activeReleaseId
  }
}

function emitBridgeUpdate() {
  emitEvent({ type: 'bridge-update', bridge: bridge ? bridge.status() : null })
}

async function initEngine() {
  binaryPath = engine.resolveBinaryPath({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appRoot: path.join(__dirname, '..')
  })
  engineInfo = { available: false, version: '', error: '', path: binaryPath, platform: process.platform, arch: process.arch }
  try {
    const version = await engine.getVersion(binaryPath)
    engineInfo = {
      available: true,
      version: version.version || '',
      commit: version.commit || '',
      date: version.date || '',
      goVersion: version.go_version || '',
      path: binaryPath,
      platform: process.platform,
      arch: process.arch
    }
    try {
      schemas = await engine.getStores(binaryPath)
    } catch (_) {
      schemas = []
    }
  } catch (error) {
    engineInfo.error = error.message || String(error)
  }
}

function upsertAppForRelease(release) {
  workspace.update((data) => {
    let app = data.apps.find((item) => item.pkg === release.pkg)
    if (!app) {
      const platformLabel = release.platform === 'harmony' ? 'HarmonyOS' : 'Android'
      app = {
        id: 'app-' + randomUUID(),
        name: release.appName || release.pkg,
        pkg: release.pkg,
        group: '默认分组',
        platform: platformLabel,
        color: release.color || '#f97316',
        initial: release.initial || 'A',
        enabled: true,
        description: '',
        createdAt: nowIso()
      }
      data.apps.unshift(app)
    } else if (!app.name || app.name === app.pkg) {
      app.name = release.appName || app.name
    }
  })
}

function pushNotification({ title, body, route = 'history' }) {
  const notification = {
    id: 'n-' + randomUUID(),
    title,
    body,
    time: nowIso(),
    unread: true,
    route
  }
  workspace.update((data) => {
    data.notifications.unshift(notification)
    data.notifications = data.notifications.slice(0, 100)
  })
  return notification
}

function notifySystem(title, body) {
  try {
    if (Notification.isSupported()) new Notification({ title, body }).show()
  } catch (_) {}
}

function appendLog(release, line) {
  if (!line) return
  const stamp = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  release.logs = [...(release.logs || []), `[${stamp}] ${line}`].slice(-300)
}

function appendTimeline(release, label) {
  release.timeline = [...(release.timeline || []), { label, time: nowIso() }]
}

function computeReleaseStatus(release) {
  const items = release.pipeline || []
  if (items.some((item) => item.status === 'running')) return 'running'
  const failed = items.filter((item) => item.status === 'failed').length
  const cancelled = items.filter((item) => item.status === 'cancelled').length
  if (cancelled > 0 && failed === 0 && items.every((item) => item.status === 'cancelled')) return 'cancelled'
  if (failed === 0 && cancelled === 0) return 'completed'
  if (failed === items.length) return 'failed'
  if (failed > 0) return 'partial'
  if (cancelled > 0) return 'partial'
  return 'completed'
}

function saveRelease(release) {
  liveReleases.set(release.id, release)
  workspace.update((data) => {
    const index = data.releases.findIndex((item) => item.id === release.id)
    if (index >= 0) data.releases[index] = structuredClone(release)
    else data.releases.unshift(structuredClone(release))
  })
}

function finishLiveRelease(release) {
  saveRelease(release)
  liveReleases.delete(release.id)
}

function findRelease(releaseId) {
  return liveReleases.get(releaseId) || workspace.read().releases.find((item) => item.id === releaseId)
}

function handleUploadEvent(release, event) {
  const item = (release.pipeline || []).find((entry) => entry.storeId === event.store)
  if (!item) return
  if (event.type === 'phase') {
    const phase = event.phase || ''
    item.phase = phase
    item.stepText = PHASE_TEXT[phase] || `处理中 (${phase})`
    item.progress = Math.max(item.progress || 0, PHASE_PROGRESS[phase] ?? 30)
    item.status = 'running'
    item.label = phase === 'submitting' || phase === 'publishing' ? '提交中' : '上传中'
    appendLog(release, `${storeName(item.storeId)} ${item.stepText}`)
    saveRelease(release)
    emitRelease(release)
  } else if (event.type === 'total') {
    item.totalBytes = Number(event.total_bytes) || 0
  } else if (event.type === 'bytes') {
    const total = Number(event.total) || item.totalBytes || 0
    const sent = Number(event.sent) || 0
    if (total > 0) {
      const pct = Math.min(90, Math.max(15, 15 + (sent / total) * 75))
      item.progress = Math.max(item.progress || 0, Math.round(pct))
    } else {
      item.progress = Math.max(item.progress || 0, 35)
    }
    item.sentBytes = sent
    emitRelease(release)
  } else if (event.type === 'result') {
    item.durationMs = Number(event.duration_ms) || 0
    item.progress = 100
    if (event.success) {
      item.status = 'reviewing'
      item.label = '已提交'
      item.stepText = '已提交应用商店审核'
      item.error = ''
    } else {
      item.status = 'failed'
      item.label = '提交失败'
      item.stepText = '提交失败'
      item.error = event.error || '提交失败'
    }
    appendTimeline(release, `${storeName(item.storeId)} ${event.success ? '提交成功' : '提交失败'} (${(item.durationMs / 1000).toFixed(1)}s)`)
    appendLog(release, `${storeName(item.storeId)} ${event.success ? '提交成功' : '提交失败：' + item.error}`)
    saveRelease(release)
    emitRelease(release)
  }
}

async function runUploadForRelease(release, storeIds) {
  const job = { child: null, cancelled: false }
  activeJobs.set(release.id, job)
  const entries = storeIds.map((storeId) => {
    const account = getAccountByStore(storeId)
    return { storeId, fields: workspace.getAccountFields(account.id) }
  })
  const prefs = workspace.read().preferences
  const result = await engine.runUpload(binaryPath, {
    filePath: release.filePath,
    stores: entries,
    notes: release.notes,
    releaseTime: release.options?.releaseTime || '',
    dryRun: Boolean(release.options?.dryRun),
    sandbox: Boolean(release.options?.sandbox),
    oppoTestDesc: release.options?.oppoTestDesc || '',
    timeoutMin: prefs.timeoutMin,
    env: baseEnv(),
    onSpawn: (child) => { job.child = child },
    onEvent: (event) => handleUploadEvent(release, event),
    onStderr: (line) => appendLog(release, line)
  })

  if (job.cancelled) {
    activeJobs.delete(release.id)
    if (activeReleaseId === release.id) activeReleaseId = null
    return
  }

  const finishedAt = nowIso()
  if (result.error) {
    for (const item of release.pipeline) {
      if (storeIds.includes(item.storeId) && (item.status === 'running' || item.status === 'waiting')) {
        item.status = 'failed'
        item.label = '失败'
        item.stepText = '提交失败'
        item.error = result.error
        item.progress = 100
      }
    }
    release.status = computeReleaseStatus(release)
    release.finishedAt = finishedAt
    release.durationMs = Math.max(0, Date.parse(finishedAt) - Date.parse(release.startedAt))
    appendTimeline(release, `分发失败：${result.error}`)
    appendLog(release, `ERROR ${result.error}`)
    finishLiveRelease(release)
    workspace.update((data) => {
      for (const storeId of storeIds) {
        const account = data.accounts.find((item) => item.storeId === storeId)
        if (account) account.lastUsed = finishedAt
      }
    })
    const title = release.status === 'partial' ? '分发任务部分成功' : '分发任务失败'
    const body = `${release.appName} v${release.version}：${result.error}`
    pushNotification({ title, body, route: 'history' })
    if (workspace.read().preferences.notifyComplete) notifySystem(title, body)
    activeJobs.delete(release.id)
    if (activeReleaseId === release.id) activeReleaseId = null
    emitRelease(release)
    emitRefresh()
    return
  }

  const doneResults = Array.isArray(result.done?.results) ? result.done.results : []
  const dryRun = Boolean(release.options?.dryRun)
  const sandbox = Boolean(release.options?.sandbox)
  for (const storeResult of doneResults) {
    const item = release.pipeline.find((entry) => entry.storeId === storeResult.store)
    if (!item) continue
    item.durationMs = Number(storeResult.duration_ms) || item.durationMs || 0
    item.progress = 100
    item.category = storeResult.category || ''
    if (storeResult.success) {
      if (dryRun) {
        item.status = 'approved'
        item.label = '校验通过'
        item.stepText = '配置与安装包校验通过'
      } else if (sandbox) {
        item.status = 'approved'
        item.label = storeResult.dry_run ? '校验通过' : '沙箱通过'
        item.stepText = storeResult.dry_run ? '沙箱模式仅校验通过' : '沙箱环境提交成功'
      } else if (storeResult.category === 'already_done') {
        item.status = 'reviewing'
        item.label = '已存在'
        item.stepText = '该版本已在商店侧，无需重复提交'
      } else {
        item.status = 'reviewing'
        item.label = '已提交'
        item.stepText = '已提交应用商店审核'
      }
      item.error = ''
    } else {
      item.status = 'failed'
      item.label = '提交失败'
      item.stepText = '提交失败'
      item.error = storeResult.error || '提交失败'
    }
  }
  // 没有收到 result 事件的商店按 done 汇总或失败处理
  for (const item of release.pipeline) {
    if (storeIds.includes(item.storeId) && (item.status === 'running' || item.status === 'waiting')) {
      if (doneResults.length === 0) {
        item.status = 'failed'
        item.label = '失败'
        item.stepText = '未收到提交结果'
        item.error = '未收到商店提交结果'
      } else if (!doneResults.some((r) => r.store === item.storeId)) {
        item.status = 'failed'
        item.label = '失败'
        item.stepText = '提交失败'
        item.error = '商店未返回结果'
      }
      item.progress = 100
    }
  }

  release.status = computeReleaseStatus(release)
  release.finishedAt = finishedAt
  release.durationMs = Math.max(0, Date.parse(finishedAt) - Date.parse(release.startedAt))
  const successCount = release.pipeline.filter((item) => item.status !== 'failed' && item.status !== 'cancelled').length
  const failCount = release.pipeline.filter((item) => item.status === 'failed').length
  const summaryLabel = release.status === 'completed'
    ? `全部分发任务完成 (${successCount} 个商店)`
    : release.status === 'partial'
      ? `部分成功：${successCount} 个成功，${failCount} 个失败`
      : '全部分发任务失败'
  appendTimeline(release, summaryLabel)
  appendLog(release, `DONE status=${release.status} success=${successCount} failed=${failCount}`)
  finishLiveRelease(release)

  // 更新最近使用时间
  workspace.update((data) => {
    for (const storeId of storeIds) {
      const account = data.accounts.find((item) => item.storeId === storeId)
      if (account) account.lastUsed = finishedAt
    }
  })

  const dryTag = dryRun ? '（仅校验）' : sandbox ? '（沙箱）' : ''
  const title = release.status === 'completed' ? '分发任务已完成' : release.status === 'partial' ? '分发任务部分成功' : '分发任务失败'
  const body = release.status === 'completed'
    ? `${release.appName} v${release.version} 已成功提交至 ${successCount} 个应用商店${dryTag}`
    : release.status === 'partial'
      ? `${release.appName} v${release.version}：${successCount} 个成功，${failCount} 个失败`
      : `${release.appName} v${release.version} 分发失败`
  pushNotification({ title, body, route: 'history' })
  if (workspace.read().preferences.notifyComplete) notifySystem(title, body)

  activeJobs.delete(release.id)
  if (activeReleaseId === release.id) activeReleaseId = null
  emitRelease(release)
  emitRefresh()
}

function validatePublishInput(payload) {
  const pkg = payload?.pkg
  if (!pkg || typeof pkg !== 'object') throw new Error('请先选择安装包')
  if (typeof pkg.filePath !== 'string' || !fs.existsSync(pkg.filePath)) throw new Error('安装包文件不存在，请重新选择')
  if (!pkg.pkg || typeof pkg.pkg !== 'string') throw new Error('未能解析安装包包名，请重新选择有效的安装包')
  const stores = Array.isArray(payload.stores) ? payload.stores.filter((s) => typeof s === 'string') : []
  if (stores.length === 0) throw new Error('请至少选择一个目标应用商店')
  const notes = typeof payload.notes === 'string' ? payload.notes : ''
  if (notes.length > 8000) throw new Error('更新日志过长（最多 8000 字）')
  if (payload.dryRun && payload.sandbox) throw new Error('仅校验与沙箱模式不能同时开启')
  let releaseTime = ''
  if (payload.releaseTime) {
    const date = new Date(payload.releaseTime)
    if (Number.isNaN(date.getTime())) throw new Error('定时发布时间无效')
    if (date.getTime() <= Date.now()) throw new Error('定时发布时间必须晚于当前时间')
    releaseTime = date.toISOString()
  }
  const ext = pkg.ext || path.extname(pkg.filePath).toLowerCase()
  const platform = pkg.platform || 'android'
  if (platform === 'harmony' && ext !== '.app') throw new Error('鸿蒙仅支持 .app 整包')
  const allowed = compatibleStoreIds(platform, ext)
  for (const storeId of stores) {
    if (!getSchema(storeId)) throw new Error(`未知的商店：${storeId}`)
    if (!allowed.includes(storeId)) throw new Error(`「${storeName(storeId)}」不支持当前安装包类型`)
    const account = getAccountByStore(storeId)
    if (!account) throw new Error(`尚未配置「${storeName(storeId)}」商店账号`)
    if (account.status !== 'ok') throw new Error(`「${account.alias}」凭证尚未通过校验，请先在商店账号页验证`)
  }
  return { pkg, stores: [...new Set(stores)], notes, releaseTime, dryRun: Boolean(payload.dryRun), sandbox: Boolean(payload.sandbox), oppoTestDesc: typeof payload.oppoTestDesc === 'string' ? payload.oppoTestDesc : '', archiveCopy: Boolean(payload.archiveCopy) }
}

async function startPublish(payload) {
  if (!engineInfo.available) throw new Error(engineInfo.error || '内置发布引擎不可用')
  if (activeReleaseId) throw new Error('已有分发任务正在进行中，请等待完成或取消')
  const input = validatePublishInput(payload)
  let filePath = input.pkg.filePath
  if (input.archiveCopy) {
    try {
      const archiveDir = workspace.read().preferences.archiveDir
      fs.mkdirSync(archiveDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const target = path.join(archiveDir, `${stamp}-${path.basename(filePath)}`)
      fs.copyFileSync(filePath, target)
      filePath = target
    } catch (error) {
      throw new Error(`归档安装包失败：${error.message}`)
    }
  }
  const startedAt = nowIso()
  const release = {
    id: 'rel-' + randomBytes(4).toString('hex'),
    appName: input.pkg.appName || input.pkg.fileName || input.pkg.pkg,
    pkg: input.pkg.pkg,
    version: input.pkg.version || '',
    build: input.pkg.build || '',
    size: input.pkg.size || '',
    sizeBytes: input.pkg.sizeBytes || 0,
    fileName: input.pkg.fileName || path.basename(filePath),
    filePath,
    platform: input.pkg.platform || 'android',
    ext: input.pkg.ext || path.extname(filePath).toLowerCase(),
    color: input.pkg.color || '#f97316',
    initial: input.pkg.initial || 'A',
    notes: input.notes.trim(),
    status: 'running',
    startedAt,
    finishedAt: null,
    durationMs: 0,
    options: {
      releaseTime: input.releaseTime,
      dryRun: input.dryRun,
      sandbox: input.sandbox,
      oppoTestDesc: input.oppoTestDesc
    },
    pipeline: input.stores.map((storeId) => ({
      storeId,
      status: 'waiting',
      label: '准备中',
      stepText: '准备上传…',
      progress: 0,
      durationMs: 0,
      error: '',
      category: ''
    })),
    timeline: [{ label: `创建本地分发任务 (${input.stores.length} 个商店)`, time: startedAt }],
    logs: [`[${new Date(startedAt).toLocaleTimeString('zh-CN', { hour12: false })}] INFO 启动发布任务 -> ${input.stores.join(', ')}`],
    historyRuns: [{ startedAt, stores: [...input.stores].sort() }]
  }
  activeReleaseId = release.id
  liveReleases.set(release.id, release)
  workspace.update((data) => {
    data.releases.unshift(structuredClone(release))
    let app = data.apps.find((item) => item.pkg === release.pkg)
    if (!app) {
      app = {
        id: 'app-' + randomUUID(),
        name: release.appName,
        pkg: release.pkg,
        group: '默认分组',
        platform: release.platform === 'harmony' ? 'HarmonyOS' : 'Android',
        color: release.color,
        initial: release.initial,
        enabled: true,
        description: '',
        createdAt: startedAt
      }
      data.apps.unshift(app)
    } else if (!app.name || app.name === app.pkg) {
      app.name = release.appName
    }
    // 新版本已提交，清除对应商店的旧审核缓存，避免审核矩阵显示旧版本状态
    const auditCache = data.audits[release.pkg]?.stores
    if (auditCache) {
      for (const storeId of input.stores) delete auditCache[storeId]
    }
  })
  emitRelease(release)
  emitRefresh()
  // 异步执行上传，立即返回让界面进入实时进度视图
  runUploadForRelease(release, input.stores).catch((error) => {
    console.error('upload job crashed', error)
  })
  return { releaseId: release.id }
}

function cancelRelease(releaseId) {
  const job = activeJobs.get(releaseId)
  if (!job) throw new Error('该任务不在进行中')
  job.cancelled = true
  const release = findRelease(releaseId)
  if (release) {
    const finishedAt = nowIso()
    for (const item of release.pipeline || []) {
      if (item.status === 'running' || item.status === 'waiting') {
        item.status = 'cancelled'
        item.label = '已取消'
        item.stepText = '已取消'
        item.error = '用户取消'
        item.progress = 100
      }
    }
    release.status = 'cancelled'
    release.finishedAt = finishedAt
    release.durationMs = Math.max(0, Date.parse(finishedAt) - Date.parse(release.startedAt))
    appendTimeline(release, '用户取消分发任务')
    appendLog(release, 'CANCELLED 用户取消分发任务')
    finishLiveRelease(release)
    emitRelease(release)
    emitRefresh()
  }
  try { job.child?.kill('SIGTERM') } catch (_) {}
  setTimeout(() => { try { job.child?.kill('SIGKILL') } catch (_) {} }, 2500).unref?.()
  return { ok: true }
}

async function retryRelease({ releaseId, stores }) {
  if (!engineInfo.available) throw new Error(engineInfo.error || '内置发布引擎不可用')
  if (activeReleaseId) throw new Error('已有分发任务正在进行中，请等待完成或取消')
  const source = workspace.read().releases.find((item) => item.id === releaseId)
  if (!source) throw new Error('找不到该发布记录')
  const wanted = Array.isArray(stores) && stores.length ? stores : source.pipeline.filter((item) => item.status === 'failed').map((item) => item.storeId)
  if (wanted.length === 0) throw new Error('没有需要重试的商店')
  for (const storeId of wanted) {
    const item = source.pipeline.find((entry) => entry.storeId === storeId)
    if (!item) throw new Error('目标商店不在该发布记录中')
    const account = getAccountByStore(storeId)
    if (!account) throw new Error(`尚未配置「${storeName(storeId)}」商店账号`)
    if (account.status !== 'ok') throw new Error(`「${account.alias}」凭证尚未通过校验`)
  }
  if (!source.filePath || !fs.existsSync(source.filePath)) {
    throw new Error('原安装包文件已不存在，无法重试，请重新选择安装包发布')
  }
  const release = structuredClone(source)
  release.status = 'running'
  release.finishedAt = null
  const startedAt = nowIso()
  release.historyRuns = [...(release.historyRuns || []), { startedAt, stores: [...wanted].sort() }]
  for (const item of release.pipeline) {
    if (wanted.includes(item.storeId)) {
      item.status = 'waiting'
      item.label = '准备中'
      item.stepText = '重新提交…'
      item.progress = 0
      item.error = ''
      item.category = ''
      item.phase = ''
      item.durationMs = 0
    }
  }
  appendTimeline(release, `重试失败的商店：${wanted.map(storeName).join('、')}`)
  appendLog(release, `RETRY 重试商店 -> ${wanted.join(', ')}`)
  activeReleaseId = release.id
  saveRelease(release)
  emitRelease(release)
  emitRefresh()
  runUploadForRelease(release, wanted).catch((error) => console.error('retry crashed', error))
  return { releaseId: release.id }
}

function syncApkgoHistory() {
  const historyFile = path.join(os.homedir(), '.apkgo', 'history.jsonl')
  let text = ''
  try {
    text = fs.readFileSync(historyFile, 'utf8')
  } catch (_) {
    return { imported: 0, total: 0 }
  }
  const lines = text.split(/\r?\n/).filter((line) => line.trim())
  const existing = workspace.read().releases
  const imported = []
  for (const line of lines) {
    let record
    try { record = JSON.parse(line) } catch (_) { continue }
    if (!record?.apk || !Array.isArray(record.results) || !record.timestamp) continue
    const apk = record.apk
    const results = record.results
    const stores = results.map((r) => r.store).sort()
    const key = `${record.timestamp}|${apk.package || ''}|${apk.version_name || ''}|${stores.join(',')}`
    if (existing.some((release) => release.historyKey === key)) continue
    const stamp = Date.parse(record.timestamp)
    const duplicate = existing.some((release) => {
      if (release.pkg !== (apk.package || '') || release.version !== (apk.version_name || '')) return false
      const runs = release.historyRuns || []
      return runs.some((run) => {
        const runStores = [...(run.stores || [])].sort().join(',')
        return runStores === stores.join(',') && Math.abs(Date.parse(run.startedAt) - stamp) < 180000
      })
    })
    if (duplicate) continue
    const failures = results.filter((r) => !r.success).length
    const status = failures === 0 ? 'completed' : failures === results.length ? 'failed' : 'partial'
    const platform = apk.platform || 'android'
    const appName = apk.app_name || apk.package || '未知应用'
    const release = {
      id: 'rel-hist-' + randomBytes(4).toString('hex'),
      appName,
      pkg: apk.package || '',
      version: apk.version_name || '',
      build: apk.version_code === undefined ? '' : String(apk.version_code),
      size: '—',
      sizeBytes: 0,
      fileName: '',
      filePath: '',
      platform,
      ext: platform === 'harmony' ? '.app' : '.apk',
      color: platform === 'harmony' ? '#0d9488' : '#f97316',
      initial: [...appName][0]?.toUpperCase() || 'A',
      notes: '',
      status,
      startedAt: record.timestamp,
      finishedAt: record.timestamp,
      durationMs: results.reduce((sum, r) => sum + (Number(r.duration_ms) || 0), 0),
      options: { imported: true },
      pipeline: results.map((r) => ({
        storeId: r.store,
        status: r.success ? 'reviewing' : 'failed',
        label: r.success ? (r.category === 'already_done' ? '已存在' : '已提交') : '提交失败',
        stepText: r.success ? '已提交应用商店审核' : '提交失败',
        progress: 100,
        durationMs: Number(r.duration_ms) || 0,
        error: r.error || '',
        category: r.category || ''
      })),
      timeline: [{ label: '从 CLI 本地历史导入', time: record.timestamp }],
      logs: [`[CLI] 导入本地历史记录 ${record.timestamp}`],
      historyKey: key,
      historyRuns: [{ startedAt: record.timestamp, stores }]
    }
    imported.push(release)
  }
  if (imported.length > 0) {
    workspace.update((data) => {
      data.releases.push(...structuredClone(imported))
      data.releases.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      for (const release of imported) {
        if (!release.pkg) continue
        if (!data.apps.some((app) => app.pkg === release.pkg)) {
          data.apps.push({
            id: 'app-' + randomUUID(),
            name: release.appName,
            pkg: release.pkg,
            group: '默认分组',
            platform: release.platform === 'harmony' ? 'HarmonyOS' : 'Android',
            color: release.color,
            initial: release.initial,
            enabled: true,
            description: '',
            createdAt: release.startedAt
          })
        }
      }
    })
  }
  return { imported: imported.length, total: lines.length }
}

function normalizePackageNames(input) {
  let raw = []
  if (Array.isArray(input)) raw = input
  else if (typeof input === 'string') raw = input.split(/[\s,，;；]+/)
  const list = []
  for (const item of raw) {
    const pkg = String(item || '').trim()
    if (!pkg || list.includes(pkg)) continue
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(pkg)) {
      throw new Error(`包名格式无效：${pkg}（如 com.example.app）`)
    }
    list.push(pkg)
    if (list.length > 50) throw new Error('绑定包名数量过多（最多 50 个）')
  }
  return list
}

function accountPackageNames(account) {
  const list = normalizePackageNames(account?.packageNames || [])
  const single = String(account?.packageName || '').trim()
  if (single && !list.includes(single)) list.unshift(single)
  return list
}

function validateAccountInput(input) {
  const storeId = String(input?.storeId || '')
  const schema = getSchema(storeId)
  if (!schema) throw new Error('请选择有效的应用商店平台')
  const alias = String(input?.alias || '').trim() || `${storeName(storeId)}账号`
  const group = String(input?.group || '').trim() || '默认分组'
  const packageNames = normalizePackageNames(input?.packageNames)
  if (alias.length > 80) throw new Error('账号备注名称过长')
  if (group.length > 80) throw new Error('归属分组名称过长')
  const rawFields = input?.fields && typeof input.fields === 'object' ? input.fields : {}
  const fields = {}
  for (const field of schema.fields || []) {
    let value = rawFields[field.key]
    if (value === undefined || value === null) continue
    value = String(value).trim()
    if (engine.FILE_FIELDS.has(field.key) && value) value = engine.expandHome(value)
    if (value) fields[field.key] = value
  }
  for (const field of schema.fields || []) {
    if (field.required && !fields[field.key]) throw new Error(`请填写「${field.key}」：${field.desc || field.key}`)
  }
  if (storeId === 'huawei' || storeId === 'harmony') {
    const hasSa = Boolean(fields.service_account || fields.service_account_file)
    const hasLegacy = Boolean(fields.client_id && fields.client_secret)
    if (!hasSa && !hasLegacy) throw new Error('请填写 Service Account JSON / 文件，或填写 Client ID 与 Client Secret')
  }
  return { storeId, alias, group, packageNames, fields }
}

async function saveAccount(input) {
  const clean = validateAccountInput(input)
  const existingId = typeof input?.id === 'string' ? input.id : ''
  const existing = existingId ? workspace.read().accounts.find((item) => item.id === existingId) : null
  if (existing) {
    // 同一商店只保留一个账号，编辑时保持原 id
    const conflict = workspace.read().accounts.find((item) => item.storeId === clean.storeId && item.id !== existingId)
    if (conflict) throw new Error(`「${storeName(clean.storeId)}」已存在账号，请直接编辑已有账号`)
  } else {
    const conflict = workspace.read().accounts.find((item) => item.storeId === clean.storeId)
    if (conflict) throw new Error(`「${storeName(clean.storeId)}」已存在账号，请直接编辑已有账号`)
  }
  const id = existing?.id || 'acc-' + randomUUID()
  const createdAt = existing?.createdAt || nowIso()
  const account = {
    id,
    storeId: clean.storeId,
    alias: clean.alias,
    group: clean.group,
    packageNames: clean.packageNames,
    packageName: clean.packageNames[0] || '',
    appId: existing?.appId || '',
    source: existing?.source || '',
    importedAt: existing?.importedAt || '',
    summary: accountSummary(clean.storeId, clean.fields),
    status: 'pending',
    statusMessage: '',
    lastUsed: existing?.lastUsed || '',
    verifiedAt: existing?.verifiedAt || '',
    createdAt
  }
  workspace.setAccountFields(id, clean.fields)
  workspace.update((data) => {
    const index = data.accounts.findIndex((item) => item.id === id)
    if (index >= 0) data.accounts[index] = account
    else data.accounts.push(account)
  })
  emitRefresh()
  const verification = await verifyAccount(id)
  return { account: verification.account, verification }
}

function updateAccountMeta(id, patch = {}) {
  const account = workspace.read().accounts.find((item) => item.id === id)
  if (!account) throw new Error('商店账号不存在')
  const group = String(patch.group ?? account.group ?? '').trim() || '默认分组'
  if (group.length > 80) throw new Error('归属分组名称过长')
  const packageNames = patch.packageNames !== undefined
    ? normalizePackageNames(patch.packageNames)
    : accountPackageNames(account)
  let updated
  workspace.update((data) => {
    const target = data.accounts.find((item) => item.id === id)
    if (!target) return
    target.group = group
    target.packageNames = packageNames
    target.packageName = packageNames[0] || ''
    updated = { ...target }
  })
  emitRefresh()
  return updated || { ...account, group, packageNames, packageName: packageNames[0] || '' }
}

async function verifyAccount(id, pkg) {
  const account = workspace.read().accounts.find((item) => item.id === id)
  if (!account) throw new Error('商店账号不存在')
  const schema = getSchema(account.storeId)
  if (!schema) throw new Error('未知的商店平台')
  if (!engineInfo.available) {
    const message = engineInfo.error || '内置发布引擎不可用'
    workspace.update((data) => {
      const target = data.accounts.find((item) => item.id === id)
      if (target) { target.status = 'error'; target.statusMessage = message }
    })
    emitRefresh()
    return { account: workspace.read().accounts.find((item) => item.id === id), supported: true, probes: [], error: message }
  }
  const fields = workspace.getAccountFields(id)
  try {
    const report = await engine.runDoctor(binaryPath, {
      storeId: account.storeId,
      fields,
      pkg: pkg || '',
      env: baseEnv()
    })
    const storeReport = (report?.stores || []).find((item) => item.store === account.storeId) || report?.stores?.[0]
    let status = 'ok'
    let message = '连通性校验通过'
    const probes = storeReport?.probes || []
    if (!storeReport || !storeReport.supported) {
      status = 'ok'
      message = '已保存（该商店暂不支持连通性校验）'
    } else {
      const failed = probes.find((probe) => probe.status === 'fail')
      if (failed) {
        status = 'error'
        message = `${failed.name}: ${failed.error || failed.detail || '校验失败'}`
      } else if (!probes.some((probe) => probe.status === 'ok')) {
        status = 'ok'
        message = '已保存（需提供包名进行深度校验）'
      }
    }
    const verifiedAt = nowIso()
    workspace.update((data) => {
      const target = data.accounts.find((item) => item.id === id)
      if (target) {
        target.status = status
        target.statusMessage = message
        target.verifiedAt = verifiedAt
        target.lastUsed = verifiedAt
      }
    })
    emitRefresh()
    return { account: workspace.read().accounts.find((item) => item.id === id), supported: Boolean(storeReport?.supported), probes, error: status === 'error' ? message : '' }
  } catch (error) {
    const message = error.message || String(error)
    workspace.update((data) => {
      const target = data.accounts.find((item) => item.id === id)
      if (target) {
        target.status = 'error'
        target.statusMessage = message
        target.verifiedAt = nowIso()
      }
    })
    emitRefresh()
    return { account: workspace.read().accounts.find((item) => item.id === id), supported: true, probes: [], error: message }
  }
}

function requestImportConfirmation(request) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) {
      resolve({ accepted: false, reason: '桌面端窗口不可用，无法确认本次导入' })
      return
    }
    const requestId = request.requestId
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      if (pendingBridgeImport && pendingBridgeImport.requestId === requestId) pendingBridgeImport = null
      emitEvent({ type: 'bridge-import-dismiss', requestId })
      emitBridgeUpdate()
      resolve({ accepted: false, reason: '桌面端确认超时，请重新在助手中提交' })
    }, 170 * 1000)
    pendingBridgeImport = {
      requestId,
      resolve: (accepted, reason) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        pendingBridgeImport = null
        resolve({ accepted: Boolean(accepted), reason })
      }
    }
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    emitEvent({ type: 'bridge-import-request', request })
    emitBridgeUpdate()
  })
}

function resolveBridgeImport(payload = {}) {
  const requestId = String(payload.requestId || '')
  if (!pendingBridgeImport || pendingBridgeImport.requestId !== requestId) {
    return { ok: false, error: '导入请求已结束' }
  }
  pendingBridgeImport.resolve(Boolean(payload.accept), payload.accept ? '' : '用户取消了导入')
  emitBridgeUpdate()
  return { ok: true }
}

async function importAccountFromBridge(mapped) {
  const clean = validateAccountInput({
    storeId: mapped.storeId,
    alias: mapped.label,
    group: mapped.group,
    fields: mapped.fields
  })
  const existing = workspace.read().accounts.find((item) => item.storeId === clean.storeId)
  const id = existing?.id || 'acc-' + randomUUID()
  const createdAt = existing?.createdAt || nowIso()
  const mergedPackageNames = [...new Set([
    ...accountPackageNames(existing),
    String(mapped.packageName || '').trim()
  ].filter(Boolean))]
  const account = {
    id,
    storeId: clean.storeId,
    alias: existing && !mapped.labelProvided ? existing.alias : clean.alias,
    group: existing?.group || clean.group,
    packageNames: mergedPackageNames,
    packageName: mergedPackageNames[0] || '',
    appId: mapped.appId || existing?.appId || '',
    source: 'extension',
    importedAt: nowIso(),
    summary: accountSummary(clean.storeId, clean.fields),
    status: 'pending',
    statusMessage: '',
    lastUsed: existing?.lastUsed || '',
    verifiedAt: existing?.verifiedAt || '',
    createdAt
  }
  workspace.setAccountFields(id, clean.fields)
  const appColors = {
    huawei: '#e11d48', harmony: '#0f766e', honor: '#2563eb', xiaomi: '#ea580c',
    oppo: '#059669', vivo: '#4f46e5', tencent: '#0284c7'
  }
  workspace.update((data) => {
    const index = data.accounts.findIndex((item) => item.id === id)
    if (index >= 0) data.accounts[index] = account
    else data.accounts.push(account)
    const pkg = String(mapped.packageName || '').trim()
    if (pkg && !data.apps.some((item) => item.pkg === pkg)) {
      data.apps.unshift({
        id: 'app-' + randomUUID(),
        name: pkg,
        pkg,
        group: '默认分组',
        platform: getSchema(clean.storeId)?.platform === 'harmony' ? 'HarmonyOS' : 'Android',
        color: appColors[clean.storeId] || '#0ea5e9',
        initial: (pkg[0] || 'A').toUpperCase(),
        enabled: true,
        description: '由浏览器助手导入账号时自动归档',
        createdAt: nowIso()
      })
    }
  })
  emitRefresh()
  const verificationResult = await verifyAccount(id, mapped.packageName || '')
  const verification = importer.classifyDoctorOutcome(verificationResult)
  return { account: verificationResult.account, verification }
}

function deleteAccount(id) {
  const account = workspace.read().accounts.find((item) => item.id === id)
  if (!account) throw new Error('商店账号不存在')
  workspace.removeAccountFields(id)
  workspace.update((data) => {
    data.accounts = data.accounts.filter((item) => item.id !== id)
  })
  emitRefresh()
  return { ok: true }
}

function saveApp(input) {
  const name = String(input?.name || '').trim()
  const pkg = String(input?.pkg || '').trim()
  if (!name) throw new Error('请填写应用名称')
  if (!pkg) throw new Error('请填写包名 / Bundle ID')
  if (!/^[A-Za-z0-9._-]+$/.test(pkg)) throw new Error('包名格式无效')
  const platform = ['Android', 'HarmonyOS', 'iOS'].includes(input?.platform) ? input.platform : 'Android'
  const group = String(input?.group || '').trim() || '默认分组'
  const description = typeof input?.description === 'string' ? input.description.slice(0, 2000) : ''
  const id = typeof input?.id === 'string' ? input.id : ''
  let saved
  workspace.update((data) => {
    let app = id ? data.apps.find((item) => item.id === id) : data.apps.find((item) => item.pkg === pkg)
    if (app) {
      app.name = name
      app.pkg = pkg
      app.platform = platform
      app.group = group
      if (input?.description !== undefined) app.description = description
      if (typeof input?.enabled === 'boolean') app.enabled = input.enabled
      saved = app
    } else {
      app = {
        id: 'app-' + randomUUID(),
        name,
        pkg,
        group,
        platform,
        color: input?.color || '#10b981',
        initial: [...name][0]?.toUpperCase() || 'A',
        enabled: true,
        description,
        createdAt: nowIso()
      }
      data.apps.unshift(app)
      saved = app
    }
  })
  emitRefresh()
  return saved
}

function mapAuditStatus(result) {
  if (result.error) return 'error'
  switch (result.state) {
    case 'approved': return 'approved'
    case 'rejected': return 'rejected'
    case 'reviewing': return 'reviewing'
    case 'withdrawn': return 'withdrawn'
    case 'unknown': return 'unknown'
    default: return 'unknown'
  }
}

function hasPendingSubmission(pkg, storeId) {
  const release = workspace.read().releases.find((item) => item.pkg === pkg && (item.pipeline || []).some((p) => p.storeId === storeId))
  const item = release?.pipeline?.find((p) => p.storeId === storeId)
  return Boolean(item && item.status === 'reviewing')
}

async function auditApp({ pkg, platform, appName, stores }) {
  if (!engineInfo.available) throw new Error(engineInfo.error || '内置发布引擎不可用')
  const targetPkg = String(pkg || '').trim()
  if (!targetPkg) throw new Error('缺少应用包名')
  const accounts = workspace.read().accounts
  let selected
  if (Array.isArray(stores) && stores.length) {
    selected = accounts.filter((account) => stores.includes(account.storeId))
  } else {
    const allowed = compatibleStoreIds(platform || 'Android')
    selected = accounts.filter((account) => allowed.includes(account.storeId))
  }
  if (selected.length === 0) throw new Error('没有已配置且兼容的商店账号')
  const entries = selected.map((account) => ({ storeId: account.storeId, fields: workspace.getAccountFields(account.id) }))
  const report = await engine.runAudit(binaryPath, { storeEntries: entries, pkg: targetPkg, env: baseEnv() })
  const previous = workspace.read().audits[targetPkg]?.stores || {}
  const nextStores = { ...previous }
  const checkedAt = nowIso()
  const transitions = []
  for (const result of report?.stores || []) {
    if (!result.supported) continue
    const status = mapAuditStatus(result)
    // 小米官方接口查不到审核状态：只接受明确的审核结论，其余结果不覆盖「审核中(推断)」
    if (result.store === 'xiaomi' && !['approved', 'rejected', 'withdrawn'].includes(status)) continue
    const prev = previous[result.store]
    let version = ''
    if (result.version_name) version = result.version_code ? `${result.version_name} (${result.version_code})` : result.version_name
    let note = result.error || result.detail || ''
    if (result.live_version_name) {
      note = `${note ? note + ' · ' : ''}线上 ${result.live_version_name}`
    }
    nextStores[result.store] = {
      status,
      version,
      note,
      detail: result.detail || '',
      error: result.error || '',
      state: result.state || '',
      checkedAt
    }
    const prevStatus = prev?.status || (result.store === 'xiaomi' && hasPendingSubmission(targetPkg, result.store) ? 'reviewing_inferred' : '')
    if (prevStatus && prevStatus !== status && (status === 'approved' || status === 'rejected')) {
      transitions.push({ store: result.store, status, version, note })
    }
  }
  workspace.update((data) => {
    data.audits[targetPkg] = { checkedAt, stores: nextStores }
  })
  for (const change of transitions) {
    const title = `${storeName(change.store)} 审核${change.status === 'approved' ? '通过' : '驳回'}`
    const body = `${appName || targetPkg}${change.version ? ' v' + change.version : ''}${change.note ? '：' + change.note : ''}`
    pushNotification({ title, body, route: 'apps' })
    if (workspace.read().preferences.notifyReview) notifySystem(title, body)
  }
  emitRefresh()
  return { pkg: targetPkg, checkedAt, stores: nextStores, transitions: transitions.length }
}

async function auditAll(options = {}) {
  if (auditRunning) return { skipped: true, apps: 0, ok: 0, errors: [] }
  auditRunning = true
  let ok = 0
  const errors = []
  let apps = workspace.read().apps.filter((app) => app.pkg && platformKey(app.platform) !== 'ios')
  if (options.onlyWithAccounts !== false) {
    apps = apps.filter((app) => {
      const allowed = compatibleStoreIds(app.platform)
      return workspace.read().accounts.some((account) => allowed.includes(account.storeId))
    })
  }
  try {
    for (const app of apps) {
      try {
        await auditApp({ pkg: app.pkg, platform: app.platform, appName: app.name })
        ok += 1
      } catch (error) {
        errors.push({ pkg: app.pkg, name: app.name, error: error.message || String(error) })
      }
    }
  } finally {
    auditRunning = false
  }
  if (!options.silent) emitRefresh()
  return { skipped: false, apps: apps.length, ok, errors }
}

async function fetchListing({ pkg, platform, stores }) {
  if (!engineInfo.available) throw new Error(engineInfo.error || '内置发布引擎不可用')
  const targetPkg = String(pkg || '').trim()
  if (!targetPkg) throw new Error('缺少应用包名')
  const accounts = workspace.read().accounts
  let selected
  if (Array.isArray(stores) && stores.length) {
    selected = accounts.filter((account) => stores.includes(account.storeId))
  } else {
    const allowed = compatibleStoreIds(platform || 'Android')
    selected = accounts.filter((account) => allowed.includes(account.storeId))
  }
  if (selected.length === 0) throw new Error('没有已配置且兼容的商店账号')
  const entries = selected.map((account) => ({ storeId: account.storeId, fields: workspace.getAccountFields(account.id) }))
  return engine.runListing(binaryPath, { storeEntries: entries, pkg: targetPkg, env: baseEnv() })
}

function markNotificationsRead(ids) {
  workspace.update((data) => {
    const wanted = Array.isArray(ids) && ids.length ? new Set(ids) : null
    for (const item of data.notifications) {
      if (!wanted || wanted.has(item.id)) item.unread = false
    }
  })
  emitRefresh()
  return { ok: true }
}

function applyThemeOverlay(theme) {
  if (process.platform === 'darwin' || !win || win.isDestroyed()) return
  try {
    win.setTitleBarOverlay({
      color: theme === 'dark' ? '#11151c' : '#ffffff',
      symbolColor: theme === 'dark' ? '#f3f4f6' : '#111827',
      height: 44
    })
  } catch (_) {}
}

function scheduleAuditTimer() {
  if (auditTimer) {
    clearInterval(auditTimer)
    auditTimer = null
  }
  const prefs = workspace.read().preferences
  if (!prefs.autoCheckReview) return
  const minutes = Math.max(1, Number(prefs.reviewPollMin) || 15)
  auditTimer = setInterval(() => {
    auditAll({ silent: true }).catch(() => {})
  }, minutes * 60 * 1000)
}

function updatePrefs(patch) {
  if (!patch || typeof patch !== 'object') throw new Error('无效的设置项')
  const allowed = new Set(Object.keys(defaultPreferences(workspace.directory)))
  const next = {}
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.has(key)) continue
    next[key] = value
  }
  if (next.theme !== undefined && !['light', 'dark'].includes(next.theme)) throw new Error('主题设置无效')
  if (next.reviewPollMin !== undefined) {
    const n = Number(next.reviewPollMin)
    if (!Number.isFinite(n) || n < 1 || n > 1440) throw new Error('审核轮询间隔需在 1-1440 分钟之间')
    next.reviewPollMin = Math.round(n)
  }
  if (next.timeoutMin !== undefined) {
    const n = Number(next.timeoutMin)
    if (!Number.isFinite(n) || n < 1 || n > 240) throw new Error('超时时间需在 1-240 分钟之间')
    next.timeoutMin = Math.round(n)
  }
  if (next.archiveKeepDays !== undefined) {
    const n = Number(next.archiveKeepDays)
    if (!Number.isFinite(n) || n < 0 || n > 3650) throw new Error('归档保留天数无效')
    next.archiveKeepDays = Math.round(n)
  }
  for (const key of ['launchAtLogin', 'autoCheckReview', 'useProxy', 'notifyComplete', 'notifyReview']) {
    if (next[key] !== undefined) next[key] = Boolean(next[key])
  }
  for (const key of ['proxyUrl', 'archiveDir']) {
    if (next[key] !== undefined) next[key] = String(next[key]).trim()
  }
  if (next.archiveDir) fs.mkdirSync(next.archiveDir, { recursive: true })
  let saved
  workspace.update((data) => {
    data.preferences = { ...data.preferences, ...next }
    saved = data.preferences
  })
  if (next.theme !== undefined) applyThemeOverlay(saved.theme)
  if (next.launchAtLogin !== undefined && app.isPackaged) {
    try { app.setLoginItemSettings({ openAtLogin: saved.launchAtLogin }) } catch (_) {}
  }
  if (next.autoCheckReview !== undefined || next.reviewPollMin !== undefined) scheduleAuditTimer()
  emitRefresh()
  return saved
}

function register(name, handler) {
  ipcMain.handle('apkgo:' + name, async (event, payload) => {
    if (!win || event.sender !== win.webContents) throw new Error('无效的桌面请求')
    return handler(payload)
  })
}

function registerIpc() {
  register('state', () => currentSnapshot())
  register('choosePackage', async () => {
    const result = await dialog.showOpenDialog(win, {
      title: '选择安装包',
      properties: ['openFile'],
      filters: [{ name: '应用安装包', extensions: ['apk', 'aab', 'app'] }]
    })
    if (result.canceled || !result.filePaths[0]) return null
    return inspectPackage(result.filePaths[0])
  })
  register('inspect', async (filePath) => {
    if (typeof filePath !== 'string' || !filePath) throw new Error('请选择本机安装包')
    return inspectPackage(filePath)
  })
  register('publish:start', (payload) => startPublish(payload))
  register('publish:cancel', ({ releaseId }) => cancelRelease(String(releaseId || '')))
  register('publish:retry', (payload) => retryRelease(payload))
  register('history:sync', () => {
    const result = syncApkgoHistory()
    emitRefresh()
    return result
  })
  register('audit:app', (payload) => auditApp(payload || {}))
  register('audit:all', () => auditAll())
  register('listing:fetch', (payload) => fetchListing(payload || {}))
  register('account:save', (input) => saveAccount(input || {}))
  register('account:fields', (id) => {
    if (typeof id !== 'string') return {}
    return workspace.getAccountFields(id)
  })
  register('account:updateMeta', ({ id, patch }) => updateAccountMeta(String(id || ''), patch || {}))
  register('account:verify', ({ id, pkg }) => verifyAccount(String(id || ''), pkg))
  register('account:delete', (id) => deleteAccount(String(id || '')))
  register('bridge:pairCode', () => {
    if (!bridge) throw new Error('浏览器桥接服务未初始化')
    return bridge.generatePairCode()
  })
  register('bridge:revoke', () => (bridge ? bridge.revokeAll() : { ok: true }))
  register('bridge:createTask', (payload) => {
    if (!bridge) throw new Error('浏览器桥接服务未初始化')
    return bridge.createTask(payload || {})
  })
  register('bridge:cancelTask', () => (bridge ? bridge.cancelTask() : { ok: true }))
  register('bridge:resolveImport', (payload) => resolveBridgeImport(payload || {}))
  register('openExtensionDir', async () => {
    const dir = resolveExtensionDir()
    if (!dir || !fs.existsSync(path.join(dir, 'manifest.json'))) throw new Error('未找到「插件」目录，请手动选择浏览器扩展目录')
    const error = await shell.openPath(dir)
    if (error) throw new Error(error)
    return { ok: true, path: dir }
  })
  register('app:save', (input) => saveApp(input || {}))
  register('prefs:update', (patch) => updatePrefs(patch))
  register('notifications:read', (ids) => markNotificationsRead(ids))
  register('chooseFile', async (payload) => {
    const result = await dialog.showOpenDialog(win, {
      title: payload?.title || '选择文件',
      properties: ['openFile']
    })
    return result.canceled ? null : result.filePaths[0]
  })
  register('chooseDirectory', async () => {
    const result = await dialog.showOpenDialog(win, {
      title: '选择归档目录',
      properties: ['openDirectory', 'createDirectory']
    })
    return result.canceled ? null : result.filePaths[0]
  })
  register('archive:clean', () => {
    const result = workspace.cleanArchive()
    emitRefresh()
    return result
  })
  register('vault:export', async ({ passphrase }) => {
    if (typeof passphrase !== 'string' || passphrase.length < 4) throw new Error('备份密码至少 4 位')
    const stamp = new Date().toISOString().slice(0, 10)
    const result = await dialog.showSaveDialog(win, {
      title: '导出加密备份',
      defaultPath: `shipdesk-backup-${stamp}.shipdesk-vault`,
      filters: [{ name: '发版台加密备份', extensions: ['shipdesk-vault'] }]
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    const content = workspace.exportBackup(passphrase)
    fs.writeFileSync(result.filePath, content, { mode: 0o600 })
    return { canceled: false, path: result.filePath }
  })
  register('vault:import', async ({ passphrase }) => {
    if (typeof passphrase !== 'string' || !passphrase) throw new Error('请输入备份密码')
    const result = await dialog.showOpenDialog(win, {
      title: '选择加密备份文件',
      properties: ['openFile'],
      filters: [{ name: '发版台加密备份', extensions: ['shipdesk-vault', 'json'] }, { name: '所有文件', extensions: ['*'] }]
    })
    if (result.canceled || !result.filePaths[0]) return { canceled: true }
    const text = fs.readFileSync(result.filePaths[0], 'utf8')
    const summary = workspace.importBackup(text, passphrase)
    emitRefresh()
    return { canceled: false, path: result.filePaths[0], ...summary }
  })
  register('openExternal', (url) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('链接无效')
    return shell.openExternal(url)
  })
  register('openPath', (target) => {
    const allowed = [workspace.directory, workspace.read().preferences.archiveDir]
    if (!allowed.includes(target)) throw new Error('路径无效')
    return shell.openPath(target)
  })
  register('copy', (text) => {
    if (typeof text !== 'string' || text.length > 200000) throw new Error('复制内容无效')
    clipboard.writeText(text)
    return { ok: true }
  })
}

function createWindow() {
  if (win && !win.isDestroyed()) return win
  const isMac = process.platform === 'darwin'
  const prefs = workspace.read().preferences
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1020,
    minHeight: 660,
    backgroundColor: prefs.theme === 'dark' ? '#0d1015' : '#f7f8fa',
    show: false,
    title: '发版台',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 16, y: 15 } }
      : {
          titleBarOverlay: {
            color: prefs.theme === 'dark' ? '#11151c' : '#ffffff',
            symbolColor: prefs.theme === 'dark' ? '#f3f4f6' : '#111827',
            height: 44
          }
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.once('ready-to-show', () => win.show())
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.on('closed', () => {
    win = null
    if (pendingBridgeImport) {
      pendingBridgeImport.resolve(false, '桌面端窗口已关闭，导入已取消')
    }
  })
  void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  return win
}

async function boot() {
  migrateLegacyUserData()
  workspace = createWorkspace({
    directory: app.getPath('userData'),
    safeStorage
  })
  await initEngine()
  try {
    syncApkgoHistory()
  } catch (error) {
    console.error('history sync failed', error)
  }
  if (app.isPackaged) {
    try { app.setLoginItemSettings({ openAtLogin: workspace.read().preferences.launchAtLogin }) } catch (_) {}
  }
  registerIpc()
  scheduleAuditTimer()
  bridge = createBridge({
    port: 43728,
    hooks: {
      getApps: () => workspace.read().apps
        .filter((item) => item.pkg)
        .map((item) => ({ packageName: item.pkg, name: item.name, platform: item.platform })),
      confirmImport: (request) => requestImportConfirmation(request),
      saveImportedAccount: (mapped) => importAccountFromBridge(mapped),
      onImportDone: ({ account, verification }) => {
        emitEvent({ type: 'bridge-import-done', account, verification })
        emitRefresh()
      },
      onImportError: (error) => {
        emitEvent({ type: 'bridge-import-error', error: error?.message || String(error || '导入失败') })
      },
      onChange: () => emitBridgeUpdate()
    }
  })
  await bridge.start()
  createWindow()
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    const existing = createWindow()
    if (existing.isMinimized()) existing.restore()
    existing.show()
    existing.focus()
  })
  app.on('activate', () => {
    if (!win) createWindow()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('before-quit', () => {
    if (bridge) bridge.stop()
    for (const job of activeJobs.values()) {
      try { job.child?.kill('SIGTERM') } catch (_) {}
    }
  })
  app.whenReady().then(boot).catch((error) => {
    dialog.showErrorBox('发版台启动失败', `无法初始化本地工作区：${error.message || error}`)
    app.quit()
  })
} else {
  app.quit()
}
