import { LibraryProject, Song, SMPTETime } from './types';

export interface SongDiagnostics {
  exists: boolean;
  message?: string;
}

export interface TimecodeTickPayload {
  songId: string;
  smpte: SMPTETime;
  songTc: Song['tc'];
  isPlaying: boolean;
}

export type MagicPresetId = 'pop_edm' | 'rock_metal' | 'acoustic';

export interface MagicSegment {
  start: number;
  end: number;
  label: string;
  confidence: number;
}

export interface MagicMarker {
  time_sec: number;
  label: string;
  confidence: number;
  source: 'segment' | 'highlight' | 'drop';
}

export interface MagicAnalyzeResult {
  segments: MagicSegment[];
  markers_suggested: MagicMarker[];
}

export interface ElectronApi {
  pickMediaFiles: () => Promise<string[]>;
  pickCsvFile: () => Promise<string | null>;
  saveCsvFile: (content: string, defaultName: string) => Promise<boolean>;

  loadLibrary: () => Promise<LibraryProject>;
  saveLibrary: (library: LibraryProject) => Promise<void>;
  exportProjectJson: (library: LibraryProject) => Promise<boolean>;
  importProjectJson: () => Promise<LibraryProject | null>;

  readFileText: (filePath: string) => Promise<string>;
  writeFileText: (filePath: string, content: string) => Promise<void>;
  probeSongPath: (song: Song) => Promise<SongDiagnostics>;
  relinkSongPath: (songId: string) => Promise<string | null>;

  listMidiOutputs: () => Promise<Array<{ id: string; name: string }>>;

  tcStart: (payload: TimecodeTickPayload) => Promise<void>;
  tcPause: (payload: TimecodeTickPayload) => Promise<void>;
  tcStop: (songId: string) => Promise<void>;
  tcTick: (payload: TimecodeTickPayload) => Promise<void>;
  tcSeek: (payload: TimecodeTickPayload) => Promise<void>;

  magicMarkersAnalyze: (mediaPath: string, preset: MagicPresetId) => Promise<MagicAnalyzeResult>;
}
