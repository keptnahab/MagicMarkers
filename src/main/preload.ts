import { contextBridge, ipcRenderer } from 'electron';
import { ElectronApi } from '../shared/ipc';

const api: ElectronApi = {
  pickMediaFiles: () => ipcRenderer.invoke('dialog:pickMediaFiles'),
  pickCsvFile: () => ipcRenderer.invoke('dialog:pickCsvFile'),
  saveCsvFile: (content, defaultName) => ipcRenderer.invoke('dialog:saveCsvFile', content, defaultName),

  loadLibrary: () => ipcRenderer.invoke('library:load'),
  saveLibrary: (library) => ipcRenderer.invoke('library:save', library),
  exportProjectJson: (library) => ipcRenderer.invoke('project:export', library),
  importProjectJson: () => ipcRenderer.invoke('project:import'),

  readFileText: (filePath) => ipcRenderer.invoke('file:readText', filePath),
  writeFileText: (filePath, content) => ipcRenderer.invoke('file:writeText', filePath, content),
  probeSongPath: (song) => ipcRenderer.invoke('song:probePath', song),
  relinkSongPath: (songId) => ipcRenderer.invoke('song:relinkPath', songId),

  listMidiOutputs: () => ipcRenderer.invoke('midi:listOutputs'),

  tcStart: (payload) => ipcRenderer.invoke('tc:start', payload),
  tcPause: (payload) => ipcRenderer.invoke('tc:pause', payload),
  tcStop: (songId) => ipcRenderer.invoke('tc:stop', songId),
  tcTick: (payload) => ipcRenderer.invoke('tc:tick', payload),
  tcSeek: (payload) => ipcRenderer.invoke('tc:seek', payload),

  magicMarkersAnalyze: (mediaPath, preset) => ipcRenderer.invoke('magicMarkers:analyze', mediaPath, preset)
};

contextBridge.exposeInMainWorld('api', api);
