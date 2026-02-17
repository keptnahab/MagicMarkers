import { useEffect, useMemo, useRef, useState } from 'react';
import { parseReaperCsvToMarkers, serializeMarkersToReaperCsv } from '@shared/csv';
import { MagicPresetId, TimecodeTickPayload } from '@shared/ipc';
import { applyOffset, clampTimecodeSeconds, formatSMPTE, secondsToSMPTE } from '@shared/timecode';
import { DEFAULT_TC_SETTINGS, EMPTY_LIBRARY, LibraryProject, Marker, Song } from '@shared/types';
import { WaveformView } from './components/WaveformView';

function fmtClock(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mm = Math.floor(clamped / 60).toString().padStart(2, '0');
  const ss = Math.floor(clamped % 60).toString().padStart(2, '0');
  const ms = Math.floor((clamped % 1) * 1000).toString().padStart(3, '0');
  return `${mm}:${ss}.${ms}`;
}

function mediaTypeForPath(filePath: string): Song['mediaType'] {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  return ext === 'mp4' || ext === 'mov' ? 'video' : 'audio';
}

function toMediaSrc(filePath: string): string {
  return `media://local/file?path=${encodeURIComponent(filePath)}`;
}

function buildSong(name: string, mediaPath: string): Song {
  return {
    id: crypto.randomUUID(),
    displayName: name,
    mediaPath,
    mediaType: mediaTypeForPath(mediaPath),
    durationSec: 0,
    markers: [],
    segments: [],
    tc: structuredClone(DEFAULT_TC_SETTINGS)
  };
}

