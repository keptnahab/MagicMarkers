import { FpsValue, SMPTETime } from './types';

const FPS_TO_INT = (fps: FpsValue): number => (fps === 29.97 ? 30 : fps);

export function applyOffset(seconds: number, offsetSec: number): number {
  return seconds + offsetSec;
}

export function clampTimecodeSeconds(seconds: number, allowNegative = false): number {
  if (allowNegative) {
    return seconds;
  }
  return Math.max(0, seconds);
}

export function secondsToSMPTE(seconds: number, fps: FpsValue): SMPTETime {
  const fpsInt = FPS_TO_INT(fps);
  const clamped = Math.max(0, seconds);
  const totalFrames = Math.round(clamped * fpsInt);

  const frames = totalFrames % fpsInt;
  const totalSeconds = Math.floor(totalFrames / fpsInt);
  const secs = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const mins = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  return {
    hours,
    minutes: mins,
    seconds: secs,
    frames,
    fps
  };
}

export function formatSMPTE(tc: SMPTETime): string {
  const hh = tc.hours.toString().padStart(2, '0');
  const mm = tc.minutes.toString().padStart(2, '0');
  const ss = tc.seconds.toString().padStart(2, '0');
  const ff = tc.frames.toString().padStart(2, '0');
  return `${hh}:${mm}:${ss}:${ff}`;
}

export function toArtNetTypeForFps(fps: FpsValue): number {
  if (fps === 24) return 0;
  if (fps === 25) return 1;
  if (fps === 29.97) return 2;
  return 3;
}
