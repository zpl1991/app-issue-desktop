'use strict'

const client = [['clientId', 'Client ID'], ['clientSecret', 'Client Secret', 'secret']]
const agcFile = [['serviceAccountJson', 'AGC 服务账号 JSON', 'file', '.json']]

const channels = {
  huawei: { name: '华为', mark: '华', color: '#e11d48', formats: ['apk', 'aab'], console: 'https://developer.huawei.com/consumer/cn/service/josp/agc/index.html', fields: client, files: agcFile },
  honor: { name: '荣耀', mark: '荣', color: '#2563eb', formats: ['apk'], console: 'https://developer.honor.com/', fields: client, experimental: true },
  xiaomi: { name: '小米', mark: '米', color: '#ea580c', formats: ['apk'], console: 'https://dev.mi.com/', fields: [['userName', '开发者邮箱'], ['privateKey', 'API 访问密码', 'secret']], files: [['publicKey', '平台公钥或证书', 'file', '.pem,.pub,.cer,.crt']] },
  oppo: { name: 'OPPO', mark: 'O', color: '#059669', formats: ['apk'], console: 'https://open.oppomobile.com/', fields: client },
  vivo: { name: 'vivo', mark: 'v', color: '#4f46e5', formats: ['apk'], console: 'https://dev.vivo.com.cn/', fields: [['accessKey', 'Access Key'], ['accessSecret', 'Access Secret', 'secret']] },
  tencent: { name: '应用宝', mark: '应', color: '#0284c7', formats: ['apk'], console: 'https://open.qq.com/', fields: [['userId', 'User ID'], ['accessSecret', 'Access Secret', 'secret']] },
  app_store: { name: 'App Store', mark: 'A', color: '#111827', formats: ['ipa'], console: 'https://appstoreconnect.apple.com/', fields: [['appleId', 'Apple ID'], ['appPassword', 'App 专用密码', 'secret'], ['apiIssuerId', 'Issuer ID'], ['apiKeyId', 'Key ID']], files: [['privateKey', 'App Store Connect 团队私钥', 'file', '.p8']] },
  harmony: { name: '鸿蒙市场', mark: '鸿', color: '#0f766e', formats: ['app', 'hap'], console: 'https://developer.huawei.com/consumer/cn/service/josp/agc/index.html', fields: client, files: agcFile },
  google_play: { name: 'Google Play', mark: 'G', color: '#16a34a', formats: ['aab'], console: 'https://play.google.com/console/', fields: [], files: [['serviceAccountJson', '服务账号 JSON', 'file', '.json']] },
  meizu: { name: '魅族', mark: '魅', color: '#0284c7', formats: ['apk'], console: 'https://open.flyme.cn/', fields: client, experimental: true },
  samsung: { name: 'Samsung', mark: 'S', color: '#1941a7', formats: ['apk'], console: 'https://seller.samsungapps.com/', fields: [['serviceAccountId', 'Service Account ID']], files: [['privateKey', 'RSA 私钥', 'file', '.pem,.key']], experimental: true },
  pgyer: { name: '蒲公英', mark: '蒲', color: '#0d9488', formats: ['apk', 'ipa'], console: 'https://www.pgyer.com/my', fields: [['apiKey', 'API Key', 'secret']] }
}

if (typeof module !== 'undefined') module.exports = channels
