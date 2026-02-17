import { describe, expect, it } from 'vitest';
import { applyOffset, clampTimecodeSeconds, secondsToSMPTE } from '../src/shared/timecode';

describe('secondsToSMPTE', () => {
  it('converts with frame rounding at 25 fps', () => {
    const tc = secondsToSMPTE(12.04, 25);
    expect(tc.hours).toBe(0);
    expect(tc.minutes).toBe(0);
    expect(tc.seconds).toBe(12);
    expect(tc.frames).toBe(1);
  });

  it('handles exact frame boundaries at 30 fps', () => {
    const tc = secondsToSMPTE(1 / 30, 30);
    expect(tc.seconds).toBe(0);
    expect(tc.frames).toBe(1);
  });

  it('clamps negative seconds to zero for display conversion', () => {
    const tc = secondsToSMPTE(-2, 25);
    expect(tc.hours).toBe(0);
    expect(tc.minutes).toBe(0);
    expect(tc.seconds).toBe(0);
    expect(tc.frames).toBe(0);
  });
});

describe('offset and clamp', () => {
  it('applies positive and negative offsets', () => {
    expect(applyOffset(10, 1.5)).toBe(11.5);
    expect(applyOffset(10, -2)).toBe(8);
  });

  it('clamps to 0 when negatives are not allowed', () => {
    expect(clampTimecodeSeconds(-1.2, false)).toBe(0);
  });

  it('preserves negatives when allowed', () => {
    expect(clampTimecodeSeconds(-1.2, true)).toBe(-1.2);
  });
});
