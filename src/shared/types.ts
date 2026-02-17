export type MediaType = 'audio' | 'video';

export interface Marker {
  id: string;
  timeSec: number;
  name: string;
  color?: string;
  type?: string;
  comment?: string;
}

export interface Segment {
  id: string;
  startSec: number;
  endSec: number;
  label: string;
  confidence: number;
}

export type FpsValue = 24 | 25 | 29.97 | 30;

export interface TimecodeSettings {
  fps: FpsValue;
  offsetSec: number;
  allowNegative?: boolean;
  artnet: {
    enabled: boolean;
    mode: 'broadcast' | 'unicast';
    ip?: string;
    port: number;
    freezeOnPause: boolean;
    sendRateHz?: number;
  };
  mtc: {
    enabled: boolean;
    midiOutId?: string;
    sendFullFrameOnStart: boolean;
    sendFullFrameOnSeek: boolean;
    freezeOnPause: boolean;
  };
}

export interface Song {
  id: string;
  displayName: string;
  mediaPath: string;
  mediaType: MediaType;
  durationSec: number;
  bpm?: number;
  markers: Marker[];
  segments: Segment[];
  tc: TimecodeSettings;
}

export interface LibraryProject {
  version: string;
  songs: Song[];
  selectedSongId?: string;
  lastOpenedAt: string;
}

export interface SMPTETime {
  hours: number;
  minutes: number;
  seconds: number;
  frames: number;
  fps: FpsValue;
}

export const DEFAULT_TC_SETTINGS: TimecodeSettings = {
  fps: 25,
  offsetSec: 0,
  allowNegative: false,
  artnet: {
    enabled: false,
    mode: 'broadcast',
    port: 6454,
    freezeOnPause: true,
    sendRateHz: 25
  },
  mtc: {
    enabled: false,
    sendFullFrameOnStart: true,
    sendFullFrameOnSeek: true,
    freezeOnPause: true
  }
};

export const EMPTY_LIBRARY: LibraryProject = {
  version: '1.0.0',
  songs: [],
  lastOpenedAt: new Date(0).toISOString()
};
