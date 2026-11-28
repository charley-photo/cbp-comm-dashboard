interface ProbeTarget {
  id: 'skyframe' | 'aerogrid' | 'market';
  url: string;
}

interface ProbeResult {
  id: ProbeTarget['id'];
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

const TARGETS: ProbeTarget[] = [
  { id: 'skyframe', url: 'https://upcoming-commercial.charlesbraunphotography.com/' },
  { id: 'aerogrid', url: 'https://uasscout.charlesbraun.app/' },
  { id: 'market', url: 'https://acadiana-re-market.charlesbraunphotography.com/' },
];

function extractFrameAncestors(csp: string | null): string | null {
  if (!csp) return null;
  const match = csp.match(/frame-ancestors\s+([^;]+)/i);
  return match ? match[1].trim() : null;
}

function isEmbeddable(xfo: string | null, frameAncestors: string | null, requestOrigin: string): boolean {
  if (frameAncestors) {
    const normalized = frameAncestors.toLowerCase();
    if (normalized === "'none'") return false;
    if (normalized.includes('*') && !normalized.includes('https://*.')) return true;
    if (normalized.includes(requestOrigin.toLowerCase())) return true;
    if (normalized === "'self'") return false;
    // Wildcard subdomain check
    try {
      const host = new URL(requestOrigin).hostname.toLowerCase();
      const tokens = normalized.split(/\s+/);
      for (const token of tokens) {
        if (token.startsWith('https://*.')) {
          const suffix = token.slice('https://*.'.length);
          if (host === suffix || host.endsWith('.' + suffix)) return true;
        }
      }
    } catch {
      return false;
    }
    return false;
  }

  if (xfo) {
    const val = xfo.trim().toUpperCase();
    if (val === 'DENY' || val === 'SAMEORIGIN') return false;
  }

  return true;
}

async function probeTarget(target: ProbeTarget, requestOrigin: string): Promise<ProbeResult> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    let res = await fetch(target.url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
    });

    if (res.status === 405 || res.status === 501) {
      res = await fetch(target.url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      });
    }

    clearTimeout(timer);

    const latencyMs = Date.now() - started;
    const xFrameOptions = res.headers.get('x-frame-options');
    const frameAncestors = extractFrameAncestors(res.headers.get('content-security-policy'));

    return {
      id: target.id,
      url: target.url,
      ok: res.ok,
      status: res.status,
      latencyMs,
      xFrameOptions,
      frameAncestors,
      embeddable: isEmbeddable(xFrameOptions, frameAncestors, requestOrigin),
      checkedAt,
    };
  } catch (err) {
    return {
      id: target.id,
      url: target.url,
      ok: false,
      status: 0,
      latencyMs: Date.now() - started,
      xFrameOptions: null,
      frameAncestors: null,
      embeddable: false,
      checkedAt,
      error: err instanceof Error ? err.message : 'Probe failed',
    };
  }
}

export const onRequestGet: PagesFunction = async (context) => {
  const requestOrigin = new URL(context.request.url).origin;
  const results = await Promise.all(TARGETS.map((t) => probeTarget(t, requestOrigin)));

  return new Response(
    JSON.stringify({
      checkedAt: new Date().toISOString(),
      origin: requestOrigin,
      services: results,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=30',
      },
    }
  );
};
