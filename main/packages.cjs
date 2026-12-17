'use strict'

const path = require('node:path')
const fs = require('node:fs')
const crypto = require('node:crypto')
const yauzl = require('yauzl')
const plist = require('plist')
const bplist = require('bplist-parser')
const ApkParser = require('app-info-parser')
const ManifestParser = require('app-info-parser/src/xml-parser/manifest')

const SUPPORTED = new Set(['.apk', '.aab', '.app'])
const MAX_ENTRY = 8 * 1024 * 1024
const ANDROID_NS = 'http://schemas.android.com/apk/res/android'

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

async function sha256File(file) {
  const hash = crypto.createHash('sha256')
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(file)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', resolve)
  })
  return hash.digest('hex')
}

async function readZipEntries(file, wanted) {
  const zip = await yauzl.openPromise(file, { autoClose: false, lazyEntries: true })
  const entries = new Map()
  const abis = new Set()
  try {
    for await (const entry of zip.eachEntry()) {
      const abi = /^lib\/([^/]+)\/[^/]+\.so$/.exec(entry.fileName)
      if (abi) abis.add(abi[1])
      if (!wanted(entry.fileName)) continue
      if (entry.uncompressedSize > MAX_ENTRY) continue
      const chunks = []
      for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk)
      entries.set(entry.fileName, Buffer.concat(chunks))
    }
  } finally {
    zip.close()
  }
  return { entries, abis: [...abis].sort() }
}

function readVarint(buf, offset) {
  let result = 0n
  let shift = 0n
  let pos = offset
  while (pos < buf.length) {
    const byte = buf[pos++]
    result |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return [result, pos]
    shift += 7n
    if (shift > 70n) break
  }
  throw new Error('AAB manifest 数据损坏')
}

function parseProtoFields(buf) {
  const out = []
  let offset = 0
  while (offset < buf.length) {
    let tag
    ;[tag, offset] = readVarint(buf, offset)
    const number = Number(tag >> 3n)
    const wire = Number(tag & 7n)
    if (wire === 0) {
      let value
      ;[value, offset] = readVarint(buf, offset)
      out.push({ number, wire, value })
    } else if (wire === 2) {
      let length
      ;[length, offset] = readVarint(buf, offset)
      const end = offset + Number(length)
      if (end > buf.length) throw new Error('AAB manifest 数据截断')
      out.push({ number, wire, value: buf.subarray(offset, end) })
      offset = end
    } else if (wire === 5) {
      out.push({ number, wire, value: buf.subarray(offset, offset + 4) })
      offset += 4
    } else if (wire === 1) {
      out.push({ number, wire, value: buf.subarray(offset, offset + 8) })
      offset += 8
    } else {
      throw new Error('AAB manifest 字段格式不支持')
    }
  }
  return out
}

function protoBytes(message, number) {
  return message.find((item) => item.number === number && Buffer.isBuffer(item.value))?.value
}

function protoString(message, number) {
  return protoBytes(message, number)?.toString('utf8')
}

function attributeString(attribute) {
  const compiled = protoBytes(attribute, 6)
  if (compiled) {
    const item = parseProtoFields(compiled)
    const string = protoBytes(item, 2) || protoBytes(item, 3)
    return string ? protoString(parseProtoFields(string), 1) : protoString(attribute, 3)
  }
  return protoString(attribute, 3)
}

function attributeInteger(attribute) {
  const compiled = protoBytes(attribute, 6)
  if (compiled) {
    const primitive = protoBytes(parseProtoFields(compiled), 7)
    if (!primitive) {
      const raw = attribute.filter((field) => field.number !== 6)
      return raw.length > 0 ? attributeInteger(raw) : undefined
    }
    const value = parseProtoFields(primitive).find((field) => field.number === 6 || field.number === 7)?.value
    return typeof value === 'bigint' && value > 0n && value <= 2147483647n ? value.toString() : undefined
  }
  const value = protoString(attribute, 3)
  return value && /^[1-9]\d*$/.test(value) ? value : undefined
}

function readAabManifest(manifest) {
  const element = protoBytes(parseProtoFields(manifest), 1)
  if (!element) throw new Error('AAB 缺少 manifest 根节点')
  const root = parseProtoFields(element)
  if (protoString(root, 3) !== 'manifest') throw new Error('AAB 根节点不是 manifest')
  const attributes = root
    .filter((field) => field.number === 4 && Buffer.isBuffer(field.value))
    .map((field) => parseProtoFields(field.value))
  const attribute = (name, namespace) => {
    const matches = attributes.filter((item) => protoString(item, 2) === name && (protoString(item, 1) || '') === namespace)
    return matches[0]
  }
  const pkgAttr = attribute('package', '')
  const packageName = pkgAttr && protoString(pkgAttr, 3)
  if (!packageName) throw new Error('AAB 缺少 package')
  const versionNameAttr = attribute('versionName', ANDROID_NS)
  const versionCodeAttr = attribute('versionCode', ANDROID_NS)
  return {
    packageName,
    versionName: versionNameAttr ? attributeString(versionNameAttr) : '',
    versionCode: versionCodeAttr ? attributeInteger(versionCodeAttr) : ''
  }
}

