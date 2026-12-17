'use strict'

// 发版台助手（Chrome 扩展）字段 → 发布引擎商店凭证字段的映射与校验。
// 插件侧字段定义见 插件/channels.js、插件/src/recipes.js；引擎侧字段定义来自 `stores -o json`。

const IMPORT_STORES = {
  huawei: { name: '华为', console: 'https://developer.huawei.com/consumer/cn/service/josp/agc/index.html#/ups/9249519184595983326' },
  harmony: { name: '鸿蒙市场', console: 'https://developer.huawei.com/consumer/cn/service/josp/agc/index.html#/ups/9249519184595983326' },
  xiaomi: { name: '小米', console: 'https://dev.mi.com/xiaomihyperos/console/app-services/auto-publish-api' },
  oppo: { name: 'OPPO', console: 'https://open.oppomobile.com/new/ecological/app' },
  vivo: { name: 'vivo', console: 'https://dev.vivo.com.cn/apiAccess/detail' },
  honor: { name: '荣耀', console: 'https://developer.honor.com/cn/manageCenter/certificate?cardRouteCode=E00069&~id=69' },
  tencent: { name: '应用宝', console: 'https://app.open.qq.com/p/developer/team_manage/apply_api' },
  meizu: { name: '魅族应用商店', console: 'https://open.flyme.cn/' },
  samsung: { name: '三星应用商店', console: 'https://seller.samsungapps.com/' },
  pgyer: { name: '蒲公英', console: 'https://www.pgyer.com/my' }
}

const STORE_ALIASES = {
  harmonyos: 'harmony',
  hongmeng: 'harmony',
  huaweimarket: 'huawei',
  xiaomimarket: 'xiaomi'
}

const PKG_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/

const PLUGIN_FIELD_LABELS = {
  clientId: 'Client ID',
  clientSecret: 'Client Secret',
  userName: '开发者账号邮箱',
  privateKey: 'API 访问密码 / 私钥',
  accessKey: 'Access Key',
  accessSecret: 'Access Secret',
  userId: 'User ID',
  serviceAccountJson: 'AGC 服务账号 JSON',
  publicKey: '平台公钥证书',
  serviceAccountId: 'Service Account ID',
  apiKey: 'API Key'
}

const SECRET_KEYS = new Set(['clientSecret', 'privateKey', 'accessSecret', 'apiKey', 'client_secret', 'access_secret', 'private_key', 'api_key'])

function normalizePlatform(value) {
  const key = String(value || '').trim().toLowerCase()
  return STORE_ALIASES[key] || key
}

function storeDisplayName(platform) {
  return IMPORT_STORES[normalizePlatform(platform)]?.name || normalizePlatform(platform) || '未知商店'
}

