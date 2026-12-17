'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { randomUUID } = require('node:crypto')

const BACKUP_FORMAT = 'shipdesk-backup'
const LEGACY_BACKUP_FORMAT = 'apkgo-desktop-backup'
const BACKUP_VERSION = 1

function defaultPreferences(directory) {
  return {
    theme: 'light',
    launchAtLogin: false,
    autoCheckReview: false,
    reviewPollMin: 15,
    archiveDir: path.join(directory, 'archives'),
    archiveKeepDays: 30,
    timeoutMin: 10,
    useProxy: false,
    proxyUrl: '',
    notifyComplete: true,
    notifyReview: true
  }
}

function defaultState(directory) {
  return {
    version: 1,
    accounts: [],
    apps: [],
    releases: [],
    notifications: [],
    audits: {},
    preferences: defaultPreferences(directory)
  }
}

/** 生成不暴露密钥的账号摘要，用于列表展示。 */
function accountSummary(storeId, fields) {
  const f = fields || {}
  const pick = (key) => (typeof f[key] === 'string' ? f[key].trim() : '')
  if (pick('service_account_file')) return `Service Account: ${path.basename(pick('service_account_file'))}`
  if (pick('service_account')) return 'Service Account JSON'
  if (storeId === 'xiaomi' && pick('email')) return `账号: ${pick('email')}`
  if (pick('client_id')) return `Client ID: ${pick('client_id')}`
  if (pick('access_key')) return `Access Key: ${pick('access_key')}`
  if (pick('user_id')) return `User ID: ${pick('user_id')}`
  if (pick('service_account_id')) return `Service Account: ${pick('service_account_id')}`
  if (pick('content_id')) return `Content ID: ${pick('content_id')}`
  if (pick('json_key_file')) return `JSON Key: ${path.basename(pick('json_key_file'))}`
  if (pick('package_name')) return `包名: ${pick('package_name')}`
  if (pick('command')) return `命令: ${pick('command')}`
  if (pick('email')) return `账号: ${pick('email')}`
  return '已配置凭证'
}

