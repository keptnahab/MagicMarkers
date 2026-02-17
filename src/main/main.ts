import { app, BrowserWindow, dialog, ipcMain, protocol } from 'electron';
import path from 'node:path';
import { access, readFile, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { loadLibrary, saveLibrary } from './storage';
import { LibraryProject, Song } from '../shared/types';
import { TimecodeCoordinator } from './timecodeCoordinator';
import { MagicAnalyzeResult, MagicPresetId, TimecodeTickPayload } from '../shared/ipc';

const tc = new TimecodeCoordinator();
let currentLibrary: LibraryProject | null = null;
const execFileAsync = promisify(execFile);

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

function createWindow(): void {
  const appBasePath = app.getAppPath();
  const preloadPath = path.join(appBasePath, 'dist/main/main/preload.js');
  const rendererIndexPath = path.join(appBasePath, 'dist/renderer/index.html');

  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 760,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // Keep UI scale predictable across launches and machines.
  win.webContents.setZoomFactor(1);
  void win.webContents.setVisualZoomLevelLimits(1, 1);

  const devUrl = process.env.RENDERER_URL;
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(rendererIndexPath);
  }

  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    // Helps diagnose blank/partial renderer output in packaged mode.
    // eslint-disable-next-line no-console
    console.error('[renderer did-fail-load]', code, description, url);
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    // eslint-disable-next-line no-console
    console.error('[renderer process gone]', details.reason, details.exitCode);
  });

  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      // eslint-disable-next-line no-console
      console.error('[renderer console]', sourceId, line, message);
    }
  });
}

async function resolveAnalyzerWorkdir(): Promise<string> {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'app.asar.unpacked'), process.resourcesPath]
    : [process.cwd(), app.getAppPath()];

  for (const candidate of candidates) {
    try {
      const candidateStat = await stat(candidate);
      if (!candidateStat.isDirectory()) {
        continue;
      }
      await access(path.join(candidate, 'analyzer', 'cli.py'), constants.F_OK);
      return candidate;
    } catch {
      continue;
    }
  }

  throw new Error('Analyzer nicht gefunden. Erwartet: analyzer/cli.py im App- oder Projektverzeichnis.');
}

