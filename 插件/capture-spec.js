'use strict'

const clientFields = {
  clientId: ['Client ID', '客户端 ID', 'API 客户端 ID', '凭证 ID'],
  clientSecret: ['Client Secret', '客户端密钥', 'API 客户端密钥', '凭证密钥', '密钥']
}
const applicationFields = {
  packageName: ['应用包名', '安卓包名', 'Android 包名', '包名', 'Package Name'],
  appId: ['应用 ID', 'App ID', 'Application ID', '应用编号']
}

const captureSpecs = {
  huawei: {
    url: 'https://developer.huawei.com/consumer/cn/hdc-console/index.html',
    pages: [{ host: 'developer.huawei.com', path: '^/consumer/(cn|en)/(hdc-console/(index\\.html)?|service/josp/agc/index\\.html|consoleIframe/api/credentials/1)$' }],
    hint: '打开 API 凭据的「开发者级凭证」页。若使用 Service Account，可选择已下载的 JSON。',
    fields: { ...clientFields, ...applicationFields }
  },
  honor: {
    url: 'https://developer.honor.com/cn/manageCenter/certificate?cardRouteCode=E00069&~id=69',
    pages: [{ host: 'developer.honor.com', path: '^/(cn|en)/manageCenter/certificate/?$' }, { host: 'developer.hihonor.com', path: '^/(cn|en)/manageCenter/certificate/?$' }],
    hint: '打开凭据管理中已有 API 客户端的详情。',
    fields: { ...clientFields, ...applicationFields }
  },
  xiaomi: {
    url: 'https://dev.mi.com/xiaomihyperos/console/app-services/auto-publish-api',
    pages: [{ host: 'dev.mi.com', path: '^/xiaomihyperos/console/app-services/auto-publish-api/?$' }, { host: 'dev.xiaomi.com', path: '^/xiaomihyperos/console/app-services/auto-publish-api/?$' }],
    hint: '打开「自动发布接口」。已有访问密码仅在页面显示时可读取，公钥证书可从已下载文件导入。',
    fields: { userName: ['开发者邮箱', '开发者账号邮箱', '账号邮箱', '开发者账号', 'Email', 'User Name'], privateKey: ['API 访问密码', '接口访问密码', 'API 私钥', 'Private Key', '私钥'], ...applicationFields }
  },
  oppo: {
    url: 'https://open.oppomobile.com/new/ecological/app',
    pages: [{ host: 'open.oppomobile.com', path: '^/(new/ecological/app|new/ecology/myApi|myapi)(/|$)' }],
    hint: '在「生态应用」打开已有服务端应用的 API 凭据详情。',
    fields: { ...clientFields, ...applicationFields }
  },
  vivo: {
    url: 'https://dev.vivo.com.cn/apiAccess/detail',
    pages: [{ host: 'dev.vivo.com.cn', path: '^/(apiAccess|personalCenter)(/|$)' }],
    hint: '打开 API 管理页面。如果凭据显示为星号，可在下方粘贴已保存的完整值。',
    fields: { accessKey: ['Access Key', '访问密钥 ID'], accessSecret: ['Access Secret', '访问密钥', '接口密钥'], ...applicationFields }
  },
  tencent: {
    url: 'https://app.open.qq.com/p/developer/team_manage/apply_api',
    pages: [{ host: 'app.open.qq.com', path: '^/p/(developer/team_manage/(apply_api|account_info)|app/(list|detail|manage))(/|$)' }, { host: 'open.qq.com', path: '^/p/(developer/team_manage/apply_api|app/(list|detail))(/|$)' }],
    hint: '先到「API 发布接口」读取 Access Secret 和开发者 ID，再从应用详情读取 Application ID 与包名。',
    fields: { userId: ['User ID', '开发者 ID', '用户 ID', '账号 ID', '开发者编号'], accessSecret: ['Access Secret', 'API 密钥', '接口密钥'], ...applicationFields }
  }
}

/** 判断浏览器地址是否在指定渠道的官方配置页清单中。 */
function isCapturePage(spec, address) {
  try {
    const url = new URL(address)
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      spec.pages.some(({ host, path }) => host === url.hostname && new RegExp(path, 'u').test(url.pathname))
  } catch {
    return false
  }
}

if (typeof module !== 'undefined') module.exports = { captureSpecs, isCapturePage }
