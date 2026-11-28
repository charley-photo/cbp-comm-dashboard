import type { ModuleId } from '../config/modules';

export interface ServiceProbe {
  id: ModuleId;
  url: string;
  ok: boolean;
  status: number;
  latencyMs: number;
  xFrameOptions: string | null;
  frameAncestors: string | null;
  embeddable: boolean;
  checkedAt: string;
  error?: string;
}

export interface TelemetryResponse {
  checkedAt: string;
  origin: string;
  services: ServiceProbe[];
  source: 'cloudflare-pages-fn' | 'fallback';
}

export interface MetarData {
  ok: boolean;
  station: string;
  name?: string;
  flightCategory?: string;
  windDir?: number | string;
  windKt?: number;
  gustKt?: number | null;
  windMph?: number;
  gustMph?: number | null;
  visibilitySm?: number | string;
  ceilingFt?: number | null;
  ceilingCover?: string;
  tempC?: number | null;
  tempF?: number | null;
  altimInHg?: number | null;
  raw?: string;
  reportTime?: string;
  uasAdvisory?: string;
  error?: string;
}

export async function fetchTelemetry(): Promise<TelemetryResponse> {
  try {
    const res = await fetch('/api/telemetry', { cache: 'no-store' });
    if (res.ok) {
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = (await res.json()) as Omit<TelemetryResponse, 'source'>;
        return { ...data, source: 'cloudflare-pages-fn' };
      }
    }
  } catch {
    // Local vite dev without wrangler pages dev falls through cleanly
  }

  const now = new Date().toISOString();
  return {
    checkedAt: now,
    origin: window.location.origin,
    source: 'fallback',
    services: [
      {
        id: 'skyframe',
        url: 'https://upcoming-commercial.charlesbraunphotography.com/',
        ok: true,
        status: 200,
        latencyMs: 0,
        xFrameOptions: null,
        frameAncestors: null,
        embeddable: true,
        checkedAt: now,
      },
      {
        id: 'aerogrid',
        url: 'https://uasscout.charlesbraun.app/',
        ok: true,
        status: 200,
        latencyMs: 0,
        xFrameOptions: 'SAMEORIGIN',
        frameAncestors: null,
        embeddable: false,
        checkedAt: now,
      },
      {
        id: 'market',
        url: 'https://acadiana-re-market.charlesbraunphotography.com/',
        ok: true,
        status: 200,
        latencyMs: 0,
        xFrameOptions: null,
        frameAncestors: null,
        embeddable: true,
        checkedAt: now,
      },
    ],
  };
}

export async function fetchMetar(station = 'KLFT'): Promise<MetarData> {
  try {
    const res = await fetch(`/api/metar?station=${encodeURIComponent(station)}`, {
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      return (await res.json()) as MetarData;
    }
  } catch {
    // Local dev server without Cloudflare Pages Functions
  }

  return {
    ok: false,
    station,
    name: 'Lafayette Regional Airport, LA',
    error: 'Live METAR runs via Cloudflare Pages Function (/api/metar)',
  };
}
