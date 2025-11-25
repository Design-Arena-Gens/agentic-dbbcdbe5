"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  createChart,
  ColorType,
  IChartApi,
  ISeriesApi,
  CandlestickData,
  LineData,
  Time,
} from "lightweight-charts";
import { Candle, Interval, binanceWsStream, fetchKlines } from "@/lib/binance";
import clsx from "clsx";
import { v4 as uuidv4 } from "uuid";
import DrawingOverlay, { DrawingShape, DrawingTool } from "@/components/DrawingOverlay";

const TIMEFRAMES: Interval[] = ["1m", "5m", "15m", "1h", "4h", "1d"];

type ChartType = "candles" | "line";

type Indicator = { id: string; type: "SMA" | "EMA"; period: number; series?: ISeriesApi<"Line"> };

function computeSMA(data: Candle[], period: number): LineData[] {
  const result: LineData[] = [];
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i].close;
    if (i >= period) sum -= data[i - period].close;
    if (i >= period - 1) {
      result.push({ time: data[i].time as Time, value: sum / period });
    }
  }
  return result;
}

function computeEMA(data: Candle[], period: number): LineData[] {
  const result: LineData[] = [];
  const k = 2 / (period + 1);
  let ema = 0;
  for (let i = 0; i < data.length; i++) {
    if (i === 0) {
      ema = data[i].close;
    } else {
      ema = data[i].close * k + ema * (1 - k);
    }
    if (i >= period - 1) result.push({ time: data[i].time as Time, value: ema });
  }
  return result;
}

