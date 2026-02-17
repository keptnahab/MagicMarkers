import { Marker } from './types';

function escapeCsvField(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function serializeMarkersToReaperCsv(markers: Marker[]): string {
  const header = 'Name,Start,Color,Type,Comment';
  const rows = markers
    .slice()
    .sort((a, b) => a.timeSec - b.timeSec)
    .map((marker) => {
      const fields = [
        marker.name,
        marker.timeSec.toFixed(3),
        marker.color ?? '',
        marker.type ?? 'MARKER',
        marker.comment ?? ''
      ];
      return fields.map((v) => escapeCsvField(v)).join(',');
    });
  return [header, ...rows].join('\n');
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];

    if (char === '"') {
      const next = line[i + 1];
      if (inQuotes && next === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === ',' && !inQuotes) {
      result.push(current);
      current = '';
      continue;
    }

    current += char;
  }

  result.push(current);
  return result;
}

export function parseReaperCsvToMarkers(csvText: string): Marker[] {
  const lines = csvText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length <= 1) {
    return [];
  }

  const rows = lines.slice(1);
  return rows.map((row, idx) => {
    const [name, start, color, type, comment] = parseCsvLine(row);
    return {
      id: `marker-${idx}-${Date.now()}`,
      name: name || `Marker ${idx + 1}`,
      timeSec: Number.parseFloat(start) || 0,
      color: color || undefined,
      type: type || undefined,
      comment: comment || undefined
    } satisfies Marker;
  });
}
