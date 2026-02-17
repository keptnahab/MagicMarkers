import { ArtNetService } from './artnetService';
import { MtcService } from './mtcService';
import { TimecodeTickPayload } from '../shared/ipc';
import { SMPTETime, TimecodeSettings } from '../shared/types';

interface ActiveState {
  songId: string;
  tc: TimecodeSettings;
  smpte: SMPTETime;
  playing: boolean;
}

export class TimecodeCoordinator {
  private artnet = new ArtNetService();

  private mtc = new MtcService();

  private state: ActiveState | null = null;

  private qfTimer: NodeJS.Timeout | null = null;

  private qfNextAt = 0;

  start(payload: TimecodeTickPayload): void {
    this.state = {
      songId: payload.songId,
      tc: payload.songTc,
      smpte: payload.smpte,
      playing: payload.isPlaying
    };

    if (payload.songTc.mtc.sendFullFrameOnStart) {
      this.mtc.sendFullFrame(payload.smpte, payload.songTc);
    }
    this.sendCurrentFrame();
    this.startQuarterFrameScheduler();
  }

  pause(payload: TimecodeTickPayload): void {
    if (!this.state || this.state.songId !== payload.songId) {
      return;
    }
    this.state.playing = false;
    this.state.smpte = payload.smpte;

    if (!payload.songTc.mtc.freezeOnPause) {
      this.stopQuarterFrameScheduler();
    }
  }

  seek(payload: TimecodeTickPayload): void {
    this.state = {
      songId: payload.songId,
      tc: payload.songTc,
      smpte: payload.smpte,
      playing: payload.isPlaying
    };

    if (payload.songTc.mtc.sendFullFrameOnSeek) {
      this.mtc.sendFullFrame(payload.smpte, payload.songTc);
    }

    this.sendCurrentFrame();
  }

  tick(payload: TimecodeTickPayload): void {
    if (!this.state || this.state.songId !== payload.songId) {
      this.start(payload);
      return;
    }

    this.state.tc = payload.songTc;
    this.state.smpte = payload.smpte;
    this.state.playing = payload.isPlaying;

    this.artnet.send(payload.smpte, payload.songTc);
  }

  stop(songId: string): void {
    if (!this.state || this.state.songId !== songId) {
      return;
    }

    this.stopQuarterFrameScheduler();
    this.state = null;
  }

  listMidiOutputs(): Array<{ id: string; name: string }> {
    return this.mtc.listPorts();
  }

  shutdown(): void {
    this.stopQuarterFrameScheduler();
    this.artnet.close();
    this.mtc.disconnect();
  }

  private sendCurrentFrame(): void {
    if (!this.state) return;
    this.artnet.send(this.state.smpte, this.state.tc);
    this.mtc.sendQuarterFrame(this.state.smpte, this.state.tc);
  }

  private startQuarterFrameScheduler(): void {
    this.stopQuarterFrameScheduler();
    this.qfNextAt = Date.now();

    const run = () => {
      if (!this.state) return;

      const fps = this.state.tc.fps === 29.97 ? 30 : this.state.tc.fps;
      const intervalMs = 1000 / (fps * 8);
      this.qfNextAt += intervalMs;
      const now = Date.now();

      if (this.state.playing || this.state.tc.mtc.freezeOnPause) {
        this.mtc.sendQuarterFrame(this.state.smpte, this.state.tc);
      }

      const delay = Math.max(1, this.qfNextAt - now);
      this.qfTimer = setTimeout(run, delay);
    };

    this.qfTimer = setTimeout(run, 1);
  }

  private stopQuarterFrameScheduler(): void {
    if (this.qfTimer) {
      clearTimeout(this.qfTimer);
      this.qfTimer = null;
    }
  }
}
