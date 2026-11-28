import { onRequestGet as handleMetar } from '../functions/api/metar';
import { onRequestGet as handleTelemetry } from '../functions/api/telemetry';

interface Env {
  ASSETS: Fetcher;
  STATION_ICAO?: string;
  REGION_LABEL?: string;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/metar' && request.method === 'GET') {
      return handleMetar({ request, env, ctx } as unknown as Parameters<typeof handleMetar>[0]);
    }

    if (url.pathname === '/api/telemetry' && request.method === 'GET') {
      return handleTelemetry({ request, env, ctx } as unknown as Parameters<typeof handleTelemetry>[0]);
    }

    return env.ASSETS.fetch(request);
  },
};
