'use strict'

/** 读取用户选中的小型密钥文件，将小米二进制证书转换成适配器可用的 PEM。 */
async function readCredentialFile(file, key) {
  if (file.size > 65536) throw new Error('凭据文件不能超过 64 KB')
  if (key === 'publicKey') {
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (bytes[0] === 0x30) {
      let source = ''
      for (const byte of bytes) source += String.fromCharCode(byte)
      const encoded = btoa(source).match(/.{1,64}/g).join('\n')
      return '-----BEGIN CERTIFICATE-----\n' + encoded + '\n-----END CERTIFICATE-----'
    }
  }
  return file.text()
}
