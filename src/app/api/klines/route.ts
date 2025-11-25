import { NextRequest } from "next/server";
import { normalizeKline } from "@/lib/binance";

export const runtime = "edge";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const symbol = (searchParams.get("symbol") || "BTCUSDT").toUpperCase();
  const interval = searchParams.get("interval") || "1m";
  const limit = searchParams.get("limit") || "500";

  const url = new URL("https://api.binance.com/api/v3/klines");
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("interval", interval);
  url.searchParams.set("limit", limit);

  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) {
    return new Response(JSON.stringify({ error: "Upstream error" }), { status: 502 });
  }
  const raw = (await res.json()) as any[];
  const candles = raw.map(normalizeKline);
  return new Response(JSON.stringify(candles), {
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}
