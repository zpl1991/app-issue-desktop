'use strict'

const { contextBridge, ipcRenderer, webUtils } = require('electron')

function invoke(name, payload) {
  return ipcRenderer.invoke('apkgo:' + name, payload)
}

function inspectDrop(file) {
  const filePath = webUtils.getPathForFile(file)
  if (!filePath) throw new Error('请选择本机安装包')
  return invoke('inspect', filePath)
}

function subscribe(callback) {
  const handler = (_event, payload) => callback(payload)
  ipcRenderer.on('apkgo:event', handler)
  return () => ipcRenderer.removeListener('apkgo:event', handler)
}

contextBridge.exposeInMainWorld('apkgo', {
  platform: process.platform,
  state: () => invoke('state'),
  choosePackage: () => invoke('choosePackage'),
  inspectPath: (filePath) => invoke('inspect', filePath),
  inspectDrop,
  startPublish: (payload) => invoke('publish:start', payload),
  cancelPublish: (releaseId) => invoke('publish:cancel', { releaseId }),
  retryRelease: (payload) => invoke('publish:retry', payload),
  syncHistory: () => invoke('history:sync'),
  auditApp: (payload) => invoke('audit:app', payload),
  auditAll: () => invoke('audit:all'),
  fetchListing: (payload) => invoke('listing:fetch', payload),
  saveAccount: (input) => invoke('account:save', input),
  accountFields: (id) => invoke('account:fields', id),
  updateAccountMeta: (id, patch) => invoke('account:updateMeta', { id, patch }),
  verifyAccount: (id, pkg) => invoke('account:verify', { id, pkg }),
  deleteAccount: (id) => invoke('account:delete', id),
  saveApp: (input) => invoke('app:save', input),
  updatePrefs: (patch) => invoke('prefs:update', patch),
  markNotificationsRead: (ids) => invoke('notifications:read', ids),
  chooseFile: (payload) => invoke('chooseFile', payload),
  chooseDirectory: () => invoke('chooseDirectory'),
  cleanArchive: () => invoke('archive:clean'),
  exportVault: (passphrase) => invoke('vault:export', { passphrase }),
  importVault: (passphrase) => invoke('vault:import', { passphrase }),
  openExternal: (url) => invoke('openExternal', url),
  openPath: (target) => invoke('openPath', target),
  openExtensionDir: () => invoke('openExtensionDir'),
  copy: (text) => invoke('copy', text),
  bridgeGeneratePairCode: () => invoke('bridge:pairCode'),
  bridgeRevoke: () => invoke('bridge:revoke'),
  bridgeCreateTask: (payload) => invoke('bridge:createTask', payload),
  bridgeCancelTask: () => invoke('bridge:cancelTask'),
  bridgeResolveImport: (payload) => invoke('bridge:resolveImport', payload),
  subscribe
})
