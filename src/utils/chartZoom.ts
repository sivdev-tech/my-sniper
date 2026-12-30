import type { IChartApi } from 'lightweight-charts';

export function zoomRange(from: number, to: number, anchor: number, delta: number) {
  const span = to - from;
  if (!Number.isFinite(span) || span <= 0) return null;
  const nextSpan = Math.max(5, Math.min(2000, span * Math.exp(Math.max(-100, Math.min(100, delta)) * 0.005)));
  const ratio = Math.max(0, Math.min(1, (anchor - from) / span));
  const nextFrom = anchor - nextSpan * ratio;
  return { from: nextFrom, to: nextFrom + nextSpan };
}

export function installChartZoom(host: HTMLElement, chart: IChartApi) {
  const wheel = (event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const scale = chart.timeScale();
    const range = scale.getVisibleLogicalRange();
    if (!range) return;
    const x = event.clientX - host.getBoundingClientRect().left;
    const anchor = scale.coordinateToLogical(x) ?? (range.from + range.to) / 2;
    const next = zoomRange(range.from, range.to, anchor, event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? host.clientHeight : 1));
    if (next) scale.setVisibleLogicalRange(next);
  };
  host.addEventListener('wheel', wheel, { capture: true, passive: false });
  return () => host.removeEventListener('wheel', wheel, true);
}
