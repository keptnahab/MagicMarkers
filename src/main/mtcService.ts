import { FpsValue, SMPTETime, TimecodeSettings } from '../shared/types';

interface MidiPort {
  id: string;
  name: string;
}

type MidiLib = {
  Output: new () => {
    getPortCount: () => number;
    getPortName: (index: number) => string;
    openPort: (index: number) => void;
    closePort: () => void;
    sendMessage: (message: number[]) => void;
  };
};

function safeMidiLib(): MidiLib | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    return require('midi') as MidiLib;
  } catch {
    return null;
  }
}

function fpsRateCode(fps: FpsValue): number {
  if (fps === 24) return 0;
  if (fps === 25) return 1;
  if (fps === 29.97) return 2;
  return 3;
}

function encodeQuarterFrame(index: number, tc: SMPTETime): number {
  const n = index & 0x07;
  const h = tc.hours & 0x1f;
  const rate = fpsRateCode(tc.fps);

  const values = [
    tc.frames & 0x0f,
    (tc.frames >> 4) & 0x01,
    tc.seconds & 0x0f,
    (tc.seconds >> 4) & 0x03,
    tc.minutes & 0x0f,
    (tc.minutes >> 4) & 0x03,
    h & 0x0f,
    ((h >> 4) & 0x01) | (rate << 1)
  ];

  return (n << 4) | (values[n] & 0x0f);
}

export class MtcService {
  private midiLib: MidiLib | null = safeMidiLib();

  private output: InstanceType<MidiLib['Output']> | null = null;

  private outputId: string | null = null;

  private qfIndex = 0;

  listPorts(): MidiPort[] {
    if (!this.midiLib) return [];

    const temp = new this.midiLib.Output();
    const ports: MidiPort[] = [];
    const count = temp.getPortCount();
    for (let i = 0; i < count; i += 1) {
      ports.push({ id: `${i}`, name: temp.getPortName(i) });
    }
    temp.closePort();
    return ports;
  }

  connect(portId?: string): void {
    if (!this.midiLib || !portId) {
      this.disconnect();
      return;
    }

    if (this.outputId === portId && this.output) {
      return;
    }

    this.disconnect();

    this.output = new this.midiLib.Output();
    this.output.openPort(Number(portId));
    this.outputId = portId;
  }

  disconnect(): void {
    this.output?.closePort();
    this.output = null;
    this.outputId = null;
    this.qfIndex = 0;
  }

  sendQuarterFrame(tc: SMPTETime, settings: TimecodeSettings): void {
    if (!settings.mtc.enabled) return;
    if (!this.midiLib) return;

    this.connect(settings.mtc.midiOutId);
    if (!this.output) return;

    const data = encodeQuarterFrame(this.qfIndex, tc);
    this.output.sendMessage([0xf1, data]);
    this.qfIndex = (this.qfIndex + 1) % 8;
  }

  sendFullFrame(tc: SMPTETime, settings: TimecodeSettings): void {
    if (!settings.mtc.enabled) return;
    if (!this.midiLib) return;

    this.connect(settings.mtc.midiOutId);
    if (!this.output) return;

    const rate = fpsRateCode(tc.fps);
    const hh = ((rate & 0x03) << 5) | (tc.hours & 0x1f);
    const msg = [0xf0, 0x7f, 0x7f, 0x01, 0x01, hh, tc.minutes & 0x3f, tc.seconds & 0x3f, tc.frames & 0x1f, 0xf7];
    this.output.sendMessage(msg);
  }
}
