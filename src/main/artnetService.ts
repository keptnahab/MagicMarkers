import dgram from 'node:dgram';
import { SMPTETime, TimecodeSettings } from '../shared/types';
import { toArtNetTypeForFps } from '../shared/timecode';

export class ArtNetService {
  private socket: dgram.Socket | null = null;

  private getSocket(): dgram.Socket {
    if (!this.socket) {
      this.socket = dgram.createSocket('udp4');
      this.socket.bind(() => {
        this.socket?.setBroadcast(true);
      });
    }
    return this.socket;
  }

  private buildPacket(tc: SMPTETime): Buffer {
    const packet = Buffer.alloc(18, 0);
    packet.write('Art-Net\0', 0, 'ascii');
    packet[8] = 0x00;
    packet[9] = 0x97;
    packet[10] = 0x00;
    packet[11] = 0x0e;
    packet[14] = tc.frames & 0xff;
    packet[15] = tc.seconds & 0xff;
    packet[16] = tc.minutes & 0xff;
    packet[17] = tc.hours & 0x1f;
    packet[13] = toArtNetTypeForFps(tc.fps) & 0x03;
    return packet;
  }

  send(tc: SMPTETime, tcSettings: TimecodeSettings): void {
    if (!tcSettings.artnet.enabled) {
      return;
    }

    const socket = this.getSocket();
    const packet = this.buildPacket(tc);
    const port = tcSettings.artnet.port || 6454;
    const target = tcSettings.artnet.mode === 'broadcast' ? '255.255.255.255' : tcSettings.artnet.ip || '127.0.0.1';
    socket.send(packet, port, target);
  }

  close(): void {
    this.socket?.close();
    this.socket = null;
  }
}
