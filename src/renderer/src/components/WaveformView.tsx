import { MouseEvent as ReactMouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js';
import { Marker, Song } from '@shared/types';

interface WaveformViewProps {
  songId: string;
  mediaElement: HTMLMediaElement | null;
  durationSec: number;
  currentTimeSec: number;
  isPlaying: boolean;
  fps: Song['tc']['fps'];
  horizontalZoom: number;
  verticalZoom: number;
  autoScroll: boolean;
  markers: Marker[];
  onHorizontalZoomChange: (value: number) => void;
  onVerticalZoomChange: (value: number) => void;
  onSeek: (timeSec: number) => void;
}

function formatRulerLabel(timeSec: number, fps: Song['tc']['fps']): string {
  const fpsNum = fps === 29.97 ? 30 : fps;
  const totalFrames = Math.round(Math.max(0, timeSec) * fpsNum);
  const frames = totalFrames % fpsNum;
  const totalSec = Math.floor(totalFrames / fpsNum);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}:${ss
    .toString()
    .padStart(2, '0')}:${frames.toString().padStart(2, '0')}`;
}

export function WaveformView({
  songId,
  mediaElement,
  durationSec,
  currentTimeSec,
  isPlaying,
  fps,
  horizontalZoom,
  verticalZoom,
  autoScroll,
  markers,
  onHorizontalZoomChange,
  onVerticalZoomChange,
  onSeek
}: WaveformViewProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const waveRef = useRef<WaveSurfer | null>(null);
  const regionsRef = useRef<ReturnType<typeof RegionsPlugin.create> | null>(null);
  const hTrackRef = useRef<HTMLDivElement | null>(null);
  const vTrackRef = useRef<HTMLDivElement | null>(null);
  const onSeekRef = useRef(onSeek);
  const dragRef = useRef<{
    mode: 'none' | 'horizontal' | 'vertical';
    pointerStart: number;
    scrollStart: number;
  }>({ mode: 'none', pointerStart: 0, scrollStart: 0 });

  const [scrollLeftPx, setScrollLeftPx] = useState(0);
  const [viewportWidthPx, setViewportWidthPx] = useState(1);
  const [timelineWidthPx, setTimelineWidthPx] = useState(1);
  const [viewportHeightPx, setViewportHeightPx] = useState(240);
  const [scrollTopPx, setScrollTopPx] = useState(0);
  const [playheadTimeSec, setPlayheadTimeSec] = useState(0);
  const [waveDurationSec, setWaveDurationSec] = useState(0);

  const rulerHeightPx = 26;
  const bottomBarHeightPx = 18;
  const waveViewportHeightPx = 240;
  const waveContentHeightPx = Math.max(240, Math.round(260 * verticalZoom));
  const safeDuration = Math.max(waveDurationSec || durationSec || mediaElement?.duration || 0, 0.001);
  const fpsNum = fps === 29.97 ? 30 : fps;
  const effectiveTimelineWidthPx = Math.max(timelineWidthPx, viewportWidthPx, safeDuration * horizontalZoom);

  useEffect(() => {
    onSeekRef.current = onSeek;
  }, [onSeek]);

  const playheadRatio = Math.max(0, Math.min(1, playheadTimeSec / safeDuration));
  const playheadX = Math.max(0, Math.min(viewportWidthPx, playheadRatio * effectiveTimelineWidthPx - scrollLeftPx));

  useEffect(() => {
    if (!isPlaying) {
      setPlayheadTimeSec(currentTimeSec);
    }
  }, [currentTimeSec, isPlaying]);

  useEffect(() => {
    if (!isPlaying || !mediaElement) return;
    let rafId = 0;

    const tick = () => {
      setPlayheadTimeSec(mediaElement.currentTime || 0);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, mediaElement]);

  const visibleWindow = useMemo(() => {
    const start = Math.max(0, scrollLeftPx / horizontalZoom);
    const end = Math.max(start, (scrollLeftPx + viewportWidthPx) / horizontalZoom);
    return { start, end };
  }, [scrollLeftPx, viewportWidthPx, horizontalZoom]);

  const rulerSecondTicks = useMemo(() => {
    const ticks: Array<{ x: number; label: string }> = [];
    const startSec = Math.floor(visibleWindow.start);
    const endSec = Math.ceil(visibleWindow.end);

    for (let sec = startSec; sec <= endSec; sec += 1) {
      const x = sec * horizontalZoom - scrollLeftPx;
      ticks.push({ x, label: formatRulerLabel(sec, fps) });
    }
    return ticks;
  }, [visibleWindow, horizontalZoom, scrollLeftPx, fps]);

  const rulerFrameTicks = useMemo(() => {
    const pxPerFrame = horizontalZoom / fpsNum;
    if (pxPerFrame < 2.5) return [] as number[];

    const frameStep = pxPerFrame >= 9 ? 1 : pxPerFrame >= 5 ? 2 : 5;
    const startFrame = Math.floor((visibleWindow.start * fpsNum) / frameStep) * frameStep;
    const endFrame = Math.ceil(visibleWindow.end * fpsNum);
    const ticks: number[] = [];

    for (let frame = startFrame; frame <= endFrame; frame += frameStep) {
      if (frame % fpsNum === 0) continue;
      ticks.push((frame / fpsNum) * horizontalZoom - scrollLeftPx);
    }

    return ticks;
  }, [visibleWindow, horizontalZoom, scrollLeftPx, fpsNum]);

  const syncMetrics = useCallback(() => {
    const wave = waveRef.current;
    const viewport = viewportRef.current;

    if (wave) {
      const width = Math.max(1, wave.getWidth());
      const scroll = Math.max(0, wave.getScroll());
      const duration = wave.getDuration();
      if (Number.isFinite(duration) && duration > 0) {
        setWaveDurationSec(duration);
      }
      const totalWidth = Math.max(width, safeDuration * horizontalZoom);
      setViewportWidthPx(width);
      setScrollLeftPx(scroll);
      setTimelineWidthPx(totalWidth);
    }

    if (viewport) {
      setViewportHeightPx(Math.max(1, viewport.clientHeight));
      setScrollTopPx(viewport.scrollTop);
    }
  }, [safeDuration, horizontalZoom]);

  const scrollHorizontalBy = (direction: -1 | 1) => {
    const wave = waveRef.current;
    if (wave) {
      const pxDelta = direction * Math.max(60, viewportWidthPx * 0.2);
      const nextPx = Math.max(0, Math.min(Math.max(0, timelineWidthPx - viewportWidthPx), wave.getScroll() + pxDelta));
      wave.setScroll(nextPx);
      syncMetrics();
    }
  };

  const scrollVerticalBy = (direction: -1 | 1) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.scrollTop = Math.max(0, viewport.scrollTop + direction * 36);
    syncMetrics();
  };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const onScroll = () => syncMetrics();
    viewport.addEventListener('scroll', onScroll, { passive: true });

    const resize = () => syncMetrics();
    const observer = window.ResizeObserver ? new window.ResizeObserver(resize) : null;
    observer?.observe(viewport);
    resize();

    return () => {
      viewport.removeEventListener('scroll', onScroll);
      observer?.disconnect();
    };
  }, [syncMetrics]);

  useEffect(() => {
    if (!containerRef.current || !mediaElement) return;

    waveRef.current?.destroy();

    const regions = RegionsPlugin.create();
    regionsRef.current = regions;

    const wave = WaveSurfer.create({
      container: containerRef.current,
      waveColor: '#5c5f63',
      progressColor: '#2f3f44',
      cursorColor: 'transparent',
      cursorWidth: 1,
      height: waveContentHeightPx,
      media: mediaElement,
      normalize: true,
      dragToSeek: true,
      interact: true,
      fillParent: true,
      minPxPerSec: horizontalZoom,
      autoScroll,
      autoCenter: autoScroll,
      plugins: [regions]
    });

    waveRef.current = wave;

    const onInteraction = () => {
      const t = wave.getCurrentTime();
      setPlayheadTimeSec(t);
      onSeekRef.current(t);
    };
    wave.on('interaction', onInteraction);

    wave.on('region-clicked', (region, event) => {
      event.stopPropagation();
      setPlayheadTimeSec(region.start);
      onSeekRef.current(region.start);
    });

    const onWaveTime = (timeSec: number) => {
      setPlayheadTimeSec(timeSec);
    };
    wave.on('timeupdate', onWaveTime);

    wave.on('ready', () => {
      const duration = wave.getDuration();
      if (Number.isFinite(duration) && duration > 0) {
        setWaveDurationSec(duration);
      }
      const initialTime = Number.isFinite(mediaElement.currentTime) ? mediaElement.currentTime : 0;
      if (initialTime > 0) {
        wave.setTime(initialTime);
      }

      syncMetrics();
    });

    wave.on('scroll', (_startTime, _endTime, leftPx, rightPx) => {
      setScrollLeftPx(Math.max(0, leftPx));
      const width = Math.max(1, rightPx - leftPx);
      setViewportWidthPx(width);
      setTimelineWidthPx(Math.max(rightPx, width, safeDuration * horizontalZoom));
    });

    return () => {
      wave.un('interaction', onInteraction);
      wave.un('timeupdate', onWaveTime);
      wave.destroy();
      waveRef.current = null;
      regionsRef.current = null;
    };
  }, [mediaElement, songId]);

  useEffect(() => {
    const wave = waveRef.current;
    if (!wave) return;
    wave.setOptions({ minPxPerSec: horizontalZoom, autoScroll, autoCenter: autoScroll });
    requestAnimationFrame(syncMetrics);
  }, [horizontalZoom, autoScroll]);

  useEffect(() => {
    requestAnimationFrame(syncMetrics);
  }, [syncMetrics, durationSec, horizontalZoom]);

  useEffect(() => {
    const wave = waveRef.current;
    if (!wave) return;
    wave.setOptions({ height: waveContentHeightPx });
    requestAnimationFrame(syncMetrics);
  }, [waveContentHeightPx]);

  useEffect(() => {
    const wave = waveRef.current;
    const regions = regionsRef.current;
    if (!wave || !regions) return;

    regions.clearRegions();

    const markerSpanSec = Math.max(0.02, 1 / Math.max(horizontalZoom, 1));
    for (const marker of markers) {
      const start = Math.min(Math.max(marker.timeSec, 0), safeDuration);
      const end = Math.min(start + markerSpanSec, safeDuration);
      const region = regions.addRegion({
        id: marker.id,
        start,
        end,
        drag: false,
        resize: false,
        color: `${marker.color ?? '#d60000'}66`,
        content: marker.name
      });
      region.element?.setAttribute('title', `${marker.name} @ ${marker.timeSec.toFixed(3)}s`);
    }
  }, [markers, safeDuration, horizontalZoom]);

  useEffect(() => {
    const wave = waveRef.current;
    if (!wave) return;

    if (Math.abs(wave.getCurrentTime() - currentTimeSec) > 0.08) {
      wave.setTime(currentTimeSec);
    }
  }, [currentTimeSec]);

  const hTrackW = hTrackRef.current?.clientWidth ?? 1;
  const hMaxScroll = Math.max(0, effectiveTimelineWidthPx - viewportWidthPx);
  const hThumbW = Math.max(14, Math.min(hTrackW, (viewportWidthPx / Math.max(1, effectiveTimelineWidthPx)) * hTrackW));
  const hThumbX = hMaxScroll > 0 ? (scrollLeftPx / hMaxScroll) * Math.max(0, hTrackW - hThumbW) : 0;

  const vTrackH = vTrackRef.current?.clientHeight ?? 1;
  const vMaxScroll = Math.max(0, waveContentHeightPx - viewportHeightPx);
  const vThumbH = Math.max(18, Math.min(vTrackH, (viewportHeightPx / Math.max(1, waveContentHeightPx)) * vTrackH));
  const vThumbY = vMaxScroll > 0 ? (scrollTopPx / vMaxScroll) * Math.max(0, vTrackH - vThumbH) : 0;

  useEffect(() => {
    const onPointerMove = (event: MouseEvent) => {
      const state = dragRef.current;
      if (state.mode === 'none') return;

      if (state.mode === 'horizontal') {
        const track = hTrackRef.current;
        const wave = waveRef.current;
        if (!track || !wave || hMaxScroll <= 0) return;
        const usableTrack = Math.max(1, track.clientWidth - hThumbW);
        const dx = event.clientX - state.pointerStart;
        const scrollDelta = (dx / usableTrack) * hMaxScroll;
        wave.setScroll(Math.max(0, Math.min(hMaxScroll, state.scrollStart + scrollDelta)));
        syncMetrics();
        return;
      }

      if (state.mode === 'vertical') {
        const viewport = viewportRef.current;
        const track = vTrackRef.current;
        if (!viewport || !track || vMaxScroll <= 0) return;
        const usableTrack = Math.max(1, track.clientHeight - vThumbH);
        const dy = event.clientY - state.pointerStart;
        const scrollDelta = (dy / usableTrack) * vMaxScroll;
        viewport.scrollTop = Math.max(0, Math.min(vMaxScroll, state.scrollStart + scrollDelta));
        syncMetrics();
      }
    };

    const onPointerUp = () => {
      dragRef.current = { mode: 'none', pointerStart: 0, scrollStart: 0 };
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    window.addEventListener('mousemove', onPointerMove);
    window.addEventListener('mouseup', onPointerUp);

    return () => {
      window.removeEventListener('mousemove', onPointerMove);
      window.removeEventListener('mouseup', onPointerUp);
    };
  }, [hMaxScroll, hThumbW, syncMetrics, vMaxScroll, vThumbH]);

  const startHorizontalDrag = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (hMaxScroll <= 0) return;
    dragRef.current = { mode: 'horizontal', pointerStart: event.clientX, scrollStart: scrollLeftPx };
    document.body.style.cursor = 'ew-resize';
    document.body.style.userSelect = 'none';
  };

  const startVerticalDrag = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (vMaxScroll <= 0) return;
    dragRef.current = { mode: 'vertical', pointerStart: event.clientY, scrollStart: scrollTopPx };
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';
  };

  const onHorizontalTrackClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (hMaxScroll <= 0) return;
    const track = hTrackRef.current;
    const wave = waveRef.current;
    if (!track || !wave) return;
    const rect = track.getBoundingClientRect();
    const centerPx = event.clientX - rect.left - hThumbW / 2;
    const usableTrack = Math.max(1, track.clientWidth - hThumbW);
    const ratio = Math.max(0, Math.min(1, centerPx / usableTrack));
    wave.setScroll(ratio * hMaxScroll);
    syncMetrics();
  };

  const onVerticalTrackClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (vMaxScroll <= 0) return;
    const track = vTrackRef.current;
    const viewport = viewportRef.current;
    if (!track || !viewport) return;
    const rect = track.getBoundingClientRect();
    const centerPx = event.clientY - rect.top - vThumbH / 2;
    const usableTrack = Math.max(1, track.clientHeight - vThumbH);
    const ratio = Math.max(0, Math.min(1, centerPx / usableTrack));
    viewport.scrollTop = ratio * vMaxScroll;
    syncMetrics();
  };

  return (
    <div className="wave-shell" style={{ height: `${rulerHeightPx + waveViewportHeightPx + bottomBarHeightPx}px` }}>
      <div className="wave-ruler" style={{ height: `${rulerHeightPx}px` }}>
        {rulerFrameTicks.map((x, idx) => (
          <span key={`frame-${idx}-${Math.round(x)}`} className="wave-ruler-tick frame" style={{ left: `${x}px` }} />
        ))}
        {rulerSecondTicks.map((tick) => (
          <span key={`${tick.label}-${Math.round(tick.x)}`} className="wave-ruler-tick second" style={{ left: `${tick.x}px` }}>
            <span className="wave-ruler-label">{tick.label}</span>
          </span>
        ))}
      </div>

      <div className="wave-viewport" ref={viewportRef} style={{ height: `${waveViewportHeightPx}px` }}>
        <div className="waveform" ref={containerRef} style={{ height: `${waveContentHeightPx}px` }} />
      </div>

      <div className="wave-playhead-overlay" style={{ left: `${playheadX}px`, top: `${rulerHeightPx}px`, height: `${waveViewportHeightPx}px` }}>
        <div className="wave-playhead-head" />
        <div className="wave-playhead-line" />
      </div>

      <div className="wave-v-scrollbar">
        <button type="button" className="wave-scroll-btn" onClick={() => scrollVerticalBy(-1)}>+</button>
        <div className="wave-v-track" ref={vTrackRef} onMouseDown={onVerticalTrackClick}>
          <div className="wave-v-thumb" onMouseDown={startVerticalDrag} style={{ height: `${vThumbH}px`, top: `${vThumbY}px` }} />
        </div>
        <button type="button" className="wave-scroll-btn" onClick={() => scrollVerticalBy(1)}>-</button>
      </div>

      <div className="wave-v-zoom-buttons">
        <button
          type="button"
          className="wave-zoom-btn"
          onClick={() => onVerticalZoomChange(Math.min(3, Number((verticalZoom + 0.1).toFixed(1))))}
        >
          +
        </button>
        <button
          type="button"
          className="wave-zoom-btn"
          onClick={() => onVerticalZoomChange(Math.max(0.5, Number((verticalZoom - 0.1).toFixed(1))))}
        >
          -
        </button>
      </div>

      <div className="wave-h-scrollbar">
        <button type="button" className="wave-scroll-btn" onClick={() => scrollHorizontalBy(-1)}>-</button>
        <div className="wave-h-track" ref={hTrackRef} onMouseDown={onHorizontalTrackClick}>
          <div className="wave-h-thumb" onMouseDown={startHorizontalDrag} style={{ width: `${hThumbW}px`, left: `${hThumbX}px` }} />
        </div>
        <button type="button" className="wave-scroll-btn" onClick={() => scrollHorizontalBy(1)}>+</button>
      </div>

      <div className="wave-h-zoom-buttons">
        <button
          type="button"
          className="wave-zoom-btn"
          onClick={() => onHorizontalZoomChange(Math.max(40, horizontalZoom - 20))}
        >
          -
        </button>
        <button
          type="button"
          className="wave-zoom-btn"
          onClick={() => onHorizontalZoomChange(Math.min(800, horizontalZoom + 20))}
        >
          +
        </button>
      </div>

    </div>
  );
}
