'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const os = require('node:os')

const FILE_FIELDS = new Set(['service_account_file', 'json_key_file', 'cert_file'])

function expandHome(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (trimmed === '~') return os.homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) return path.join(os.homedir(), trimmed.slice(2))
  return trimmed
}

/** 把账号字段整理成发布引擎的 store 配置映射。 */
function fieldsToStoreConfig(fields) {
  const out = {}
  for (const [key, raw] of Object.entries(fields || {})) {
    if (raw === undefined || raw === null) continue
    const value = FILE_FIELDS.has(key) ? expandHome(String(raw)) : String(raw).trim()
    if (value) out[key] = value
  }
  return out
}

/** 构造 --creds-from stdin 使用的 JSON 配置（凭证不落盘）。 */
function buildCredsJson(storeEntries) {
  const stores = {}
  for (const entry of storeEntries) {
    stores[entry.storeId] = fieldsToStoreConfig(entry.fields)
  }
  return JSON.stringify({ stores, update_check: '0' })
}

function baseEnv(extra) {
  const env = { ...process.env }
  delete env.APKGO_HTTP_TRACE
  for (const key of Object.keys(env)) {
    if (key.toUpperCase().startsWith('APKGO_')) delete env[key]
  }
  return { ...env, ...extra }
}

function proxyEnv(prefs) {
  if (!prefs?.useProxy || !prefs?.proxyUrl) return {}
  const url = String(prefs.proxyUrl).trim()
  if (!url) return {}
  return { HTTP_PROXY: url, HTTPS_PROXY: url, ALL_PROXY: url }
}

/** 运行一次发布引擎并收集输出；支持超时与子进程回调。 */
function runProcess(binaryPath, args, options = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(binaryPath, args, {
        cwd: options.cwd || process.cwd(),
        env: baseEnv(options.env),
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      })
    } catch (error) {
      resolve({ spawnError: error, code: -1, signal: null, stdout: '', stderr: '', timedOut: false })
      return
    }
    if (typeof options.onSpawn === 'function') options.onSpawn(child)

    let stdout = ''
    let stderr = ''
    let stdoutLine = ''
    let stderrLine = ''
    let settled = false
    let timedOut = false
    let timer = null

    function emitLines(chunk, which) {
      const text = chunk.toString('utf8')
      if (which === 'out') {
        stdout += text
        stdoutLine += text
        let idx
        while ((idx = stdoutLine.indexOf('\n')) >= 0) {
          const line = stdoutLine.slice(0, idx).replace(/\r$/, '')
          stdoutLine = stdoutLine.slice(idx + 1)
          if (line) options.onStdoutLine?.(line)
        }
      } else {
        stderr += text
        stderrLine += text
        let idx
        while ((idx = stderrLine.indexOf('\n')) >= 0) {
          const line = stderrLine.slice(0, idx).replace(/\r$/, '')
          stderrLine = stderrLine.slice(idx + 1)
          if (line) options.onStderrLine?.(line)
        }
      }
    }

    child.stdout.on('data', (chunk) => emitLines(chunk, 'out'))
    child.stderr.on('data', (chunk) => emitLines(chunk, 'err'))

    function finish(result) {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (stdoutLine) options.onStdoutLine?.(stdoutLine.replace(/\r$/, ''))
      if (stderrLine) options.onStderrLine?.(stderrLine.replace(/\r$/, ''))
      resolve(result)
    }

    child.on('error', (error) => {
      finish({ spawnError: error, code: -1, signal: null, stdout, stderr, timedOut })
    })
    child.on('close', (code, signal) => {
      finish({ code: code === null ? -1 : code, signal, stdout, stderr, timedOut })
    })

    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true
        try { child.kill('SIGTERM') } catch (_) {}
        setTimeout(() => {
          try { child.kill('SIGKILL') } catch (_) {}
        }, 3000).unref?.()
      }, options.timeoutMs)
      timer.unref?.()
    }

    if (options.input !== undefined && options.input !== null) {
      child.stdin.on('error', () => {})
      child.stdin.end(options.input)
    } else {
      child.stdin.end()
    }
  })
}

function friendlySpawnError(result) {
  if (!result.spawnError) return ''
  if (result.spawnError.code === 'ENOENT') return '未找到内置发布引擎，请重新安装应用或检查 resources/bin 目录'
  if (result.spawnError.code === 'EACCES') return '内置发布引擎没有可执行权限，请检查文件权限'
  return `无法启动发布引擎：${result.spawnError.message}`
}

function extractError(result, parsed) {
  if (parsed && typeof parsed.error === 'string' && parsed.error) return parsed.error
  if (result.spawnError) return friendlySpawnError(result)
  if (result.timedOut) return '发布引擎执行超时'
  const err = (result.stderr || '').trim()
  if (err) {
    const lines = err.split(/\r?\n/).filter(Boolean)
    return lines.slice(-3).join('\n')
  }
  return `发布引擎退出码 ${result.code}`
}

function parseJson(text) {
  const trimmed = (text || '').trim()
  if (!trimmed) return null
  try { return JSON.parse(trimmed) } catch (_) {}
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return JSON.parse(trimmed.slice(start, end + 1)) } catch (_) {}
  }
  return null
}

async function runJson(binaryPath, args, options = {}) {
  const result = await runProcess(binaryPath, args, options)
  const parsed = parseJson(result.stdout)
  if (result.spawnError) throw new Error(friendlySpawnError(result))
  if (result.timedOut) throw new Error('发布引擎执行超时，请检查网络或代理设置')
  const accept = options.acceptExitCodes || [0]
  if (parsed && typeof parsed.error === 'string' && parsed.error) throw new Error(parsed.error)
  if (!accept.includes(result.code)) {
    throw new Error(extractError(result, parsed))
  }
  if (parsed === null) {
    if (options.allowEmpty) return null
    throw new Error(extractError(result, null) || '发布引擎返回了无法解析的输出')
  }
  return parsed
}

