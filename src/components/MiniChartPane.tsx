import { installChartZoom } from '../utils/chartZoom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  LineSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { SYMBOL_CATALOG, type Candle, type SessionReferenceLevel, type SymbolId, type TimeframeId } from '../types/trading';
import {
  computeEMA,
  computeLastNDaysLevels,
  computeSessionVWAP,
  formatIstDateTime,
  formatPrice,
} from '../engine/indicators';
import { buildOptionCandlesFromSpot } from '../engine/options';
import { detectMarketTraps } from '../engine/traps';
import type { SniperPairSignal } from '../engine/sniperPair';
import { computeSessionReferenceLevels } from '../engine/referenceLevels';

export interface AssignedOptionContract {
  symbol: SymbolId;
  strike: number;
  type: 'CE' | 'PE';
  expiryLabel: string;
  instrumentKey?: string;
  iv?: number;
  daysToExpiry: number;
  pairLevels?: {
    trigger?: number;
    target?: number;
    stop?: number;
    sniper?: number;
    label?: string;
  };
}

interface MiniChartPaneProps {
  paneLabel: string;
  defaultSymbol: SymbolId;
  defaultTimeframe?: TimeframeId;
  assignedOption?: AssignedOptionContract | null;
  isActive?: boolean;
  plainMode?: boolean;
  showLevels?: boolean;
  showReferenceLevels?: boolean;
  showTraps?: boolean;
  sniperPairLevel?: number;
  sniperPairSignals?: SniperPairSignal[];
  syncedCrosshairTime?: number | null;
  onCrosshairTimeChange?: (time: number | null, source: string) => void;
  onActivate?: () => void;
  onClearOption?: () => void;
  onRemovePane?: () => void;
  onSelectSymbol?: (sym: SymbolId) => void;
}

const IST_OFFSET_SEC = 5.5 * 3600;
const SYMS: SymbolId[] = ['NIFTY50', 'BANKNIFTY', 'SENSEX', 'INDIAVIX', 'CRUDEOIL', 'GOLD', 'USDINR'];
const TFS: TimeframeId[] = ['5m', '15m', '1h'];