export function App(): JSX.Element {
  const [library, setLibrary] = useState<LibraryProject>(EMPTY_LIBRARY);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [waveZoomX, setWaveZoomX] = useState(140);
  const [waveZoomY, setWaveZoomY] = useState(1.2);
  const [waveAutoScroll, setWaveAutoScroll] = useState(true);
  const [magicPreset, setMagicPreset] = useState<MagicPresetId>('pop_edm');
  const [magicBusy, setMagicBusy] = useState(false);
  const [midiPorts, setMidiPorts] = useState<Array<{ id: string; name: string }>>([]);
  const [status, setStatus] = useState('Idle');

  const mediaRef = useRef<HTMLAudioElement | HTMLVideoElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const prevSongIdRef = useRef<string | undefined>(undefined);

  const selectedSong = useMemo(
    () => library.songs.find((song) => song.id === library.selectedSongId) ?? null,
    [library]
  );

  const smpte = useMemo(() => {
    if (!selectedSong) return '00:00:00:00';
    const adjusted = clampTimecodeSeconds(
      applyOffset(currentTime, selectedSong.tc.offsetSec),
      Boolean(selectedSong.tc.allowNegative)
    );
    return formatSMPTE(secondsToSMPTE(adjusted, selectedSong.tc.fps));
  }, [currentTime, selectedSong]);

  const artnetSending = useMemo(() => {
    if (!selectedSong) return false;
    return selectedSong.tc.artnet.enabled && (isPlaying || selectedSong.tc.artnet.freezeOnPause);
  }, [selectedSong, isPlaying]);

  const artnetTarget = useMemo(() => {
    if (!selectedSong) return 'not set';
    return selectedSong.tc.artnet.mode === 'broadcast' ? '255.255.255.255' : selectedSong.tc.artnet.ip || 'not set';
  }, [selectedSong]);

  function payloadFromSong(song: Song, playing: boolean, time = currentTime): TimecodeTickPayload {
    const adjusted = clampTimecodeSeconds(applyOffset(time, song.tc.offsetSec), Boolean(song.tc.allowNegative));
    return {
      songId: song.id,
      smpte: secondsToSMPTE(adjusted, song.tc.fps),
      songTc: song.tc,
      isPlaying: playing
    };
  }

  async function refreshMidiPorts(): Promise<void> {
    const ports = await window.api.listMidiOutputs();
    setMidiPorts(ports);
  }

  useEffect(() => {
    void (async () => {
      const loaded = await window.api.loadLibrary();
      setLibrary(loaded);
      await refreshMidiPorts();
    })();
  }, []);

  useEffect(() => {
    if (!library.lastOpenedAt) return;
    void window.api.saveLibrary(library);
  }, [library]);

  useEffect(() => {
    if (!selectedSong) {
      setCurrentTime(0);
      setIsPlaying(false);
      return;
    }

    void (async () => {
      const result = await window.api.probeSongPath(selectedSong);
      if (!result.exists) {
        const relink = window.confirm(`${result.message ?? 'Datei fehlt'}\nJetzt relinken?`);
        if (relink) {
          const relinked = await window.api.relinkSongPath(selectedSong.id);
          if (relinked) {
            setLibrary((prev) => ({
              ...prev,
              songs: prev.songs.map((song) => (song.id === selectedSong.id ? { ...song, mediaPath: relinked } : song))
            }));
          }
        }
      }
    })();
  }, [selectedSong?.id]);

  useEffect(() => {
    if (prevSongIdRef.current && prevSongIdRef.current !== selectedSong?.id) {
      void window.api.tcStop(prevSongIdRef.current);
    }
    prevSongIdRef.current = selectedSong?.id;
  }, [selectedSong?.id]);

  useEffect(() => {
    const run = () => {
      const media = mediaRef.current;
      if (media) {
        setCurrentTime(media.currentTime || 0);
      }
      rafRef.current = requestAnimationFrame(run);
    };

    rafRef.current = requestAnimationFrame(run);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  useEffect(() => {
    if (!selectedSong) return;

    const updateRate = Math.max(
      selectedSong.tc.artnet.sendRateHz ?? (selectedSong.tc.fps === 29.97 ? 30 : selectedSong.tc.fps),
      10
    );

    const timer = setInterval(() => {
      if (!selectedSong) return;
      const mediaTime = mediaRef.current?.currentTime ?? currentTime;
      void window.api.tcTick(payloadFromSong(selectedSong, isPlaying, mediaTime));
    }, Math.round(1000 / updateRate));

    return () => clearInterval(timer);
  }, [selectedSong, isPlaying]);

  useEffect(() => {
    if (!selectedSong) return;

    if (isPlaying) {
      setStatus('Timecode Sending');
      void window.api.tcStart(payloadFromSong(selectedSong, true));
    } else {
      setStatus('Paused');
      void window.api.tcPause(payloadFromSong(selectedSong, false));
    }
  }, [isPlaying, selectedSong?.id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!selectedSong || !mediaRef.current) return;
      if (event.target instanceof HTMLInputElement) return;

      if (event.code === 'Space') {
        event.preventDefault();
        if (isPlaying) {
          mediaRef.current.pause();
        } else {
          void mediaRef.current.play();
        }
      }

      if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        mediaRef.current.pause();
        mediaRef.current.currentTime = 0;
        setIsPlaying(false);
        setCurrentTime(0);
        void window.api.tcStop(selectedSong.id);
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        mediaRef.current.currentTime = Math.max(0, mediaRef.current.currentTime - (event.shiftKey ? 5 : 0.5));
        void window.api.tcSeek(payloadFromSong(selectedSong, isPlaying, mediaRef.current.currentTime));
      }

      if (event.key === 'ArrowRight') {
        event.preventDefault();
        mediaRef.current.currentTime = Math.min(
          selectedSong.durationSec || Number.MAX_SAFE_INTEGER,
          mediaRef.current.currentTime + (event.shiftKey ? 5 : 0.5)
        );
        void window.api.tcSeek(payloadFromSong(selectedSong, isPlaying, mediaRef.current.currentTime));
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedSong, isPlaying, currentTime]);

  function updateSong(songId: string, updater: (song: Song) => Song): void {
    setLibrary((prev) => ({
      ...prev,
      songs: prev.songs.map((song) => (song.id === songId ? updater(song) : song))
    }));
  }

  function seekToTime(timeSec: number): void {
    if (!selectedSong || !mediaRef.current) return;
    const clamped = Math.max(0, Math.min(timeSec, selectedSong.durationSec || Number.MAX_SAFE_INTEGER));
    mediaRef.current.currentTime = clamped;
    setCurrentTime(clamped);
    void window.api.tcSeek(payloadFromSong(selectedSong, isPlaying, clamped));
  }

  async function addSongs(): Promise<void> {
    const paths = await window.api.pickMediaFiles();
    if (paths.length === 0) return;

    const songs = paths.map((filePath) => {
      const name = filePath.split('/').pop() ?? filePath;
      return buildSong(name, filePath);
    });

    setLibrary((prev) => ({
      ...prev,
      songs: [...prev.songs, ...songs],
      selectedSongId: prev.selectedSongId ?? songs[0]?.id
    }));
  }

  function removeSong(songId: string): void {
    setLibrary((prev) => {
      const songs = prev.songs.filter((song) => song.id !== songId);
      const selectedSongId = prev.selectedSongId === songId ? songs[0]?.id : prev.selectedSongId;
      return { ...prev, songs, selectedSongId };
    });
  }

  function addMarkerAtCurrent(): void {
    if (!selectedSong) return;

    const marker: Marker = {
      id: crypto.randomUUID(),
      name: `Marker ${selectedSong.markers.length + 1}`,
      timeSec: currentTime,
      color: '#ff4d6d',
      type: 'MARKER'
    };

    updateSong(selectedSong.id, (song) => ({
      ...song,
      markers: [...song.markers, marker].sort((a, b) => a.timeSec - b.timeSec)
    }));
  }

  async function importMarkersCsv(): Promise<void> {
    if (!selectedSong) return;
    const filePath = await window.api.pickCsvFile();
    if (!filePath) return;

    const raw = await window.api.readFileText(filePath);
    const markers = parseReaperCsvToMarkers(raw);
    updateSong(selectedSong.id, (song) => ({ ...song, markers }));
  }

  async function exportMarkersCsv(): Promise<void> {
    if (!selectedSong) return;
    const csv = serializeMarkersToReaperCsv(selectedSong.markers);
    await window.api.saveCsvFile(csv, `${selectedSong.displayName}.markers.csv`);
  }

  async function exportProject(): Promise<void> {
    await window.api.exportProjectJson(library);
  }

  async function importProject(): Promise<void> {
    const imported = await window.api.importProjectJson();
    if (imported) {
      setLibrary(imported);
    }
  }

  async function runMagicMarkers(): Promise<void> {
    if (!selectedSong || magicBusy) return;

    const shouldReplace = window.confirm('Bestehende Marker/Segmente durch Magic Markers ersetzen?');
    if (!shouldReplace) return;

    setMagicBusy(true);
    setStatus('Magic Markers running...');
    try {
      const analyzed = await window.api.magicMarkersAnalyze(selectedSong.mediaPath, magicPreset);
      updateSong(selectedSong.id, (song) => ({
        ...song,
        markers: analyzed.markers_suggested
          .map((m, idx) => ({
            id: crypto.randomUUID(),
            name: m.label || `Magic Marker ${idx + 1}`,
            timeSec: m.time_sec,
            type: m.source.toUpperCase(),
            color: m.source === 'drop' ? '#ff7a00' : m.source === 'highlight' ? '#00c0ff' : '#ff4d6d'
          }))
          .sort((a, b) => a.timeSec - b.timeSec),
        segments: analyzed.segments.map((seg, idx) => ({
          id: `${song.id}-seg-${idx + 1}`,
          startSec: seg.start,
          endSec: seg.end,
          label: seg.label,
          confidence: seg.confidence
        }))
      }));
      setStatus(`Magic Markers done (${magicPreset})`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Magic Markers failed';
      setStatus(`Magic Markers error: ${message}`);
      window.alert(`Magic Markers Fehler:\n${message}`);
    } finally {
      setMagicBusy(false);
    }
  }

  const sourceSong = selectedSong;

  return (
    <div className="layout">
      <aside className="sidebar">
        <h2>Library</h2>
        <div className="row gap">
          <button onClick={() => void addSongs()}>Add Song</button>
          <button onClick={() => void importProject()}>Import JSON</button>
          <button onClick={() => void exportProject()}>Export JSON</button>
        </div>
        <div className="song-list">
          {library.songs.map((song) => (
            <button
              key={song.id}
              className={`song-item ${song.id === library.selectedSongId ? 'active' : ''}`}
              onClick={() => setLibrary((prev) => ({ ...prev, selectedSongId: song.id }))}
            >
              <div className="song-title">{song.displayName}</div>
              <div className="song-meta">{fmtClock(song.durationSec)} | {song.mediaType.toUpperCase()} | M:{song.markers.length}</div>
              <div className="row gap">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = window.prompt('Display name', song.displayName);
                    if (next && next.trim()) {
                      updateSong(song.id, (s) => ({ ...s, displayName: next.trim() }));
                    }
                  }}
                >Rename</button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    removeSong(song.id);
                  }}
                >Remove</button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!sourceSong) return;
                    updateSong(song.id, (s) => ({ ...s, tc: structuredClone(sourceSong.tc) }));
                  }}
                >Dup Settings</button>
              </div>
            </button>
          ))}
        </div>
      </aside>

      <main className="content">
        {!selectedSong && <div className="empty">Kein Song ausgewählt.</div>}

        {selectedSong && (
          <>
            <header className="player-header">
              <h1>{selectedSong.displayName}</h1>
              <div className="status">
                <span>{fmtClock(currentTime)} / {fmtClock(selectedSong.durationSec)}</span>
                <span>SMPTE {smpte}</span>
                <span>
                  TC: {selectedSong.tc.artnet.enabled ? 'Art-Net ' : ''}
                  {selectedSong.tc.mtc.enabled ? 'MTC' : ''}
                  {!selectedSong.tc.artnet.enabled && !selectedSong.tc.mtc.enabled ? 'Off' : ''}
                </span>
                <span>{status}</span>
              </div>
            </header>

            {selectedSong.mediaType === 'video' ? (
              <video
                ref={(el) => {
                  mediaRef.current = el;
                }}
                src={toMediaSrc(selectedSong.mediaPath)}
                controls
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onError={() => setStatus('Media load error')}
                onSeeked={(event) => {
                  const media = event.currentTarget;
                  setCurrentTime(media.currentTime);
                  void window.api.tcSeek(payloadFromSong(selectedSong, isPlaying, media.currentTime));
                }}
                onLoadedMetadata={(event) => {
                  const durationSec = event.currentTarget.duration;
                  updateSong(selectedSong.id, (song) => ({ ...song, durationSec }));
                }}
              />
            ) : (
              <audio
                ref={(el) => {
                  mediaRef.current = el;
                }}
                src={toMediaSrc(selectedSong.mediaPath)}
                controls
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onError={() => setStatus('Media load error')}
                onSeeked={(event) => {
                  const media = event.currentTarget;
                  setCurrentTime(media.currentTime);
                  void window.api.tcSeek(payloadFromSong(selectedSong, isPlaying, media.currentTime));
                }}
                onLoadedMetadata={(event) => {
                  const durationSec = event.currentTarget.duration;
                  updateSong(selectedSong.id, (song) => ({ ...song, durationSec }));
                }}
              />
            )}

            <WaveformView
              songId={selectedSong.id}
              mediaElement={mediaRef.current}
              durationSec={selectedSong.durationSec}
              currentTimeSec={currentTime}
              isPlaying={isPlaying}
              fps={selectedSong.tc.fps}
              horizontalZoom={waveZoomX}
              verticalZoom={waveZoomY}
              autoScroll={waveAutoScroll}
              markers={selectedSong.markers}
              onHorizontalZoomChange={setWaveZoomX}
              onVerticalZoomChange={setWaveZoomY}
              onSeek={(timeSec) => seekToTime(timeSec)}
            />

            <section className="wave-meta">
              <span className={`artnet-pill ${artnetSending ? 'on' : 'off'}`}>
                Art-Net {artnetSending ? 'Sending' : 'Idle'}
              </span>
              <span className="artnet-meta">{artnetTarget}:{selectedSong.tc.artnet.port}</span>
              <span className="artnet-meta smpte">{smpte}</span>
            </section>

            <section className="transport">
              <button
                onClick={() => {
                  const media = mediaRef.current;
                  if (!media) return;
                  if (media.paused) {
                    void media.play();
                  } else {
                    media.pause();
                  }
                }}
              >Play/Pause</button>
              <button
                onClick={() => {
                  const media = mediaRef.current;
                  if (!media) return;
                  media.pause();
                  media.currentTime = 0;
                  setCurrentTime(0);
                  setIsPlaying(false);
                  void window.api.tcStop(selectedSong.id);
                }}
              >Stop</button>
              <button
                onClick={() => {
                  const idx = library.songs.findIndex((song) => song.id === selectedSong.id);
                  if (idx > 0) {
                    setLibrary((prev) => ({ ...prev, selectedSongId: prev.songs[idx - 1].id }));
                  }
                }}
              >Prev</button>
              <button
                onClick={() => {
                  const idx = library.songs.findIndex((song) => song.id === selectedSong.id);
                  if (idx >= 0 && idx < library.songs.length - 1) {
                    setLibrary((prev) => ({ ...prev, selectedSongId: prev.songs[idx + 1].id }));
                  }
                }}
              >Next</button>
              <button onClick={() => addMarkerAtCurrent()}>Add Marker</button>
              <select
                value={magicPreset}
                onChange={(event) => setMagicPreset(event.target.value as MagicPresetId)}
                disabled={magicBusy}
              >
                <option value="pop_edm">Pop / EDM</option>
                <option value="rock_metal">Rock / Metal</option>
                <option value="acoustic">Singer/Songwriter / Acoustic</option>
              </select>
              <button className="magic-btn" onClick={() => void runMagicMarkers()} disabled={magicBusy}>
                {magicBusy ? 'Magic Markers…' : 'Magic Markers'}
              </button>
              <button onClick={() => void importMarkersCsv()}>Import CSV</button>
              <button onClick={() => void exportMarkersCsv()}>Export CSV</button>
              <label className="transport-toggle">
                Auto-Scroll
                <input
                  type="checkbox"
                  checked={waveAutoScroll}
                  onChange={(event) => setWaveAutoScroll(event.target.checked)}
                />
              </label>
            </section>

            <section className="grid two-col details-grid">
              <div className="panel markers-panel">
                <h3>Markers</h3>
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Time</th>
                      <th>Color</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedSong.markers.map((marker) => (
                      <tr
                        key={marker.id}
                        className="marker-row"
                        onClick={() => seekToTime(marker.timeSec)}
                      >
                        <td>
                          <input
                            value={marker.name}
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) => {
                              const value = event.target.value;
                              updateSong(selectedSong.id, (song) => ({
                                ...song,
                                markers: song.markers.map((m) => (m.id === marker.id ? { ...m, name: value } : m))
                              }));
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            step="0.001"
                            value={marker.timeSec}
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) => {
                              const value = Number.parseFloat(event.target.value) || 0;
                              updateSong(selectedSong.id, (song) => ({
                                ...song,
                                markers: song.markers
                                  .map((m) => (m.id === marker.id ? { ...m, timeSec: value } : m))
                                  .sort((a, b) => a.timeSec - b.timeSec)
                              }));
                            }}
                          />
                        </td>
                        <td>
                          <input
                            value={marker.color ?? ''}
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) => {
                              const value = event.target.value;
                              updateSong(selectedSong.id, (song) => ({
                                ...song,
                                markers: song.markers.map((m) => (m.id === marker.id ? { ...m, color: value } : m))
                              }));
                            }}
                          />
                        </td>
                        <td>
                          <button
                            onClick={() => {
                              const media = mediaRef.current;
                              if (media) {
                                seekToTime(marker.timeSec);
                              }
                            }}
                            onMouseDown={(event) => event.stopPropagation()}
                          >Go</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="panel tc-panel">
                <h3>Art-Net Timecode</h3>

                <label>
                  FPS
                  <select
                    value={selectedSong.tc.fps}
                    onChange={(event) => {
                      const fps = Number(event.target.value) as Song['tc']['fps'];
                      updateSong(selectedSong.id, (song) => ({ ...song, tc: { ...song.tc, fps } }));
                    }}
                  >
                    <option value={24}>24</option>
                    <option value={25}>25</option>
                    <option value={29.97}>29.97</option>
                    <option value={30}>30</option>
                  </select>
                </label>

                <label>
                  Offset Seconds
                  <input
                    type="number"
                    step="0.001"
                    value={selectedSong.tc.offsetSec}
                    onChange={(event) => {
                      const value = Number.parseFloat(event.target.value) || 0;
                      updateSong(selectedSong.id, (song) => ({ ...song, tc: { ...song.tc, offsetSec: value } }));
                    }}
                  />
                </label>

                <label>
                  Allow Negative TC
                  <input
                    type="checkbox"
                    checked={Boolean(selectedSong.tc.allowNegative)}
                    onChange={(event) => {
                      const value = event.target.checked;
                      updateSong(selectedSong.id, (song) => ({ ...song, tc: { ...song.tc, allowNegative: value } }));
                    }}
                  />
                </label>

                <fieldset>
                  <legend>Art-Net Output</legend>
                  <label>
                    Enabled
                    <input
                      type="checkbox"
                      checked={selectedSong.tc.artnet.enabled}
                      onChange={(event) => {
                        const enabled = event.target.checked;
                        updateSong(selectedSong.id, (song) => ({
                          ...song,
                          tc: { ...song.tc, artnet: { ...song.tc.artnet, enabled } }
                        }));
                      }}
                    />
                  </label>
                  <label>
                    Mode
                    <select
                      value={selectedSong.tc.artnet.mode}
                      onChange={(event) => {
                        const mode = event.target.value as 'broadcast' | 'unicast';
                        updateSong(selectedSong.id, (song) => ({
                          ...song,
                          tc: { ...song.tc, artnet: { ...song.tc.artnet, mode } }
                        }));
                      }}
                    >
                      <option value="broadcast">Broadcast</option>
                      <option value="unicast">Unicast</option>
                    </select>
                  </label>
                  <label>
                    Unicast IP
                    <input
                      value={selectedSong.tc.artnet.ip ?? ''}
                      onChange={(event) => {
                        const ip = event.target.value;
                        updateSong(selectedSong.id, (song) => ({
                          ...song,
                          tc: { ...song.tc, artnet: { ...song.tc.artnet, ip } }
                        }));
                      }}
                    />
                  </label>
                  <label>
                    Port
                    <input
                      type="number"
                      value={selectedSong.tc.artnet.port}
                      onChange={(event) => {
                        const port = Number.parseInt(event.target.value, 10) || 6454;
                        updateSong(selectedSong.id, (song) => ({
                          ...song,
                          tc: { ...song.tc, artnet: { ...song.tc.artnet, port } }
                        }));
                      }}
                    />
                  </label>
                  <label>
                    Freeze on Pause
                    <input
                      type="checkbox"
                      checked={selectedSong.tc.artnet.freezeOnPause}
                      onChange={(event) => {
                        const freezeOnPause = event.target.checked;
                        updateSong(selectedSong.id, (song) => ({
                          ...song,
                          tc: { ...song.tc, artnet: { ...song.tc.artnet, freezeOnPause } }
                        }));
                      }}
                    />
                  </label>
                </fieldset>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