function colorFor(platform, name) {
  const palette = platform === 'harmony'
    ? ['#0d9488', '#0f766e', '#0e7490']
    : ['#f97316', '#0284c7', '#2563eb', '#7c3aed', '#db2777', '#059669']
  const key = [...String(name || 'app')].reduce((sum, ch) => sum + ch.codePointAt(0), 0)
  return palette[key % palette.length]
}

async function inspectApk(file) {
  let info = null
  try {
    info = await new ApkParser(file).parse()
  } catch (_) {
    const { entries } = await readZipEntries(file, (name) => /^AndroidManifest\.xml$/i.test(name))
    const bytes = entries.get('AndroidManifest.xml')
    if (!bytes) throw new Error('无法读取 AndroidManifest.xml，不是有效的 APK')
    const manifest = new ManifestParser(bytes).parse()
    info = {
      package: manifest.package,
      versionName: manifest.versionName,
      versionCode: manifest.versionCode,
      application: manifest.application
    }
  }
  const label = Array.isArray(info.application?.label) ? info.application.label[0] : info.application?.label
  return {
    platform: 'android',
    pkg: info.package || '',
    appName: label || '',
    version: info.versionName || '',
    build: info.versionCode === undefined || info.versionCode === null ? '' : String(info.versionCode)
  }
}

async function inspectAab(file) {
  const { entries } = await readZipEntries(file, (name) => /^base\/manifest\/AndroidManifest\.xml$/i.test(name))
  const bytes = entries.get('base/manifest/AndroidManifest.xml')
  if (!bytes) throw new Error('无法读取 AAB manifest，不是有效的 AAB')
  const info = readAabManifest(bytes)
  return {
    platform: 'android',
    pkg: info.packageName || '',
    appName: '',
    version: info.versionName || '',
    build: info.versionCode || ''
  }
}

async function inspectHarmony(file) {
  const { entries } = await readZipEntries(file, (name) => name === 'pack.info')
  const bytes = entries.get('pack.info')
  if (!bytes) throw new Error('无法读取 pack.info，不是有效的鸿蒙 .app 整包')
  const info = JSON.parse(bytes.toString('utf8'))
  const app = info?.summary?.app || {}
  return {
    platform: 'harmony',
    pkg: app.bundleName || '',
    appName: '',
    version: app?.version?.name || '',
    build: app?.version?.code === undefined ? '' : String(app.version.code)
  }
}

async function inspectIpa(file) {
  const { entries } = await readZipEntries(file, (name) => /^Payload\/[^/]+\.app\/Info\.plist$/i.test(name))
  const bytes = entries.values().next().value
  if (!bytes) throw new Error('无法读取 Info.plist，不是有效的 IPA')
  const info = bytes.subarray(0, 8).toString() === 'bplist00'
    ? bplist.parseBuffer(bytes)[0]
    : plist.parse(bytes.toString('utf8'))
  return {
    platform: 'ios',
    pkg: info.CFBundleIdentifier || '',
    appName: info.CFBundleDisplayName || info.CFBundleName || '',
    version: info.CFBundleShortVersionString || '',
    build: String(info.CFBundleVersion || '')
  }
}

/** 解析本地安装包元信息，供发布工作台展示和发布引擎上传使用。 */
async function inspectPackage(file) {
  if (typeof file !== 'string' || !file) throw new Error('请选择安装包文件')
  const resolved = path.resolve(file)
  const stat = await fs.promises.stat(resolved)
  if (!stat.isFile()) throw new Error('选择的不是文件')
  const ext = path.extname(resolved).toLowerCase()
  if (ext === '.ipa') throw new Error('本地发布引擎暂不支持 iOS .ipa，仅支持 .apk / .aab / 鸿蒙 .app')
  if (ext === '.hap') throw new Error('鸿蒙仅支持 DevEco Studio 打出的签名 .app 整包，不支持单个 .hap')
  if (!SUPPORTED.has(ext)) throw new Error('仅支持 .apk / .aab / 鸿蒙 .app 安装包')

  let parsed
  if (ext === '.apk') parsed = await inspectApk(resolved)
  else if (ext === '.aab') parsed = await inspectAab(resolved)
  else parsed = await inspectHarmony(resolved)

  let abis = []
  if (ext === '.apk') {
    try {
      const { abis: found } = await readZipEntries(resolved, () => false)
      abis = found
    } catch (_) {
      abis = []
    }
  }

  const fileName = path.basename(resolved)
  const fallbackName = fileName.replace(/\.[^.]+$/, '')
  const appName = parsed.appName || fallbackName
  const abi = abis.length > 0
    ? abis.join(' / ')
    : ext === '.aab'
      ? 'Android App Bundle'
      : parsed.platform === 'harmony'
        ? 'HarmonyOS App Pack'
        : '通用 APK'
  const sha256 = await sha256File(resolved)
  return {
    filePath: resolved,
    fileName,
    ext,
    platform: parsed.platform,
    appName,
    pkg: parsed.pkg || '',
    version: parsed.version || '0.0.0',
    build: parsed.build || '0',
    size: formatBytes(stat.size),
    sizeBytes: stat.size,
    abi,
    sha256,
    color: colorFor(parsed.platform, appName),
    initial: [...appName][0]?.toUpperCase() || 'A'
  }
}

module.exports = { inspectPackage, formatBytes, SUPPORTED }
