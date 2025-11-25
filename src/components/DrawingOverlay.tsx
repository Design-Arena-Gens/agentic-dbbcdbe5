"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { IChartApi } from "lightweight-charts";

export type DrawingTool =
  | "select"
  | "trendline"
  | "ray"
  | "hline"
  | "rect"
  | "brush"
  | "fib";

export type PointTP = { time: number; price: number };

export type DrawingShape =
  | { id: string; type: "trendline"; a: PointTP; b: PointTP; color: string; width: number }
  | { id: string; type: "ray"; a: PointTP; b: PointTP; color: string; width: number }
  | { id: string; type: "hline"; y: number; color: string; width: number }
  | { id: string; type: "rect"; a: PointTP; b: PointTP; color: string; width: number; fill?: string }
  | { id: string; type: "brush"; path: PointTP[]; color: string; width: number }
  | { id: string; type: "fib"; a: PointTP; b: PointTP; color: string; width: number };

type Converters = {
  priceToY: (price: number) => number | null;
  timeToX: (time: number) => number | null;
  yToPrice: (y: number) => number | null;
  xToTime: (x: number) => number | null;
};

export default function DrawingOverlay({
  chart,
  converters,
  color,
  width,
  tool,
}: {
  chart: IChartApi;
  converters: Converters;
  color: string;
  width: number;
  tool: DrawingTool;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [shapes, setShapes] = useState<DrawingShape[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = localStorage.getItem("tv_clone_shapes");
      return saved ? (JSON.parse(saved) as DrawingShape[]) : [];
    } catch {
      return [];
    }
  });
  const [draft, setDraft] = useState<DrawingShape | null>(null);

  // Persist shapes
  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem("tv_clone_shapes", JSON.stringify(shapes));
    requestAnimationFrame(draw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shapes]);

  // Setup canvas size + resize observer
  useEffect(() => {
    if (!containerRef.current || !canvasRef.current) return;
    const resize = () => {
      const { clientWidth, clientHeight } = containerRef.current!;
      const dpr = window.devicePixelRatio || 1;
      const canvas = canvasRef.current!;
      canvas.width = Math.floor(clientWidth * dpr);
      canvas.height = Math.floor(clientHeight * dpr);
      canvas.style.width = `${clientWidth}px`;
      canvas.style.height = `${clientHeight}px`;
      const ctx = canvas.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(containerRef.current);
    resize();
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Redraw on tool/color/width change (for draft)
  useEffect(() => {
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, color, width, draft]);

  // Repaint on chart time scale range change (panning/zooming)
  useEffect(() => {
    const ts = chart.timeScale();
    const sub = ts.subscribeVisibleTimeRangeChange(() => draw());
    const sub2 = ts.subscribeVisibleLogicalRangeChange?.(() => draw());
    return () => {
      // @ts-ignore
      ts.unsubscribeVisibleTimeRangeChange(sub);
      // @ts-ignore
      ts?.unsubscribeVisibleLogicalRangeChange?.(sub2);
    };
  }, [chart]);

  const getMouseTP = (e: React.MouseEvent<HTMLCanvasElement, MouseEvent>): PointTP | null => {
    const rect = (e.target as HTMLCanvasElement).getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const time = converters.xToTime(x);
    const price = converters.yToPrice(y);
    if (time == null || price == null) return null;
    return { time: Math.floor(time), price };
  };

  const onMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = getMouseTP(e);
    if (!pt) return;
    if (tool === "select") return;
    switch (tool) {
      case "trendline":
      case "ray":
      case "rect":
      case "fib":
        setDraft({ id: "draft", type: tool as any, a: pt, b: pt, color, width } as any);
        break;
      case "hline":
        setShapes((prev) => [...prev, { id: crypto.randomUUID(), type: "hline", y: pt.price, color, width }]);
        break;
      case "brush":
        setDraft({ id: "draft", type: "brush", path: [pt], color, width });
        break;
    }
  };

  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!draft) return;
    const pt = getMouseTP(e);
    if (!pt) return;
    if (draft.type === "brush") {
      setDraft({ ...draft, path: [...draft.path, pt] });
    } else {
      setDraft({ ...(draft as any), b: pt } as any);
    }
  };

  const onMouseUp = () => {
    if (!draft) return;
    if (draft.type === "brush") {
      if (draft.path.length > 1) setShapes((prev) => [...prev, { ...draft, id: crypto.randomUUID() }]);
    } else {
      const d: any = draft;
      if (d.a && d.b && (d.a.time !== d.b.time || d.a.price !== d.b.price)) {
        setShapes((prev) => [...prev, { ...d, id: crypto.randomUUID() }]);
      }
    }
    setDraft(null);
  };

  // Keyboard: Backspace = remove last, Escape = cancel draft
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDraft(null);
      if (e.key === "Backspace") setShapes((prev) => prev.slice(0, -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function drawLine(ctx: CanvasRenderingContext2D, a: { x: number; y: number }, b: { x: number; y: number }) {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  function project(tp: PointTP): { x: number; y: number } | null {
    const x = converters.timeToX(tp.time);
    const y = converters.priceToY(tp.price);
    if (x == null || y == null) return null;
    return { x, y };
  }

  function drawFib(ctx: CanvasRenderingContext2D, a: PointTP, b: PointTP, color: string, width: number) {
    const pa = project(a);
    const pb = project(b);
    if (!pa || !pb) return;
    const left = Math.min(pa.x, pb.x);
    const right = Math.max(pa.x, pb.x);
    const topPrice = Math.max(a.price, b.price);
    const botPrice = Math.min(a.price, b.price);
    const levels = [0, 0.236, 0.382, 0.5, 0.618, 1];
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color + "33"; // translucent fill
    ctx.lineWidth = width;
    // background rectangle
    const topY = converters.priceToY(topPrice)!;
    const botY = converters.priceToY(botPrice)!;
    ctx.fillRect(left, Math.min(topY, botY), right - left, Math.abs(topY - botY));
    // lines and labels
    ctx.font = "10px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    for (const r of levels) {
      const levelPrice = botPrice + (topPrice - botPrice) * r;
      const y = converters.priceToY(levelPrice)!;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.fillStyle = "#e5e7eb";
      ctx.fillText(`${(r * 100).toFixed(1)}%`, left + 4, y);
      ctx.fillStyle = color + "33";
    }
    ctx.restore();
  }

  function drawRect(ctx: CanvasRenderingContext2D, a: PointTP, b: PointTP, color: string, width: number) {
    const pa = project(a);
    const pb = project(b);
    if (!pa || !pb) return;
    const left = Math.min(pa.x, pb.x);
    const right = Math.max(pa.x, pb.x);
    const top = Math.min(pa.y, pb.y);
    const bottom = Math.max(pa.y, pb.y);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.strokeRect(left, top, right - left, bottom - top);
    ctx.restore();
  }

  function drawRay(ctx: CanvasRenderingContext2D, a: PointTP, b: PointTP, color: string, width: number) {
    const pa = project(a);
    const pb = project(b);
    if (!pa || !pb) return;
    // compute direction
    const dx = pb.x - pa.x;
    const dy = pb.y - pa.y;
    if (dx === 0 && dy === 0) return;
    const canvas = canvasRef.current!;
    const extendRight = dx >= 0;
    const t = extendRight ? (canvas.width / (window.devicePixelRatio || 1)) - pa.x : -pa.x;
    const len = Math.abs(t);
    const mag = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / mag;
    const uy = dy / mag;
    const endX = pa.x + ux * len * (extendRight ? 1 : -1);
    const endY = pa.y + uy * len * (extendRight ? 1 : -1);

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    drawLine(ctx, pa, { x: endX, y: endY });
    ctx.restore();
  }

  function drawBrush(ctx: CanvasRenderingContext2D, path: PointTP[], color: string, width: number) {
    if (path.length < 2) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    const p0 = project(path[0]);
    if (!p0) return;
    ctx.moveTo(p0.x, p0.y);
    for (let i = 1; i < path.length; i++) {
      const p = project(path[i]);
      if (!p) continue;
      ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  const draw = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const drawShape = (s: DrawingShape) => {
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      switch (s.type) {
        case "trendline": {
          const pa = project(s.a);
          const pb = project(s.b);
          if (pa && pb) drawLine(ctx, pa, pb);
          break;
        }
        case "ray": {
          drawRay(ctx, s.a, s.b, s.color, s.width);
          break;
        }
        case "hline": {
          const y = converters.priceToY(s.y);
          if (y != null) drawLine(ctx, { x: 0, y }, { x: canvas.width, y });
          break;
        }
        case "rect": {
          drawRect(ctx, s.a, s.b, s.color, s.width);
          break;
        }
        case "brush": {
          drawBrush(ctx, s.path, s.color, s.width);
          break;
        }
        case "fib": {
          drawFib(ctx, s.a, s.b, s.color, s.width);
          break;
        }
      }
      ctx.restore();
    };

    shapes.forEach(drawShape);
    if (draft) drawShape(draft);
  };

  return (
    <div ref={containerRef} className="absolute inset-0 pointer-events-none">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 pointer-events-auto"
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
      />
      <div className="absolute bottom-2 left-2 text-[10px] text-slate-400 select-none">
        Tool: {tool} ? Click/drag to draw ? Backspace to undo ? Esc to cancel
      </div>
    </div>
  );
}
