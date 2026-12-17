'use strict'

// 本机浏览器桥接服务：供「发版台助手」Chrome 扩展连接（默认 127.0.0.1:43728）。
// 协议与 插件/src/background.js、插件/src/shared.js 保持一致。
// 安全约束：仅监听回环地址；除 /pair 外全部要求 Bearer 会话令牌；令牌只存在于内存，重启即失效。

const http = require('node:http')
const { randomBytes, randomUUID } = require('node:crypto')
const {
  IMPORT_STORES,
  normalizePlatform,
  storeDisplayName,
  mapImportPayload,
  describeImportRequest
} = require('./importer.cjs')

const DEFAULT_PORT = 43728
const PAIR_CODE_TTL_MS = 5 * 60 * 1000
const TASK_TTL_MS = 30 * 60 * 1000
const MAX_BODY_BYTES = 4 * 1024 * 1024
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function normalizeCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

function generateCodeDisplay() {
  let raw = ''
  const bytes = randomBytes(8)
  for (let i = 0; i < 8; i += 1) raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]
  return `${raw.slice(0, 4)}-${raw.slice(4)}`
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (!text) { resolve({}); return }
      try { resolve(JSON.parse(text)) } catch (_) { reject(new Error('请求体不是有效的 JSON')) }
    })
    req.on('error', reject)
  })
}

function isAllowedOrigin(origin) {
  if (!origin) return true
  if (origin.startsWith('chrome-extension://')) return true
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return true
  return false
}