function registerIpc(): void {
  ipcMain.handle('dialog:pickMediaFiles', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Media', extensions: ['wav', 'mp3', 'mp4', 'mov'] }]
    });
    if (result.canceled) return [];
    return result.filePaths;
  });

  ipcMain.handle('dialog:pickCsvFile', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });

  ipcMain.handle('dialog:saveCsvFile', async (_event, content: string, defaultName: string) => {
    const result = await dialog.showSaveDialog({
      defaultPath: defaultName,
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    });

    if (result.canceled || !result.filePath) {
      return false;
    }

    await writeFile(result.filePath, content, 'utf8');
    return true;
  });

  ipcMain.handle('library:load', async () => {
    const lib = await loadLibrary();
    currentLibrary = lib;
    return lib;
  });

  ipcMain.handle('library:save', async (_event, library: LibraryProject) => {
    currentLibrary = library;
    await saveLibrary(library);
  });

  ipcMain.handle('project:export', async (_event, library: LibraryProject) => {
    const result = await dialog.showSaveDialog({
      defaultPath: 'project.json',
      filters: [{ name: 'Project', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return false;
    await writeFile(result.filePath, JSON.stringify(library, null, 2), 'utf8');
    return true;
  });

  ipcMain.handle('project:import', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Project', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePaths[0]) return null;

    const raw = await readFile(result.filePaths[0], 'utf8');
    const parsed = JSON.parse(raw) as LibraryProject;
    currentLibrary = parsed;
    await saveLibrary(parsed);
    return parsed;
  });

  ipcMain.handle('file:readText', async (_event, filePath: string) => {
    return readFile(filePath, 'utf8');
  });

  ipcMain.handle('file:writeText', async (_event, filePath: string, content: string) => {
    await writeFile(filePath, content, 'utf8');
  });

  ipcMain.handle('song:probePath', async (_event, song: Song) => {
    try {
      await access(song.mediaPath, constants.F_OK);
      return { exists: true };
    } catch {
      return { exists: false, message: 'Datei nicht gefunden. Bitte relinken.' };
    }
  });

  ipcMain.handle('song:relinkPath', async (_event, songId: string) => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Media', extensions: ['wav', 'mp3', 'mp4', 'mov'] }]
    });

    if (result.canceled || !result.filePaths[0] || !currentLibrary) {
      return null;
    }

    const target = currentLibrary.songs.find((song) => song.id === songId);
    if (!target) {
      return null;
    }

    target.mediaPath = result.filePaths[0];
    await saveLibrary(currentLibrary);

    return target.mediaPath;
  });

  ipcMain.handle('midi:listOutputs', async () => tc.listMidiOutputs());

  ipcMain.handle('tc:start', async (_event, payload: TimecodeTickPayload) => tc.start(payload));
  ipcMain.handle('tc:pause', async (_event, payload: TimecodeTickPayload) => tc.pause(payload));
  ipcMain.handle('tc:tick', async (_event, payload: TimecodeTickPayload) => tc.tick(payload));
  ipcMain.handle('tc:seek', async (_event, payload: TimecodeTickPayload) => tc.seek(payload));
  ipcMain.handle('tc:stop', async (_event, songId: string) => tc.stop(songId));

  ipcMain.handle('magicMarkers:analyze', async (_event, mediaPath: string, preset: MagicPresetId) => {
    const workdir = await resolveAnalyzerWorkdir();
    const outPath = path.join(app.getPath('temp'), `magic-markers-${randomUUID()}.json`);

    const args = ['-m', 'analyzer.cli', 'analyze', mediaPath, '--out', outPath, '--preset', preset];
    await execFileAsync('python3', args, { cwd: workdir });

    const raw = await readFile(outPath, 'utf8');
    const parsed = JSON.parse(raw) as MagicAnalyzeResult;
    return {
      segments: parsed.segments ?? [],
      markers_suggested: parsed.markers_suggested ?? []
    } satisfies MagicAnalyzeResult;
  });
}

function registerMediaProtocol(): void {
  protocol.handle('media', async (request) => {
    const url = new URL(request.url);
    const targetPath = url.searchParams.get('path');

    if (!targetPath) {
      return new Response('Missing path', { status: 400 });
    }

    const ext = path.extname(targetPath).toLowerCase();
    const mime =
      ext === '.mp3'
        ? 'audio/mpeg'
        : ext === '.wav'
          ? 'audio/wav'
          : ext === '.mp4'
            ? 'video/mp4'
            : ext === '.mov'
              ? 'video/quicktime'
              : 'application/octet-stream';

    const fileStat = await stat(targetPath);
    const totalSize = fileStat.size;
    const range = request.headers.get('range');

    if (range && range.startsWith('bytes=')) {
      const [startRaw, endRaw] = range.replace('bytes=', '').split('-');
      const start = Number.parseInt(startRaw, 10) || 0;
      const end = endRaw ? Number.parseInt(endRaw, 10) : totalSize - 1;
      const safeEnd = Math.min(end, totalSize - 1);
      const safeStart = Math.max(0, Math.min(start, safeEnd));
      const chunkSize = safeEnd - safeStart + 1;

      const stream = createReadStream(targetPath, { start: safeStart, end: safeEnd });
      return new Response(Readable.toWeb(stream) as any, {
        status: 206,
        headers: {
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(chunkSize),
          'Content-Range': `bytes ${safeStart}-${safeEnd}/${totalSize}`,
          'Cache-Control': 'no-cache'
        }
      });
    }

    const stream = createReadStream(targetPath);
    return new Response(Readable.toWeb(stream) as any, {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(totalSize),
        'Cache-Control': 'no-cache'
      }
    });
  });
}

app.whenReady().then(() => {
  registerMediaProtocol();
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  tc.shutdown();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