async function getVersion(binaryPath) {
  return runJson(binaryPath, ['version', '-o', 'json'], { timeoutMs: 15000 })
}

async function getStores(binaryPath) {
  const data = await runJson(binaryPath, ['stores', '-o', 'json'], { timeoutMs: 15000 })
  return Array.isArray(data?.stores) ? data.stores : []
}

async function runDoctor(binaryPath, { storeId, fields, pkg, env }) {
  const args = ['doctor', '-s', storeId, '-o', 'json', '--creds-from', 'stdin']
  if (pkg) args.push('-p', pkg)
  return runJson(binaryPath, args, {
    input: buildCredsJson([{ storeId, fields }]),
    env,
    timeoutMs: 120000,
    acceptExitCodes: [0, 1]
  })
}

async function runAudit(binaryPath, { storeEntries, pkg, env }) {
  const args = ['audit', '-p', pkg, '-o', 'json', '--creds-from', 'stdin']
  const names = storeEntries.map((item) => item.storeId)
  if (names.length > 0) args.push('-s', names.join(','))
  return runJson(binaryPath, args, {
    input: buildCredsJson(storeEntries),
    env,
    timeoutMs: 180000,
    acceptExitCodes: [0, 1]
  })
}

async function runListing(binaryPath, { storeEntries, pkg, env }) {
  const args = ['listing', '-p', pkg, '-o', 'json', '--creds-from', 'stdin']
  const names = storeEntries.map((item) => item.storeId)
  if (names.length > 0) args.push('-s', names.join(','))
  return runJson(binaryPath, args, {
    input: buildCredsJson(storeEntries),
    env,
    timeoutMs: 180000,
    acceptExitCodes: [0, 1]
  })
}

/** 执行 upload --progress-stream，并逐行回调 NDJSON 事件。 */
function runUpload(binaryPath, options) {
  const args = ['upload', '-f', options.filePath, '-s', options.stores.map((item) => item.storeId).join(','), '--progress-stream', '-o', 'json', '--creds-from', 'stdin']
  if (options.notes && options.notes.trim()) args.push('--notes', options.notes.trim())
  if (options.oppoTestDesc && options.oppoTestDesc.trim()) args.push('--oppo-test-desc', options.oppoTestDesc.trim())
  if (options.releaseTime) args.push('--release-time', options.releaseTime)
  if (options.dryRun) args.push('--dry-run')
  if (options.sandbox) args.push('--sandbox')
  const timeoutMin = Math.max(1, Number(options.timeoutMin) || 10)
  args.push('-t', `${timeoutMin}m`)

  const events = []
  let preError = ''
  let doneEvent = null

  return new Promise((resolve) => {
    runProcess(binaryPath, args, {
      input: buildCredsJson(options.stores),
      env: options.env,
      timeoutMs: (timeoutMin * 60 + 45) * 1000,
      onSpawn: options.onSpawn,
      onStdoutLine: (line) => {
        const parsed = parseJson(line)
        if (!parsed) return
        if (typeof parsed.type === 'string') {
          events.push(parsed)
          if (parsed.type === 'done') doneEvent = parsed
          options.onEvent?.(parsed)
        } else if (typeof parsed.error === 'string') {
          preError = parsed.error
        }
      },
      onStderrLine: (line) => {
        options.onStderr?.(line)
      }
    }).then((result) => {
      if (result.spawnError) {
        resolve({ error: friendlySpawnError(result), code: result.code, events, stderr: result.stderr, timedOut: false })
        return
      }
      if (preError) {
        resolve({ error: preError, code: result.code, events, stderr: result.stderr, timedOut: result.timedOut })
        return
      }
      if (result.timedOut) {
        resolve({ error: '发布引擎上传超时', code: result.code, events, stderr: result.stderr, timedOut: true })
        return
      }
      if (doneEvent) {
        resolve({ done: doneEvent, error: '', code: result.code, events, stderr: result.stderr, timedOut: false })
        return
      }
      if (result.code === 0) {
        // 极少数情况下没有 done 事件但正常退出，视为完成
        resolve({ done: { type: 'done', results: [] }, error: '', code: result.code, events, stderr: result.stderr, timedOut: false })
        return
      }
      resolve({ error: extractError(result, null), code: result.code, events, stderr: result.stderr, timedOut: false })
    })
  })
}

function resolveBinaryPath({ isPackaged, resourcesPath, appRoot, platform = process.platform, arch = process.arch }) {
  const key = `${platform}-${arch}`
  const exe = platform === 'win32' ? 'shipdesk-engine.exe' : 'shipdesk-engine'
  const candidates = []
  if (isPackaged) {
    candidates.push(path.join(resourcesPath, 'bin', key, exe))
    candidates.push(path.join(resourcesPath, 'app.asar.unpacked', 'resources', 'bin', key, exe))
  } else {
    candidates.push(path.join(appRoot, 'resources', 'bin', key, exe))
  }
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return candidates[0]
}

module.exports = {
  FILE_FIELDS,
  expandHome,
  fieldsToStoreConfig,
  buildCredsJson,
  proxyEnv,
  runProcess,
  runJson,
  runDoctor,
  runAudit,
  runListing,
  runUpload,
  getVersion,
  getStores,
  resolveBinaryPath
}