function createBridge({ port = DEFAULT_PORT, host = '127.0.0.1', hooks = {} } = {}) {
  let server = null
  let listening = false
  let lastError = ''
  let houseTimer = null
  let pairCode = null // { code, normalized, expiresAt }
  let task = null // { id, platform, packageName, appId, label, createdAt, expiresAt }
  let importBusy = false
  const tokens = new Map() // token -> { pairedAt, origin }

  function activePairCode() {
    if (pairCode && Date.now() > pairCode.expiresAt) pairCode = null
    return pairCode
  }

  function publicTask() {
    if (task && Date.now() > task.expiresAt) task = null
    if (!task) return null
    return {
      id: task.id,
      platform: task.platform,
      packageName: task.packageName,
      appId: task.appId,
      label: task.label,
      createdAt: new Date(task.createdAt).toISOString(),
      expiresAt: new Date(task.expiresAt).toISOString()
    }
  }

  function notifyChange() {
    try { hooks.onChange?.() } catch (_) {}
  }

  function status() {
    const active = activePairCode()
    const currentTask = publicTask()
    const sessions = [...tokens.values()].map((item) => ({
      pairedAt: new Date(item.pairedAt).toISOString()
    }))
    return {
      running: listening,
      host,
      port,
      error: lastError,
      pairCode: active ? active.code : '',
      pairCodeExpiresAt: active ? new Date(active.expiresAt).toISOString() : '',
      pairedCount: tokens.size,
      sessions,
      task: currentTask,
      pendingImport: importBusy,
      stores: Object.entries(IMPORT_STORES).map(([id, meta]) => ({
        id,
        name: meta.name,
        consoleUrl: meta.console
      }))
    }
  }

  function generatePairCode() {
    const code = generateCodeDisplay()
    pairCode = {
      code,
      normalized: normalizeCode(code),
      expiresAt: Date.now() + PAIR_CODE_TTL_MS
    }
    notifyChange()
    return { code, expiresAt: new Date(pairCode.expiresAt).toISOString() }
  }

  function revokeAll() {
    if (tokens.size > 0) tokens.clear()
    notifyChange()
    return { ok: true }
  }

  function createTask(input = {}) {
    const platform = normalizePlatform(input.platform)
    const meta = IMPORT_STORES[platform]
    if (!meta) throw new Error('该商店渠道暂不支持从浏览器导入')
    const packageName = String(input.packageName || '').trim()
    if (!packageName) throw new Error('请填写目标应用包名（如 com.example.app）')
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)) {
      throw new Error('目标应用包名格式无效（如 com.example.app）')
    }
    const appId = String(input.appId || '').trim()
    if (platform === 'tencent' && (!appId || !/^\d+$/.test(appId))) {
      throw new Error('应用宝需要填写数字格式的 App ID')
    }
    const label = String(input.label || '').trim().slice(0, 80) || `${meta.name}账号`
    const now = Date.now()
    task = {
      id: 'task-' + randomUUID().slice(0, 8),
      platform,
      packageName,
      appId,
      label,
      createdAt: now,
      expiresAt: now + TASK_TTL_MS
    }
    notifyChange()
    return publicTask()
  }

  function cancelTask() {
    if (task) task = null
    notifyChange()
    return { ok: true }
  }

  function authenticate(req) {
    const header = String(req.headers.authorization || '')
    const match = /^Bearer\s+(.+)$/i.exec(header)
    if (!match) return ''
    const token = match[1].trim()
    return tokens.has(token) ? token : ''
  }

  async function handleRoute(route, req, res, body) {
    if (route === '/pair') {
      const clean = normalizeCode(body.code)
      if (!clean) return sendJson(res, 400, { error: '请输入桌面端生成的一次性配对码' })
      const active = activePairCode()
      if (!active) return sendJson(res, 400, { error: '配对码已失效，请在发版台桌面端重新生成' })
      if (clean !== active.normalized) return sendJson(res, 400, { error: '配对码无效，请核对后重试' })
      pairCode = null
      const token = randomBytes(24).toString('hex')
      tokens.set(token, { pairedAt: Date.now(), origin: String(req.headers.origin || '') })
      notifyChange()
      return sendJson(res, 200, { token, pairedAt: new Date().toISOString() })
    }

    const token = authenticate(req)
    if (!token) {
      return sendJson(res, 401, { error: '配对码无效或连接已失效，请在发版台桌面端重新生成配对码并连接' })
    }

    if (route === '/status' || route === '/capture') {
      return sendJson(res, 200, { task: publicTask(), paired: true })
    }

    if (route === '/apps') {
      const apps = typeof hooks.getApps === 'function' ? hooks.getApps() : []
      return sendJson(res, 200, { apps: Array.isArray(apps) ? apps : [] })
    }

    if (route === '/unlink') {
      tokens.delete(token)
      notifyChange()
      return sendJson(res, 200, { ok: true })
    }

    if (route === '/import') {
      let mapped
      try {
        mapped = mapImportPayload(body)
      } catch (error) {
        return sendJson(res, 400, { error: error.message || String(error) })
      }

      let matchedTask = null
      if (body.taskId) {
        const active = publicTask()
        if (!active || active.id !== String(body.taskId)) {
          return sendJson(res, 409, { error: '查找任务已变更或已过期，请在桌面端重新发起「从浏览器导入」' })
        }
        if (active.platform !== mapped.storeId || (active.packageName && active.packageName !== mapped.packageName)) {
          return sendJson(res, 409, { error: '查找任务已变更或已过期，请使用任务指定的渠道与目标包名' })
        }
        matchedTask = active
      }

      if (importBusy) {
        return sendJson(res, 409, { error: '桌面端正在处理另一项导入，请稍后重试' })
      }
      importBusy = true
      notifyChange()

      try {
        const request = {
          requestId: 'imp-' + randomUUID(),
          ...describeImportRequest(body)
        }
        let confirmation
        try {
          confirmation = await hooks.confirmImport(request)
        } catch (error) {
          return sendJson(res, 500, { error: error.message || String(error) })
        }
        if (!confirmation || !confirmation.accepted) {
          return sendJson(res, 403, { error: confirmation?.reason || '用户取消了导入' })
        }
        let saved
        try {
          saved = await hooks.saveImportedAccount(mapped)
        } catch (error) {
          try { hooks.onImportError?.(error) } catch (_) {}
          return sendJson(res, 500, { error: error.message || String(error) })
        }
        if (task && (matchedTask || (task.platform === mapped.storeId && task.packageName === mapped.packageName))) {
          task = null
        }
        try {
          hooks.onImportDone?.({ account: saved.account, verification: saved.verification })
        } catch (_) {}
        return sendJson(res, 200, { label: saved.account.alias, verification: saved.verification })
      } finally {
        importBusy = false
        notifyChange()
      }
    }

    return sendJson(res, 404, { error: '未知的桥接接口' })
  }

  async function handleRequest(req, res) {
    const origin = String(req.headers.origin || '')
    const corsHeaders = {
      'Access-Control-Allow-Origin': origin || '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin'
    }
    if (origin && !isAllowedOrigin(origin)) {
      return sendJson(res, 403, { error: '来源不被允许' }, corsHeaders)
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders)
      res.end()
      return
    }
    if (req.method !== 'POST') {
      return sendJson(res, 405, { error: '仅支持 POST 请求' }, corsHeaders)
    }
    let route = '/'
    try {
      route = new URL(req.url || '/', `http://${host}:${port}`).pathname
    } catch (_) {
      return sendJson(res, 400, { error: '请求地址无效' }, corsHeaders)
    }
    let body
    try {
      body = await readBody(req)
    } catch (error) {
      return sendJson(res, 400, { error: error.message || '请求体格式无效' }, corsHeaders)
    }
    // 路由处理内部自行写响应头，这里通过临时包装统一附加 CORS
    const originalWriteHead = res.writeHead.bind(res)
    res.writeHead = (code, headers = {}) => originalWriteHead(code, { ...corsHeaders, ...headers })
    try {
      await handleRoute(route, req, res, body || {})
    } catch (error) {
      if (!res.headersSent) sendJson(res, 500, { error: error.message || String(error) })
      else try { res.end() } catch (_) {}
    }
  }

  function start() {
    return new Promise((resolve) => {
      server = http.createServer((req, res) => {
        handleRequest(req, res).catch((error) => {
          try { sendJson(res, 500, { error: error.message || String(error) }) } catch (_) {}
        })
      })
      server.on('error', (error) => {
        listening = false
        lastError = error.code === 'EADDRINUSE'
          ? `端口 ${port} 已被占用，浏览器助手无法连接`
          : `浏览器桥接服务启动失败：${error.message}`
        resolve(false)
      })
      server.listen(port, host, () => {
        listening = true
        lastError = ''
        houseTimer = setInterval(() => {
          let changed = false
          if (pairCode && Date.now() > pairCode.expiresAt) { pairCode = null; changed = true }
          if (task && Date.now() > task.expiresAt) { task = null; changed = true }
          if (changed) notifyChange()
        }, 5000)
        houseTimer.unref?.()
        resolve(true)
      })
    })
  }

  function stop() {
    if (houseTimer) { clearInterval(houseTimer); houseTimer = null }
    tokens.clear()
    pairCode = null
    task = null
    listening = false
    if (server) {
      try { server.close() } catch (_) {}
      server = null
    }
  }

  return {
    start,
    stop,
    status,
    generatePairCode,
    revokeAll,
    createTask,
    cancelTask,
    storeDisplayName
  }
}

module.exports = { createBridge, normalizeCode, DEFAULT_PORT, PAIR_CODE_TTL_MS, TASK_TTL_MS }