export default function ChartContainer() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const priceSeriesRef = useRef<ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | null>(null);
  const [chartType, setChartType] = useState<ChartType>("candles");
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [interval, setIntervalTf] = useState<Interval>("1m");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [tool, setTool] = useState<DrawingTool>("select");
  const [strokeColor, setStrokeColor] = useState<string>("#2dd4bf");
  const [strokeWidth, setStrokeWidth] = useState<number>(2);

  // Create and configure chart
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: { background: { type: ColorType.Solid, color: "#0b0f14" }, textColor: "#cbd5e1" },
      rightPriceScale: { borderColor: "#1f2937" },
      timeScale: { borderColor: "#1f2937" },
      grid: { vertLines: { color: "#111827" }, horzLines: { color: "#111827" } },
      crosshair: { mode: 0 },
    });
    chartRef.current = chart;

    const resize = () => {
      const parent = containerRef.current!;
      chart.applyOptions({ width: parent.clientWidth, height: parent.clientHeight });
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, []);

  // Build primary series based on chart type
  useEffect(() => {
    if (!chartRef.current) return;
    if (priceSeriesRef.current) {
      (chartRef.current as any).removeSeries(priceSeriesRef.current as any);
      priceSeriesRef.current = null;
    }
    if (chartType === "candles") {
      priceSeriesRef.current = (chartRef.current as any).addCandlestickSeries({
        upColor: "#16a34a",
        downColor: "#dc2626",
        borderDownColor: "#dc2626",
        borderUpColor: "#16a34a",
        wickDownColor: "#dc2626",
        wickUpColor: "#16a34a",
      });
    } else {
      priceSeriesRef.current = (chartRef.current as any).addLineSeries({ color: "#60a5fa", lineWidth: 2 });
    }
  }, [chartType]);

  // Load history when symbol/interval changes
  useEffect(() => {
    let closed = false;
    (async () => {
      const data = await fetchKlines({ symbol, interval, limit: 800 });
      if (closed) return;
      setCandles(data);
      if (!chartRef.current || !priceSeriesRef.current) return;
      if (chartType === "candles") {
        const mapped: CandlestickData[] = data.map((c) => ({
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }));
        (priceSeriesRef.current as ISeriesApi<"Candlestick">).setData(mapped);
      } else {
        const mapped: LineData[] = data.map((c) => ({ time: c.time as Time, value: c.close }));
        (priceSeriesRef.current as ISeriesApi<"Line">).setData(mapped);
      }
      // Reset indicators after new data
      setIndicators((prev) => {
        // Remove existing series from chart
        prev.forEach((ind) => ind.series && (chartRef.current as any)!.removeSeries(ind.series));
        return [];
      });
    })();

    return () => {
      closed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, interval]);

  // Live updates via Binance WS
  useEffect(() => {
    if (!candles.length) return;
    const url = binanceWsStream(symbol, interval);
    const ws = new WebSocket(url);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        const k = msg.k as {
          t: number; // start time ms
          o: string;
          h: string;
          l: string;
          c: string;
          x: boolean; // is final
        };
        const candle: Candle = {
          time: Math.floor(k.t / 1000),
          open: parseFloat(k.o),
          high: parseFloat(k.h),
          low: parseFloat(k.l),
          close: parseFloat(k.c),
          volume: 0,
        };
        setCandles((prev) => {
          const last = prev[prev.length - 1];
          let next: Candle[];
          if (last && last.time === candle.time) {
            next = [...prev.slice(0, -1), candle];
          } else {
            next = [...prev, candle];
          }
          // update series
          if (priceSeriesRef.current) {
            if (chartType === "candles") {
              (priceSeriesRef.current as ISeriesApi<"Candlestick">).update({
                time: candle.time as Time,
                open: candle.open,
                high: candle.high,
                low: candle.low,
                close: candle.close,
              });
            } else {
              (priceSeriesRef.current as ISeriesApi<"Line">).update({ time: candle.time as Time, value: candle.close });
            }
          }
          // update indicators on the fly
          indicators.forEach((ind) => {
            if (!chartRef.current || !ind.series) return;
            const data = ind.type === "SMA" ? computeSMA(next, ind.period) : computeEMA(next, ind.period);
            ind.series.setData(data);
          });
          return next;
        });
      } catch {}
    };
    return () => ws.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, interval, chartType, indicators, candles.length]);

  // Add indicator helpers
  const addIndicator = (type: Indicator["type"], period: number) => {
    if (!chartRef.current) return;
    const series = (chartRef.current as any).addLineSeries({ lineWidth: 2, color: type === "SMA" ? "#fbbf24" : "#a78bfa" });
    const data = type === "SMA" ? computeSMA(candles, period) : computeEMA(candles, period);
    series.setData(data);
    setIndicators((prev) => [...prev, { id: uuidv4(), type, period, series }]);
  };

  const removeIndicator = (id: string) => {
    const ind = indicators.find((i) => i.id === id);
    if (ind?.series && chartRef.current) (chartRef.current as any).removeSeries(ind.series);
    setIndicators((prev) => prev.filter((i) => i.id !== id));
  };

  const clearIndicators = () => {
    indicators.forEach((i) => i.series && (chartRef.current as any)?.removeSeries(i.series));
    setIndicators([]);
  };

  // Provide coordinate converters to overlay
  const converters = useMemo(() => {
    return {
      priceToY: (price: number) => (priceSeriesRef.current as any)?.priceToCoordinate?.(price) ?? null,
      timeToX: (time: number) => chartRef.current?.timeScale().timeToCoordinate(time as any) ?? null,
      yToPrice: (y: number) => (priceSeriesRef.current as any)?.coordinateToPrice?.(y) ?? null,
      xToTime: (x: number) => chartRef.current?.timeScale().coordinateToTime(x) as any as number | null,
    };
  }, []);

  return (
    <div className="flex flex-col h-[100dvh] w-full bg-slate-900 text-slate-100">
      <div className="flex items-center gap-3 px-4 py-2 border-b border-slate-800">
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.target as HTMLFormElement;
            const input = form.elements.namedItem("symbol") as HTMLInputElement;
            if (input?.value) setSymbol(input.value.toUpperCase().trim());
          }}
        >
          <input
            name="symbol"
            defaultValue={symbol}
            className="bg-slate-800/70 px-3 py-1.5 rounded outline-none focus:ring ring-cyan-500 text-sm"
            placeholder="Symbol (e.g. BTCUSDT)"
          />
          <button className="px-3 py-1.5 bg-cyan-600 rounded text-sm hover:bg-cyan-500" type="submit">
            Load
          </button>
        </form>
        <div className="flex items-center gap-1">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              onClick={() => setIntervalTf(tf)}
              className={clsx(
                "px-2 py-1 rounded text-xs",
                interval === tf ? "bg-slate-700" : "hover:bg-slate-800"
              )}
            >
              {tf}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setChartType("candles")}
            className={clsx("px-2 py-1 rounded text-xs", chartType === "candles" ? "bg-slate-700" : "hover:bg-slate-800")}
          >
            Candles
          </button>
          <button
            onClick={() => setChartType("line")}
            className={clsx("px-2 py-1 rounded text-xs", chartType === "line" ? "bg-slate-700" : "hover:bg-slate-800")}
          >
            Line
          </button>
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <button
            onClick={() => addIndicator("SMA", 20)}
            className="px-2 py-1 rounded text-xs bg-amber-500/20 hover:bg-amber-500/30 text-amber-300"
          >
            + SMA(20)
          </button>
          <button
            onClick={() => addIndicator("EMA", 50)}
            className="px-2 py-1 rounded text-xs bg-violet-500/20 hover:bg-violet-500/30 text-violet-300"
          >
            + EMA(50)
          </button>
          {indicators.length > 0 && (
            <button onClick={clearIndicators} className="px-2 py-1 rounded text-xs hover:bg-slate-800">
              Clear Indicators
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-1 min-h-0">
        <div className="w-14 border-r border-slate-800 flex flex-col gap-1 p-2">
          {(
            [
              { id: "select", label: "Select" },
              { id: "trendline", label: "Trend" },
              { id: "ray", label: "Ray" },
              { id: "hline", label: "HLine" },
              { id: "rect", label: "Rect" },
              { id: "brush", label: "Brush" },
              { id: "fib", label: "Fib" },
            ] as { id: DrawingTool; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTool(t.id)}
              className={clsx(
                "text-xs px-2 py-1 rounded hover:bg-slate-800",
                tool === t.id && "bg-slate-700"
              )}
            >
              {t.label}
            </button>
          ))}
          <div className="h-px bg-slate-800 my-1" />
          <input
            type="color"
            value={strokeColor}
            onChange={(e) => setStrokeColor(e.target.value)}
            className="w-full h-8 p-0 bg-transparent border-0 cursor-pointer"
            title="Stroke color"
          />
          <input
            type="range"
            min={1}
            max={6}
            value={strokeWidth}
            onChange={(e) => setStrokeWidth(parseInt(e.target.value))}
            className="w-full"
            title="Stroke width"
          />
        </div>
        <div className="relative flex-1">
          <div ref={containerRef} className="absolute inset-0" />
          {chartRef.current && (
            <DrawingOverlay
              chart={chartRef.current}
              converters={converters}
              color={strokeColor}
              width={strokeWidth}
              tool={tool}
            />
          )}
        </div>
      </div>

      {indicators.length > 0 && (
        <div className="border-t border-slate-800 px-4 py-2 text-xs text-slate-300 flex gap-3 overflow-x-auto">
          {indicators.map((i) => (
            <div key={i.id} className="flex items-center gap-2 bg-slate-800/50 px-2 py-1 rounded">
              <span>
                {i.type}({i.period})
              </span>
              <button className="hover:text-red-300" onClick={() => removeIndicator(i.id)}>
                ?
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
