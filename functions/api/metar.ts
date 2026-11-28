interface Env {
  STATION_ICAO?: string;
}

interface RawMetar {
  icaoId?: string;
  name?: string;
  obsTime?: number;
  reportTime?: string;
  temp?: number;
  dewp?: number;
  wdir?: number | string;
  wspd?: number;
  wgst?: number;
  visib?: number | string;
  altim?: number;
  fltCat?: string;
  rawOb?: string;
  clouds?: Array<{ cover?: string; base?: number }>;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const url = new URL(context.request.url);
  const requested = (url.searchParams.get('station') || context.env.STATION_ICAO || 'KLFT')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
  const station = requested.length === 4 ? requested : 'KLFT';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    const upstream = await fetch(
      `https://aviationweather.gov/api/data/metar?ids=${station}&format=json`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'CBP-Command-Center/1.0 (Charles Braun Photography)',
        },
        signal: controller.signal,
      }
    );

    clearTimeout(timer);

    if (!upstream.ok) {
      return new Response(
        JSON.stringify({ ok: false, station, error: `Upstream HTTP ${upstream.status}` }),
        {
          status: 502,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }
      );
    }

    const data = (await upstream.json()) as RawMetar[];
    const latest = Array.isArray(data) && data.length > 0 ? data[0] : null;

    if (!latest) {
      return new Response(
        JSON.stringify({ ok: false, station, error: 'No METAR observation returned' }),
        {
          status: 404,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }
      );
    }

    const ceilingLayer = latest.clouds?.find(
      (c) => c.cover === 'BKN' || c.cover === 'OVC' || c.cover === 'VV'
    );
    const windKt = typeof latest.wspd === 'number' ? latest.wspd : 0;
    const gustKt = typeof latest.wgst === 'number' ? latest.wgst : null;
    const windMph = Math.round(windKt * 1.15078);
    const gustMph = gustKt !== null ? Math.round(gustKt * 1.15078) : null;
    const tempF = typeof latest.temp === 'number' ? Math.round((latest.temp * 9) / 5 + 32) : null;

    const uasAdvisory =
      latest.fltCat === 'IFR' || latest.fltCat === 'LIFR'
        ? 'HOLD — Low ceiling / visibility'
        : (gustMph ?? windMph) >= 24
          ? 'CAUTION — High gusts for UAS'
          : (gustMph ?? windMph) >= 16
            ? 'MODERATE WIND — Check Mavic 3 RTH margin'
            : 'FAVORABLE — Good Part 107 flight envelope';

    return new Response(
      JSON.stringify({
        ok: true,
        station: latest.icaoId || station,
        name: latest.name || 'Lafayette Regional Airport, LA',
        flightCategory: latest.fltCat || 'VFR',
        windDir: latest.wdir ?? 'VRB',
        windKt,
        gustKt,
        windMph,
        gustMph,
        visibilitySm: latest.visib ?? '10+',
        ceilingFt: ceilingLayer?.base ?? null,
        ceilingCover: ceilingLayer?.cover ?? latest.clouds?.[0]?.cover ?? 'CLR',
        tempC: latest.temp ?? null,
        tempF,
        altimInHg: typeof latest.altim === 'number' ? Number((latest.altim * 0.02953).toFixed(2)) : null,
        raw: latest.rawOb ?? '',
        reportTime: latest.reportTime ?? new Date().toISOString(),
        uasAdvisory,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=180',
        },
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        station,
        error: err instanceof Error ? err.message : 'Weather fetch failed',
      }),
      {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }
    );
  }
};
