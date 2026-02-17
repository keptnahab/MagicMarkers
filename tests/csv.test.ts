import { describe, expect, it } from 'vitest';
import { parseReaperCsvToMarkers, serializeMarkersToReaperCsv } from '../src/shared/csv';
import { Marker } from '../src/shared/types';

describe('REAPER-like CSV markers', () => {
  it('serializes and parses marker rows', () => {
    const markers: Marker[] = [
      { id: '1', name: 'Intro', timeSec: 1.5, color: '#ff0000', type: 'MARKER', comment: 'start' },
      { id: '2', name: 'Drop', timeSec: 32.125, color: '#00ff00', type: 'MARKER' }
    ];

    const csv = serializeMarkersToReaperCsv(markers);
    const parsed = parseReaperCsvToMarkers(csv);

    expect(parsed).toHaveLength(2);
    expect(parsed[0].name).toBe('Intro');
    expect(parsed[0].timeSec).toBe(1.5);
    expect(parsed[1].name).toBe('Drop');
    expect(parsed[1].timeSec).toBe(32.125);
  });

  it('handles quoted commas', () => {
    const csv = 'Name,Start,Color,Type,Comment\n"Verse, A",4.000,,MARKER,"line, one"';
    const parsed = parseReaperCsvToMarkers(csv);
    expect(parsed[0].name).toBe('Verse, A');
    expect(parsed[0].comment).toBe('line, one');
  });
});
