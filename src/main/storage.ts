import { app } from 'electron';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { EMPTY_LIBRARY, LibraryProject } from '../shared/types';

const LIBRARY_FILENAME = 'library.json';

function getAppDataDir(): string {
  return path.join(app.getPath('userData'), 'marker-tool');
}

export function getLibraryPath(): string {
  return path.join(getAppDataDir(), LIBRARY_FILENAME);
}

export async function ensureStorage(): Promise<void> {
  await mkdir(getAppDataDir(), { recursive: true });
}

export async function loadLibrary(): Promise<LibraryProject> {
  await ensureStorage();
  const filePath = getLibraryPath();

  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as LibraryProject;
    return {
      ...EMPTY_LIBRARY,
      ...parsed,
      lastOpenedAt: new Date().toISOString()
    };
  } catch {
    return {
      ...EMPTY_LIBRARY,
      lastOpenedAt: new Date().toISOString()
    };
  }
}

export async function saveLibrary(library: LibraryProject): Promise<void> {
  await ensureStorage();
  const filePath = getLibraryPath();
  const payload: LibraryProject = {
    ...library,
    lastOpenedAt: new Date().toISOString()
  };
  await writeFile(filePath, JSON.stringify(payload, null, 2), 'utf8');
}