export function MiniChartPane({
  paneLabel,
  defaultSymbol,
  defaultTimeframe = '5m',
  assignedOption = null,
  isActive = false,
  plainMode = false,
  showLevels = true,
  showReferenceLevels = true,
  showTraps = true,
  sniperPairLevel,
  sniperPairSignals = [],
  syncedCrosshairTime = null,
  onCrosshairTimeChange,
  onActivate,
  onClearOption,
  onRemovePane,
  onSelectSymbol,
}: MiniChartPaneProps) {
  const [sym, setSym] = useState<SymbolId>(defaultSymbol);
  const [tf, setTf] = useState<TimeframeId>(defaultTimeframe);
  const [spotCandles, setSpotCandles] = useState<Candle[]>([]);
  const [optionCandles, setOptionCandles] = useState<Candle[] | null>(null);
  const [source, setSource] = useState<string>('');
  const [syncReadout, setSyncReadout] = useState<{
    x: number;
    y: number | null;
    time: number;
    candle: Candle;
  } | null>(null);

  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const emaRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapRef = useRef<ISeriesApi<'Line'> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const hlLinesRef = useRef<Array<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']>>>([]);
  const candlesRef = useRef<Candle[]>([]);
  const onCrosshairRef = useRef(onCrosshairTimeChange);
  const lastKeyRef = useRef('');

  useEffect(() => {
    onCrosshairRef.current = onCrosshairTimeChange;
  }, [onCrosshairTimeChange]);

  const activeSym = assignedOption ? assignedOption.symbol : sym;

  useEffect(() => {
    setSpotCandles([]);
    setSource('');
    let active = true;
    let request: AbortController | null = null;
    const load = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const resp = await fetch(
          `/api/nifty/history?symbol=${encodeURIComponent(activeSym)}&interval=${encodeURIComponent(tf)}&range=5d`,
          { signal: controller.signal, cache: 'no-store' }
        );
        if (!resp.ok) return;
        const data = (await resp.json()) as { candles?: Candle[]; source?: string };
        if (active && Array.isArray(data.candles)) {
          setSpotCandles(data.candles);
          setSource(data.source ?? '');
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        // keep last candles
      }
    };
    void load();
    const id = window.setInterval(() => void load(), 15_000);
    return () => {
      active = false;
      request?.abort();
      window.clearInterval(id);
    };
  }, [activeSym, tf]);

  useEffect(() => {
    if (!assignedOption?.instrumentKey) {
      setOptionCandles(null);
      return;
    }
    setOptionCandles(null);
    let active = true;
    let request: AbortController | null = null;
    const loadOpt = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const resp = await fetch(
          `/api/upstox/contract-candles?instrumentKey=${encodeURIComponent(
            assignedOption.instrumentKey!
          )}&interval=${encodeURIComponent(tf)}&range=5d`,
          { signal: controller.signal, cache: 'no-store' }
        );
        if (!resp.ok) {
          if (active) setOptionCandles(null);
          return;
        }
        const json = (await resp.json()) as { candles?: Candle[] };
        if (active && Array.isArray(json.candles) && json.candles.length > 0) {
          setOptionCandles(json.candles);
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        if (active) setOptionCandles(null);
      }
    };
    void loadOpt();
    const id = window.setInterval(() => void loadOpt(), 15_000);
    return () => {
      active = false;
      request?.abort();
      window.clearInterval(id);
    };
  }, [assignedOption?.instrumentKey, tf]);

  const candles = useMemo(() => {
    if (!assignedOption) return spotCandles;
    if (optionCandles && optionCandles.length > 0) return optionCandles;
    return buildOptionCandlesFromSpot(
      spotCandles,
      assignedOption.strike,
      assignedOption.type,
      assignedOption.iv || 13,
      assignedOption.daysToExpiry
    );
  }, [assignedOption, optionCandles, spotCandles]);

  const referenceLevels = useMemo<SessionReferenceLevel[]>(
    () => assignedOption && !optionCandles
      ? []
      : computeSessionReferenceLevels(candles, computeLastNDaysLevels(candles, 2)),
    [assignedOption, candles, optionCandles]
  );

  useEffect(() => {
    candlesRef.current = candles;
  }, [candles]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = createChart(host, {
      width: host.clientWidth,
      height: host.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#44475B',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: '#F6F7F9' },
        horzLines: { color: '#F6F7F9' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#98A2B3', labelBackgroundColor: '#1E2233' },
        horzLine: { color: '#98A2B3', labelBackgroundColor: '#1E2233' },
      },
      rightPriceScale: { borderColor: '#ECEDF0', scaleMargins: { top: 0.14, bottom: 0.12 } },
      timeScale: { borderColor: '#ECEDF0', timeVisible: true, secondsVisible: false, rightOffset: 8, barSpacing: 7.5 },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
      kineticScroll: { mouse: true, touch: true },
    });
    const removeChartZoom = installChartZoom(host, chart);
    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#00B386',
      downColor: '#EB5B3C',
      borderVisible: false,
      wickUpColor: '#00B386',
      wickDownColor: '#EB5B3C',
    });
    const ema = chart.addSeries(LineSeries, {
      color: '#F59E0B',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const vwap = chart.addSeries(LineSeries, {
      color: '#7C3AED',
      lineWidth: 1,
      lineStyle: LineStyle.Solid,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const markers = createSeriesMarkers(series, []);

    chartRef.current = chart;
    seriesRef.current = series;
    emaRef.current = ema;
    vwapRef.current = vwap;
    markersRef.current = markers;

    // Broadcast cursor timestamp to opposite chart(s) (deduplicated & finite-checked)
    let lastEmitTime: number | null = null;
    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        if (lastEmitTime !== null) {
          lastEmitTime = null;
          onCrosshairRef.current?.(null, paneLabel);
        }
        return;
      }
      const ts = Number(param.time) - IST_OFFSET_SEC;
      if (!Number.isFinite(ts)) return;
      if (lastEmitTime !== ts) {
        lastEmitTime = ts;
        onCrosshairRef.current?.(ts, paneLabel);
      }
    });

    // Enable smooth vertical price-scale drag (TradingView style)
    let dragState: { startY: number; startFrom: number; startTo: number; plotH: number; switched: boolean } | null = null;
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const rect = host.getBoundingClientRect();
      const priceAxisW = chart.priceScale('right').width() || 60;
      if (e.clientX - rect.left > rect.width - priceAxisW) return; // let native axis scaling work
      const vr = chart.priceScale('right').getVisibleRange();
      if (!vr) return;
      dragState = {
        startY: e.clientY,
        startFrom: vr.from,
        startTo: vr.to,
        plotH: Math.max(40, rect.height - 26),
        switched: false,
      };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragState) return;
      const dy = e.clientY - dragState.startY;
      if (!dragState.switched && Math.abs(dy) < 4) return;
      if (!dragState.switched) {
        dragState.switched = true;
        chart.priceScale('right').applyOptions({ autoScale: false });
      }
      const span = dragState.startTo - dragState.startFrom;
      const deltaPrice = (dy / dragState.plotH) * span;
      chart.priceScale('right').setVisibleRange({
        from: dragState.startFrom + deltaPrice,
        to: dragState.startTo + deltaPrice,
      });
    };
    const onPointerUp = () => {
      dragState = null;
    };
    const onMouseLeave = () => {
      if (lastEmitTime !== null) {
        lastEmitTime = null;
        onCrosshairRef.current?.(null, paneLabel);
      }
    };

    host.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    host.addEventListener('mouseleave', onMouseLeave);

    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) {
        chart.applyOptions({ width: r.width, height: r.height });
      }
    });
    ro.observe(host);
    return () => {
      host.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      host.removeEventListener('mouseleave', onMouseLeave);
      ro.disconnect();
      removeChartZoom();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      emaRef.current = null;
      vwapRef.current = null;
      markersRef.current = null;
      hlLinesRef.current = [];
    };
  }, [paneLabel]);

  // Compute mirrored cursor line & dot when hovering on the opposite chart
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const host = hostRef.current;
    if (!syncedCrosshairTime || !Number.isFinite(syncedCrosshairTime) || !chart || !series || !host) {
      setSyncReadout((prev) => (prev === null ? prev : null));
      return;
    }

    let rafId = 0;
    const clearIfNeeded = () => setSyncReadout((prev) => (prev === null ? prev : null));

    const updateSync = () => {
      const currentBars = candlesRef.current;
      if (currentBars.length === 0) {
        clearIfNeeded();
        return;
      }
      let nearestIdx = 0;
      let bestDiff = Infinity;
      for (let i = 0; i < currentBars.length; i++) {
        const diff = Math.abs(currentBars[i].time - syncedCrosshairTime);
        if (diff < bestDiff) {
          bestDiff = diff;
          nearestIdx = i;
        }
      }
      // Don't snap if timestamps are wildly apart (> 2 hours)
      if (bestDiff > 7200) {
        clearIfNeeded();
        return;
      }
      const matched = currentBars[nearestIdx];
      const shifted = (matched.time + IST_OFFSET_SEC) as UTCTimestamp;
      const xRaw =
        chart.timeScale().timeToCoordinate(shifted) ??
        chart.timeScale().logicalToCoordinate(nearestIdx as never);
      const plotW = Math.max(0, host.clientWidth - (chart.priceScale('right').width() || 60));
      if (xRaw === null || !Number.isFinite(xRaw) || xRaw < 0 || xRaw > plotW) {
        clearIfNeeded();
        return;
      }
      const yRaw = series.priceToCoordinate(matched.close);
      const nextY =
        yRaw !== null && Number.isFinite(yRaw) && yRaw >= 0 && yRaw <= host.clientHeight - 24
          ? yRaw
          : null;
      setSyncReadout((prev) => {
        if (
          prev &&
          prev.time === matched.time &&
          Math.abs(prev.x - xRaw) < 0.5 &&
          ((prev.y === null && nextY === null) ||
            (prev.y !== null && nextY !== null && Math.abs(prev.y - nextY) < 0.5))
        ) {
          return prev;
        }
        return { x: xRaw, y: nextY, time: matched.time, candle: matched };
      });
    };

    const scheduleSync = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(updateSync);
    };

    scheduleSync();
    chart.timeScale().subscribeVisibleLogicalRangeChange(scheduleSync);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(scheduleSync);
    };
  }, [syncedCrosshairTime, candles]);

  useEffect(() => {
    const series = seriesRef.current;
    const ema = emaRef.current;
    const vwap = vwapRef.current;
    const chart = chartRef.current;
    if (!series || !ema || !vwap || !chart || candles.length === 0) return;

    const shift = (t: number) => (t + IST_OFFSET_SEC) as UTCTimestamp;
    series.setData(
      candles.map((c) => ({
        time: shift(c.time),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    if (plainMode) {
      ema.setData([]);
      vwap.setData([]);
      markersRef.current?.setMarkers([]);
      for (const ln of hlLinesRef.current) series.removePriceLine(ln);
      hlLinesRef.current = [];
    } else {
      const hasPair = Boolean(assignedOption?.pairLevels);
      if (hasPair) {
        ema.setData([]);
        vwap.setData([]);
      } else {
        const emaVals = computeEMA(candles.map((c) => c.close), 20);
        ema.setData(
          candles
            .map((c, idx) => (emaVals[idx] !== null ? { time: shift(c.time), value: emaVals[idx]! } : null))
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        );
        const vwapVals = computeSessionVWAP(candles, false);
        vwap.setData(candles.map((c, idx) => ({ time: shift(c.time), value: vwapVals[idx] })));
      }

      for (const ln of hlLinesRef.current) series.removePriceLine(ln);
      hlLinesRef.current = [];
      if (showLevels && showReferenceLevels && referenceLevels.length > 0) {
        const lineSpecs = referenceLevels.flatMap((session) => [
          { price: session.high, color: session.rank === 1 ? '#047857' : '#10B981', title: `${session.shortLabel} H`, dash: LineStyle.Solid },
          { price: session.low, color: session.rank === 1 ? '#B91C1C' : '#EF4444', title: `${session.shortLabel} L`, dash: LineStyle.Solid },
          ...(session.poc !== null ? [{ price: session.poc, color: '#F97316', title: `${session.shortLabel} POC`, dash: LineStyle.Solid }] : []),
          ...(session.vah !== null ? [{ price: session.vah, color: '#0F766E', title: `${session.shortLabel} VAH`, dash: LineStyle.Solid }] : []),
          ...(session.val !== null ? [{ price: session.val, color: '#D97706', title: `${session.shortLabel} VAL`, dash: LineStyle.Solid }] : []),
        ]);
        for (const line of lineSpecs) {
          hlLinesRef.current.push(series.createPriceLine({
            price: line.price,
            color: line.color,
            lineWidth: line.title.endsWith('POC') ? 2 : 1,
            lineStyle: line.dash,
            axisLabelVisible: line.title.startsWith(referenceLevels[0]?.shortLabel ?? '__') && (line.title.endsWith('H') || line.title.endsWith('L') || line.title.endsWith('POC')),
            title: line.title,
          }));
        }
      }

      if (assignedOption?.pairLevels) {
        const pl = assignedOption.pairLevels;
        if (pl.sniper && pl.sniper > 0) {
          hlLinesRef.current.push(
            series.createPriceLine({
              price: pl.sniper,
              color: '#4F46E5',
              lineWidth: 2,
              lineStyle: LineStyle.Solid,
              axisLabelVisible: true,
              title: `SNIPPER ${pl.sniper.toFixed(2)}`,
            })
          );
        }
        if (pl.trigger && pl.trigger > 0) {
          hlLinesRef.current.push(
            series.createPriceLine({
              price: pl.trigger,
              color: '#D97706',
              lineWidth: 2,
              lineStyle: LineStyle.Solid,
              axisLabelVisible: false,
              title: `TRIGGER ${pl.trigger.toFixed(2)}`,
            })
          );
        }
        if (pl.target && pl.target > 0) {
          hlLinesRef.current.push(
            series.createPriceLine({
              price: pl.target,
              color: '#047857',
              lineWidth: 2,
              lineStyle: LineStyle.Solid,
              axisLabelVisible: false,
              title: `TARGET ${pl.target.toFixed(2)}`,
            })
          );
        }
        if (pl.stop && pl.stop > 0) {
          hlLinesRef.current.push(
            series.createPriceLine({
              price: pl.stop,
              color: '#B91C1C',
              lineWidth: 2,
              lineStyle: LineStyle.Solid,
              axisLabelVisible: false,
              title: `STOP LOSS ${pl.stop.toFixed(2)}`,
            })
          );
        }
      }

      if (assignedOption && sniperPairLevel && sniperPairLevel > 0 && !assignedOption.pairLevels?.sniper) {
        hlLinesRef.current.push(series.createPriceLine({
          price: sniperPairLevel,
          color: '#4F46E5',
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `SNIPER ${sniperPairLevel.toFixed(2)}`,
        }));
      }
      if (assignedOption) {
        const latestSetup = sniperPairSignals
          .filter((signal) => signal.symbol === assignedOption.symbol && signal.strike === assignedOption.strike && signal.optionType === assignedOption.type && signal.bias === 'bullish' && signal.lifecycle === 'ENTRY_CONFIRMED')
          .at(-1);
        if (latestSetup) {
          hlLinesRef.current.push(series.createPriceLine({ price: latestSetup.invalidationLevel, color: '#B91C1C', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: `SNIPER SL ${latestSetup.invalidationLevel.toFixed(2)}` }));
          hlLinesRef.current.push(series.createPriceLine({ price: latestSetup.targetPrice, color: '#047857', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: `SNIPER TARGET ${latestSetup.targetPrice.toFixed(2)}` }));
        }
      }

      const markerByTime = new Map<number, SeriesMarker<Time>>();
      if (showTraps && !assignedOption?.pairLevels) {
        const levels = computeLastNDaysLevels(candles, 2);
        const traps = detectMarketTraps(candles, levels, 5);
        traps.forEach((t) => markerByTime.set(t.time, {
              time: shift(t.time),
              position: t.kind === 'bull_trap' ? 'aboveBar' : 'belowBar',
              color: t.kind === 'bull_trap' ? '#C94126' : '#047857',
              shape: t.kind === 'bull_trap' ? 'arrowDown' : 'arrowUp',
              text: t.shortTag,
              size: 1,
            }));
      }
      if (assignedOption) {
        const labels: Record<SniperPairSignal['type'], string> = {
          SNIPER_BREAKOUT: 'BRK', SNIPER_RECLAIM: 'REC', SNIPER_SUPPORT_BOUNCE: 'BNC',
          SNIPER_RESISTANCE_REJECTION: 'REJ', SNIPER_BEAR_TRAP: 'BTR',
          SNIPER_BULL_TRAP: 'UTR', MOMENTUM_TRANSFER: 'XFER', SNIPER_INVALIDATED: 'INV',
        };
        sniperPairSignals
          .filter((signal) => signal.symbol === assignedOption.symbol && signal.strike === assignedOption.strike && signal.optionType === assignedOption.type && (!assignedOption.instrumentKey || signal.instrumentKey === assignedOption.instrumentKey))
          .slice(-8)
          .forEach((signal) => markerByTime.set(signal.candleTime, {
            time: shift(signal.candleTime),
            position: signal.bias === 'bullish' ? 'belowBar' : 'aboveBar',
            color: signal.provisional ? '#D97706' : signal.type.includes('TRAP') ? '#D97706' : signal.type === 'SNIPER_INVALIDATED' ? '#B91C1C' : signal.bias === 'bullish' ? '#008B68' : '#C94126',
            shape: signal.provisional ? 'circle' : signal.bias === 'bullish' ? 'arrowUp' : 'arrowDown',
            text: signal.provisional ? 'EARLY' : labels[signal.type],
            size: 1,
          }));
      }
      markersRef.current?.setMarkers([...markerByTime.values()].sort((a, b) => Number(a.time) - Number(b.time)));
    }

    const key = assignedOption
      ? `opt:${assignedOption.symbol}:${assignedOption.strike}:${assignedOption.type}:${tf}`
      : `spot:${sym}:${tf}`;
    if (lastKeyRef.current !== key) {
      lastKeyRef.current = key;
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, candles.length - 85),
        to: candles.length + 5,
      });
    }
  }, [candles, sym, tf, assignedOption, plainMode, showLevels, showReferenceLevels, showTraps, sniperPairLevel, sniperPairSignals, referenceLevels]);

  const activeBar = syncReadout?.candle ?? candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const up = syncReadout
    ? syncReadout.candle.close >= syncReadout.candle.open
    : activeBar && prev
    ? activeBar.close >= prev.close
    : true;

  return (
    <div
      onMouseDown={onActivate}
      className={`flex flex-col h-full min-h-[240px] md:min-h-[190px] bg-[var(--nd-surface)] overflow-hidden transition-shadow ${
        isActive ? 'ring-2 ring-inset ring-[#00B386]' : 'hover:ring-1 hover:ring-inset hover:ring-[#CBD5E1]'
      }`}
    >
      <div
        className={`min-h-9 h-auto px-2.5 py-1 border-b border-[var(--nd-border)] flex flex-wrap items-center justify-between gap-x-2 gap-y-1 shrink-0 ${
          isActive ? 'bg-[var(--nd-accent-soft)]/75' : 'bg-[var(--nd-surface-muted)]'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span
            className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide shrink-0 ${
              isActive ? 'bg-[var(--nd-accent)] text-white' : 'bg-[#E5E7EB] text-[var(--nd-body)]'
            }`}
          >
            {paneLabel}
          </span>
          {assignedOption ? (
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-xs font-semibold text-[var(--nd-ink)] truncate">
                {SYMBOL_CATALOG[assignedOption.symbol].shortName} {assignedOption.strike}{' '}
                <span className={assignedOption.type === 'CE' ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}>
                  {assignedOption.type}
                </span>
              </span>
              {onClearOption && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClearOption();
                  }}
                  className="text-[10px] font-semibold text-[var(--nd-info)] hover:underline cursor-pointer shrink-0"
                >
                  Spot
                </button>
              )}
            </div>
          ) : (
            <select
              value={sym}
              onChange={(e) => {
                const next = e.target.value as SymbolId;
                setSym(next);
                onSelectSymbol?.(next);
              }}
              onMouseDown={(e) => e.stopPropagation()}
              aria-label={`${paneLabel} chart symbol`}
              className="min-w-0 max-w-[8rem] text-xs font-semibold text-[var(--nd-ink)] bg-transparent focus:outline-none focus:ring-1 focus:ring-[#00B386] rounded cursor-pointer"
            >
              {SYMS.map((s) => (
                <option key={s} value={s}>
                  {SYMBOL_CATALOG[s].shortName}
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center gap-0.5 shrink-0">
            {TFS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setTf(t);
                }}
                className={`px-1.5 py-0.5 text-[10px] font-mono rounded cursor-pointer ${
                  tf === t ? 'bg-[var(--nd-accent)] text-white font-semibold' : 'text-[var(--nd-muted)] hover:bg-[#ECEFF3]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums shrink-0 ml-auto">
          {!assignedOption && source === 'upstox_live' && (
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--nd-accent)]" title="Upstox live candles" />
          )}
          <span className="text-[9px] text-amber-700">{assignedOption ? (optionCandles?.length ? 'UPSTOX' : 'SIMULATED') : source === 'calibrated_archive' ? 'SIMULATED' : source === 'yahoo_live' ? 'YAHOO · delayed' : ''}</span>
          {activeBar && (
            <span className={`font-semibold ${up ? 'text-[var(--nd-accent)]' : 'text-[var(--nd-danger)]'}`}>
              {assignedOption ? `₹${activeBar.close.toFixed(1)}` : formatPrice(activeBar.close)}
            </span>
          )}
          {onRemovePane && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemovePane();
              }}
              title={`Remove ${paneLabel} layout`}
              aria-label={`Remove ${paneLabel} layout`}
              className="ml-0.5 p-0.5 rounded text-[var(--nd-muted)] hover:bg-[#FEE2E2] hover:text-[var(--nd-danger)] cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="relative flex-1 min-h-0 w-full cursor-grab active:cursor-grabbing">
        <div ref={hostRef} className="w-full h-full" />
        {/* Synchronized Crosshair Mirror Line from Opposite Chart */}
        {syncReadout && (
          <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
            <div
              className="absolute top-0 bottom-[24px] w-px border-l border-dashed border-[#4F46E5]/80"
              style={{ left: syncReadout.x }}
            />
            {syncReadout.y !== null && (
              <>
                <div
                  className="absolute left-0 right-[60px] h-px border-t border-dashed border-[#4F46E5]/45"
                  style={{ top: syncReadout.y }}
                />
                <div
                  className="absolute w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#4F46E5] border-2 border-white shadow-xs"
                  style={{ left: syncReadout.x, top: syncReadout.y }}
                />
              </>
            )}
            <div
              className="absolute bottom-[2px] -translate-x-1/2 px-1.5 py-0.5 rounded bg-[#4F46E5] text-white font-mono text-[9px] font-semibold whitespace-nowrap shadow-xs"
              style={{ left: Math.max(46, Math.min(syncReadout.x, (hostRef.current?.clientWidth ?? 400) - 96)) }}
            >
              {formatIstDateTime(syncReadout.time)}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