function pick(obj, ...keys) {
  for (const key of keys) {
    const value = obj?.[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return ''
}

function normalizeCert(text) {
  const raw = String(text || '').trim()
  if (!raw) return ''
  if (/-----BEGIN [^-]+-----/.test(raw)) return raw
  const compact = raw.replace(/\s+/g, '')
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(compact) && compact.length >= 64) {
    const lines = compact.match(/.{1,64}/g) || []
    return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----`
  }
  return raw
}

function maskValue(value, secret) {
  const text = String(value || '')
  if (!text) return ''
  if (!secret) return text
  if (text.length <= 8) return '••••••••'
  return `${text.slice(0, 3)}••••••${text.slice(-3)}`
}

/**
 * 把插件 /import 请求转换为发布引擎账号字段。
 * 返回 { storeId, label, packageName, appId, fields, group }，校验失败时抛出带中文提示的 Error。
 */
function mapImportPayload(payload = {}) {
  const storeId = normalizePlatform(payload.platform)
  const meta = IMPORT_STORES[storeId]
  if (!meta) throw new Error(`该商店渠道暂不支持从浏览器导入：${payload.platform || '未知'}`)

  const packageName = String(payload.packageName || '').trim()
  if (!packageName) throw new Error('发版台要求按应用包名匹配账号，请先填写目标应用包名')
  if (!PKG_RE.test(packageName)) throw new Error('发版台要求按应用包名匹配账号，请填写有效的包名（如 com.example.app）')

  const fields = payload.fields && typeof payload.fields === 'object' ? payload.fields : {}
  const files = payload.files && typeof payload.files === 'object' ? payload.files : {}
  const appId = String(payload.appId || '').trim()
  const rawLabel = String(payload.label || '').trim().slice(0, 80)
  const label = rawLabel || `${meta.name}账号`
  const out = {}

  const serviceAccountText = pick(files, 'serviceAccountJson', 'service_account') || pick(fields, 'serviceAccountJson', 'service_account')
  const clientId = pick(fields, 'clientId', 'client_id')
  const clientSecret = pick(fields, 'clientSecret', 'client_secret')
  const privateKey = pick(fields, 'privateKey', 'private_key') || pick(files, 'privateKey', 'private_key')
  const publicKey = pick(files, 'publicKey', 'cert') || pick(fields, 'publicKey', 'cert')

  if (storeId === 'huawei' || storeId === 'harmony') {
    if (serviceAccountText) {
      let parsed
      try { parsed = JSON.parse(serviceAccountText) } catch (_) {
        throw new Error('凭据或密钥文件格式有误：AGC 服务账号 JSON 无法解析')
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('凭据或密钥文件格式有误：AGC 服务账号 JSON 内容无效')
      }
      out.service_account = serviceAccountText
    }
    if (clientId) out.client_id = clientId
    if (clientSecret) out.client_secret = clientSecret
    if (!out.service_account && !(out.client_id && out.client_secret)) {
      throw new Error('请填齐当前渠道所需的密钥字段（服务账号 JSON 或 Client ID / Client Secret）')
    }
    if (appId) out.app_id = appId
  } else if (storeId === 'honor') {
    if (!clientId || !clientSecret) throw new Error('请填齐当前渠道所需的密钥字段（Client ID / Client Secret）')
    out.client_id = clientId
    out.client_secret = clientSecret
    if (appId) out.app_id = appId
  } else if (storeId === 'oppo') {
    if (!clientId || !clientSecret) throw new Error('请填齐当前渠道所需的密钥字段（Client ID / Client Secret）')
    out.client_id = clientId
    out.client_secret = clientSecret
  } else if (storeId === 'vivo') {
    const accessKey = pick(fields, 'accessKey', 'access_key')
    const accessSecret = pick(fields, 'accessSecret', 'access_secret')
    if (!accessKey || !accessSecret) throw new Error('请填齐当前渠道所需的密钥字段（Access Key / Access Secret）')
    out.access_key = accessKey
    out.access_secret = accessSecret
  } else if (storeId === 'tencent') {
    const userId = pick(fields, 'userId', 'user_id')
    const accessSecret = pick(fields, 'accessSecret', 'access_secret')
    if (!userId || !accessSecret) throw new Error('请填齐当前渠道所需的密钥字段（User ID / Access Secret）')
    if (!appId || !/^\d+$/.test(appId)) throw new Error('应用宝需要 App ID，请填写或从应用列表采集数字格式的 App ID')
    out.user_id = userId
    out.access_secret = accessSecret
    out.app_id = appId
    out.package_name = packageName
    out.app_id_map = JSON.stringify({ [packageName]: appId })
  } else if (storeId === 'xiaomi') {
    const email = pick(fields, 'userName', 'email')
    if (!email || !privateKey) throw new Error('请填齐当前渠道所需的密钥字段（开发者邮箱 / API 访问密码）')
    if (!publicKey) throw new Error('请填齐当前渠道所需的密钥字段或密钥文件（平台公钥证书）')
    out.email = email
    out.private_key = privateKey
    out.cert = normalizeCert(publicKey)
  } else if (storeId === 'meizu') {
    if (!clientId || !clientSecret) throw new Error('请填齐当前渠道所需的密钥字段（Client ID / Client Secret）')
    out.client_id = clientId
    out.client_secret = clientSecret
  } else if (storeId === 'samsung') {
    const serviceAccountId = pick(fields, 'serviceAccountId', 'service_account_id')
    if (!serviceAccountId || !privateKey) throw new Error('请填齐当前渠道所需的密钥字段（Service Account ID / RSA 私钥）')
    out.service_account_id = serviceAccountId
    out.private_key = privateKey
  } else if (storeId === 'pgyer') {
    const apiKey = pick(fields, 'apiKey', 'api_key')
    if (!apiKey) throw new Error('请填齐当前渠道所需的密钥字段（API Key）')
    out.api_key = apiKey
  }

  return { storeId, label, labelProvided: Boolean(rawLabel), packageName, appId, fields: out, group: '默认分组' }
}

/** 生成桌面端确认弹窗所需的脱敏展示信息（不含任何明文密钥）。 */
function describeImportRequest(payload = {}) {
  const platform = normalizePlatform(payload.platform)
  const storeName = IMPORT_STORES[platform]?.name || platform
  const fields = []
  const rawFields = payload.fields && typeof payload.fields === 'object' ? payload.fields : {}
  for (const [key, value] of Object.entries(rawFields)) {
    if (value === undefined || value === null || String(value).trim() === '') continue
    const secret = SECRET_KEYS.has(key)
    fields.push({
      key,
      label: PLUGIN_FIELD_LABELS[key] || key,
      value: maskValue(value, secret),
      secret
    })
  }
  const rawFiles = payload.files && typeof payload.files === 'object' ? payload.files : {}
  for (const [key, value] of Object.entries(rawFiles)) {
    if (value === undefined || value === null || String(value).trim() === '') continue
    const text = String(value)
    fields.push({
      key,
      label: PLUGIN_FIELD_LABELS[key] || key,
      value: `已提供 · ${text.length} 字符`,
      secret: false
    })
  }
  return {
    platform,
    storeName,
    label: String(payload.label || '').trim() || `${storeName}账号`,
    packageName: String(payload.packageName || '').trim(),
    appId: String(payload.appId || '').trim(),
    binarySeq: String(payload.binarySeq || '').trim(),
    fields
  }
}

/** 把引擎 doctor 结果归类为插件约定的 verification 结构。 */
function classifyDoctorOutcome(result = {}) {
  const probes = Array.isArray(result.probes) ? result.probes : []
  if (result.error) {
    return {
      verified: false,
      code: classifyVerificationMessage(result.error),
      message: String(result.error),
      probes
    }
  }
  if (result.supported === false) {
    return {
      verified: true,
      code: 'unsupported_credential_method',
      message: '已保存（该商店暂不支持只读验证，发布时仍可使用）',
      probes: []
    }
  }
  const failed = probes.filter((probe) => probe.status === 'fail')
  if (failed.length) {
    const message = failed.map((probe) => `${probe.name}: ${probe.error || probe.detail || '校验失败'}`).join('；')
    return {
      verified: false,
      code: classifyVerificationMessage(message),
      message,
      probes
    }
  }
  if (!probes.some((probe) => probe.status === 'ok')) {
    return {
      verified: true,
      code: 'ok',
      message: '已保存（未执行深度校验，可稍后在商店账号页手动验证）',
      probes
    }
  }
  return { verified: true, code: 'ok', message: '只读验证通过', probes }
}

function classifyVerificationMessage(message) {
  const m = String(message || '')
  if (/超时|timeout|timed out|dial tcp|no such host|connection refused|network is unreachable|TLS|EOF|proxy|无法连接|网络|ECONN|ENOTFOUND|socket/i.test(m)) {
    return 'network_unavailable'
  }
  if (/parse|invalid json|json:|empty service_account|missing required|no such file|cannot read|格式|无法解析|缺少|证书|certificate|PEM|invalid.*key/i.test(m)) {
    return 'credentials_unavailable'
  }
  if (/mismatch|不一致|不匹配|不属于|not belong/i.test(m)) return 'credential_mismatch'
  if (/package|bundleName|应用不存在|未找到应用|no app|not found|应用信息不存在|查询不到/i.test(m) && !/client|secret|token|key/i.test(m)) {
    return 'application_not_found'
  }
  if (/forbidden|denied|拒绝|无权限|未开通|not authorized|rejected/i.test(m)) return 'rejected'
  if (/引擎不可用|未找到内置|apkgo/i.test(m)) return 'network_unavailable'
  return 'invalid_credentials'
}

module.exports = {
  IMPORT_STORES,
  PKG_RE,
  normalizePlatform,
  storeDisplayName,
  mapImportPayload,
  describeImportRequest,
  classifyDoctorOutcome,
  classifyVerificationMessage
}
