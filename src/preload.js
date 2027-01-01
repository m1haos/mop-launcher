// The only bridge between the interface and the main process.

const { contextBridge, ipcRenderer } = require('electron');

function on(channel, callback) {
  const listener = (_e, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('mop', {
  // Window controls
  minimize: () => ipcRenderer.invoke('win:minimize'),
  maximize: () => ipcRenderer.invoke('win:maximize'),
  close: () => ipcRenderer.invoke('win:close'),
  isMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  onMaximized: callback => on('window:maximized', callback),

  // Settings and system info
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setNick: nick => ipcRenderer.invoke('settings:setNick', nick),
  setMusic: onMusic => ipcRenderer.invoke('settings:setMusic', onMusic),
  setMusicVolume: volume => ipcRenderer.invoke('settings:setMusicVolume', volume),
  setGraphics: level => ipcRenderer.invoke('settings:setGraphics', level),
  setMemory: mb => ipcRenderer.invoke('settings:setMemory', mb),
  setLastServer: addr => ipcRenderer.invoke('settings:setLastServer', addr),
  getSystemInfo: () => ipcRenderer.invoke('system:info'),

  // Assets
  getMusic: () => ipcRenderer.invoke('music:get'),
  getBackground: () => ipcRenderer.invoke('assets:background'),

  // Catalog and maps
  listMaps: () => ipcRenderer.invoke('maps:list'),
  refreshMaps: () => ipcRenderer.invoke('maps:refresh'),
  onMaps: callback => on('maps', callback),
  getMapStatus: id => ipcRenderer.invoke('map:status', id),
  getGraphics: id => ipcRenderer.invoke('map:graphics', id),
  play: id => ipcRenderer.invoke('map:play', id),
  join: (id, server) => ipcRenderer.invoke('map:join', id, server),
  openMapFolder: id => ipcRenderer.invoke('map:openFolder', id),
  resetWorld: id => ipcRenderer.invoke('map:resetWorld', id),
  uninstallMap: id => ipcRenderer.invoke('map:uninstall', id),
  getMapDiskSize: id => ipcRenderer.invoke('map:diskSize', id),

  // Helpers and events
  copy: text => ipcRenderer.invoke('clipboard:write', text),
  openFolder: target => ipcRenderer.invoke('folder:open', target),
  onProgress: callback => on('progress', callback),
  onGame: callback => on('game', callback),
});