function createWorkspace({ directory, safeStorage = null }) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const stateFile = path.join(directory, 'state.json')
  const vaultFile = path.join(directory, 'vault.dat')

  let data
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    if (parsed.version !== 1) throw new Error('工作区数据版本不受支持')
    data = { ...defaultState(directory), ...parsed }
    data.preferences = { ...defaultPreferences(directory), ...(parsed.preferences || {}) }
    data.accounts = Array.isArray(data.accounts) ? data.accounts : []
    data.apps = Array.isArray(data.apps) ? data.apps : []
    data.releases = Array.isArray(data.releases) ? data.releases : []
    data.notifications = Array.isArray(data.notifications) ? data.notifications : []
    data.audits = data.audits && typeof data.audits === 'object' ? data.audits : {}
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    data = defaultState(directory)
  }

  // 上次退出时仍在运行的任务标记为已中断，避免界面永久显示进行中
  if (data.releases.some((release) => release.status === 'running')) {
    data.releases = data.releases.map((release) => {
      if (release.status !== 'running') return release
      return {
        ...release,
        status: 'failed',
        finishedAt: release.finishedAt || new Date().toISOString(),
        pipeline: (release.pipeline || []).map((item) => (
          item.status === 'running'
            ? { ...item, status: 'failed', label: '已中断', error: '应用退出，上传被中断' }
            : item
        )),
        timeline: [...(release.timeline || []), { label: '应用退出，任务被中断', time: new Date().toISOString() }]
      }
    })
    writeState()
  }

  let vaultCache = null
  let vaultMode = 'plain'

  function writeState() {
    const temporary = path.join(directory, `state-${randomUUID()}.tmp`)
    try {
      fs.writeFileSync(temporary, JSON.stringify(data), { mode: 0o600 })
      fs.renameSync(temporary, stateFile)
    } finally {
      fs.rmSync(temporary, { force: true })
    }
  }

  function encryptionAvailable() {
    try {
      return Boolean(safeStorage && safeStorage.isEncryptionAvailable())
    } catch (_) {
      return false
    }
  }

  function loadVault() {
    if (vaultCache) return vaultCache
    let raw = ''
    try {
      raw = fs.readFileSync(vaultFile, 'utf8').trim()
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      vaultCache = {}
      vaultMode = encryptionAvailable() ? 'keychain' : 'plain'
      return vaultCache
    }
    try {
      if (raw.startsWith('enc:')) {
        vaultMode = 'keychain'
        const encrypted = Buffer.from(raw.slice(4), 'base64')
        const text = safeStorage.decryptString(encrypted)
        vaultCache = JSON.parse(text)
      } else if (raw.startsWith('plain:')) {
        vaultMode = 'plain'
        vaultCache = JSON.parse(Buffer.from(raw.slice(6), 'base64').toString('utf8'))
      } else {
        vaultMode = 'plain'
        vaultCache = JSON.parse(raw)
      }
    } catch (_) {
      vaultCache = {}
    }
    return vaultCache
  }

  function saveVault(vault) {
    vaultCache = vault
    let content
    if (encryptionAvailable()) {
      vaultMode = 'keychain'
      content = `enc:${safeStorage.encryptString(JSON.stringify(vault)).toString('base64')}`
    } else {
      vaultMode = 'plain'
      content = `plain:${Buffer.from(JSON.stringify(vault), 'utf8').toString('base64')}`
    }
    const temporary = path.join(directory, `vault-${randomUUID()}.tmp`)
    try {
      fs.writeFileSync(temporary, content, { mode: 0o600 })
      fs.renameSync(temporary, vaultFile)
    } finally {
      fs.rmSync(temporary, { force: true })
    }
  }

  function read() {
    return data
  }

  function update(mutator) {
    const next = structuredClone(data)
    mutator(next)
    data = next
    writeState()
    return data
  }

  function getVault() {
    return structuredClone(loadVault())
  }

  function getAccountFields(id) {
    return { ...(loadVault()[id] || {}) }
  }

  function setAccountFields(id, fields) {
    const vault = loadVault()
    vault[id] = { ...fields }
    saveVault(vault)
  }

  function removeAccountFields(id) {
    const vault = loadVault()
    if (Object.hasOwn(vault, id)) {
      delete vault[id]
      saveVault(vault)
    }
  }

  function replaceAllVault(vault) {
    saveVault({ ...vault })
  }

  function vaultModeInfo() {
    loadVault()
    return vaultMode
  }

  function snapshot() {
    return {
      ...structuredClone(data),
      vaultMode: vaultModeInfo()
    }
  }

  function archiveUsage() {
    const dir = data.preferences.archiveDir
    let bytes = 0
    let files = 0
    try {
      for (const name of fs.readdirSync(dir)) {
        try {
          const stat = fs.statSync(path.join(dir, name))
          if (stat.isFile()) {
            bytes += stat.size
            files += 1
          }
        } catch (_) {}
      }
    } catch (_) {}
    return { bytes, files, dir }
  }

  function cleanArchive() {
    const dir = data.preferences.archiveDir
    const keepDays = Math.max(0, Number(data.preferences.archiveKeepDays) || 0)
    const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000
    let removed = 0
    let bytes = 0
    try {
      for (const name of fs.readdirSync(dir)) {
        const file = path.join(dir, name)
        try {
          const stat = fs.statSync(file)
          if (!stat.isFile()) continue
          if (keepDays > 0 && stat.mtimeMs >= cutoff) continue
          fs.rmSync(file, { force: true })
          removed += 1
          bytes += stat.size
        } catch (_) {}
      }
    } catch (_) {}
    return { removed, bytes }
  }

  function exportBackup(passphrase) {
    if (typeof passphrase !== 'string' || passphrase.length < 4) throw new Error('备份密码至少 4 位')
    const payload = {
      accounts: data.accounts,
      vault: loadVault(),
      apps: data.apps,
      preferences: data.preferences
    }
    const salt = crypto.randomBytes(32)
    const iv = crypto.randomBytes(12)
    const key = crypto.scryptSync(passphrase, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 })
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return JSON.stringify({
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64')
    }, null, 2)
  }

  function importBackup(text, passphrase) {
    if (typeof passphrase !== 'string' || !passphrase) throw new Error('请输入备份密码')
    let file
    try {
      file = JSON.parse(text)
    } catch (_) {
      throw new Error('备份文件格式无效')
    }
    if (file.format !== BACKUP_FORMAT && file.format !== LEGACY_BACKUP_FORMAT) throw new Error('不是发版台加密备份文件')
    let payload
    try {
      const salt = Buffer.from(file.salt, 'base64')
      const iv = Buffer.from(file.iv, 'base64')
      const tag = Buffer.from(file.tag, 'base64')
      const key = crypto.scryptSync(passphrase, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 })
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAuthTag(tag)
      const plain = Buffer.concat([decipher.update(Buffer.from(file.data, 'base64')), decipher.final()]).toString('utf8')
      payload = JSON.parse(plain)
    } catch (_) {
      throw new Error('备份密码错误或备份文件已损坏')
    }
    const nextAccounts = Array.isArray(payload.accounts) ? payload.accounts : []
    const nextApps = Array.isArray(payload.apps) ? payload.apps : []
    const nextPrefs = { ...defaultPreferences(directory), ...(payload.preferences || {}) }
    // 保留本机数据目录路径，避免覆盖后归档目录指向别的机器
    nextPrefs.archiveDir = data.preferences.archiveDir
    replaceAllVault(payload.vault && typeof payload.vault === 'object' ? payload.vault : {})
    update((draft) => {
      draft.accounts = nextAccounts
      draft.apps = nextApps
      draft.preferences = nextPrefs
      draft.audits = {}
    })
    return { accounts: nextAccounts.length, apps: nextApps.length }
  }

  return {
    directory,
    read,
    update,
    snapshot,
    getVault,
    getAccountFields,
    setAccountFields,
    removeAccountFields,
    replaceAllVault,
    vaultModeInfo,
    archiveUsage,
    cleanArchive,
    exportBackup,
    importBackup
  }
}

module.exports = { createWorkspace, accountSummary, defaultPreferences }
