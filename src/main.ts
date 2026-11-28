import './styles/command-center.css';
import {
  AEROGRID_HEADERS_SNIPPET,
  LAFAYETTE_COORDS,
  MODULE_LIST,
  MODULES,
  type ModuleId,
  type SourceMode,
  type ViewId,
} from './config/modules';
import { formatLocalTime, getLafayetteSolarSchedule, type SolarSchedule } from './utils/solar';
import {
  createDefaultState,
  DEFAULT_CHECKLIST,
  getActiveModuleUrl,
  loadState,
  saveState,
  type DashboardState,
} from './utils/storage';
import {
  fetchMetar,
  fetchTelemetry,
  type MetarData,
  type ServiceProbe,
} from './utils/telemetry';

interface CommandAction {
  id: string;
  title: string;
  subtitle: string;
  shortcut?: string;
  run: () => void;
}

let state: DashboardState = loadState();
let telemetryMap: Record<ModuleId, ServiceProbe | null> = {
  skyframe: null,
  aerogrid: null,
  market: null,
};
let metarData: MetarData | null = null;
let latestSolar: SolarSchedule = getLafayetteSolarSchedule();

const iframeCache = new Map<ModuleId, HTMLIFrameElement>();
const iframeUrlLoaded = new Map<ModuleId, string>();
let toastTimer: number | null = null;
let cmdSelectedIndex = 0;
let mobileRailOpen = false;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;

const isCompactViewport = (): boolean => window.matchMedia('(max-width: 1024px)').matches;

function setMobileRailOpen(open: boolean): void {
  mobileRailOpen = open;
  const shell = $<HTMLDivElement>('app');
  const backdrop = $<HTMLDivElement>('rail-backdrop');
  shell.classList.toggle('is-mobile-rail-open', open);
  backdrop.hidden = !open;
  if (isCompactViewport()) {
    $<HTMLButtonElement>('btn-toggle-rail').setAttribute('aria-expanded', String(open));
  }
}

// DOM Helpers
const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM node #${id}`);
  return el as T;
};

function showToast(message: string): void {
  const toast = $<HTMLDivElement>('toast');
  toast.textContent = message;
  toast.hidden = false;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 2800);
}

async function copyText(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`Copied ${label}`);
  } catch {
    showToast(`Could not access clipboard — copy manually`);
  }
}

function getRouteFromPath(pathname: string): ViewId | null {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  if (clean === '' || clean === '/overview') return 'overview';
  if (clean === '/skyframe') return 'skyframe';
  if (clean === '/aerogrid') return 'aerogrid';
  if (clean === '/market') return 'market';
  if (clean === '/split') return 'split';
  return null;
}

function pathForView(view: ViewId): string {
  return view === 'overview' ? '/' : `/${view}`;
}

function canEmbedModule(id: ModuleId): boolean {
  const src = state.sources[id];
  if (src.forceEmbed) return true;
  if (src.mode === 'local') return true;
  const probe = telemetryMap[id];
  if (probe) return probe.embeddable;
  return !MODULES[id].hostedEmbedBlockedByDefault;
}

function persistAndRender(pushUrl = false): void {
  saveState(state);
  if (pushUrl) {
    const targetPath = pathForView(state.activeView);
    if (window.location.pathname !== targetPath) {
      window.history.pushState({ view: state.activeView }, '', targetPath);
    }
  }
  renderAll();
}

function setView(view: ViewId, pushUrl = true): void {
  state.activeView = view;
  persistAndRender(pushUrl);
}

function launchPreset(preset: 'pitch' | 'flight'): void {
  if (preset === 'pitch') {
    state.splitLeft = 'skyframe';
    state.splitRight = 'market';
    state.activeView = 'split';
    persistAndRender(true);
    showToast('Commercial Pitch Split: SkyFrame + Market Intel');
    return;
  }

  state.activeView = 'aerogrid';
  persistAndRender(true);
  const drawer = $<HTMLDialogElement>('ops-drawer');
  if (typeof drawer.showPopover === 'function') {
    try {
      drawer.showPopover();
    } catch {
      // Already open
    }
  }
  showToast('Pre-Flight Brief: AEROGRID + KLFT Field Ops');
}

function openPopupWindow(id: ModuleId): void {
  const url = getActiveModuleUrl(state, id);
  const w = Math.min(1320, Math.round(window.screen.availWidth * 0.85));
  const h = Math.min(900, Math.round(window.screen.availHeight * 0.88));
  const left = Math.max(0, Math.round((window.screen.availWidth - w) / 2));
  const top = Math.max(0, Math.round((window.screen.availHeight - h) / 2));
  window.open(
    url,
    `cbp_mission_${id}`,
    `width=${w},height=${h},left=${left},top=${top},noopener,noreferrer`
  );
}

// ============================================================================
// KEEP-ALIVE IFRAME POOL & AEROGRID TACTICAL LAUNCH CONSOLE
// ============================================================================

function getOrCreateIframe(id: ModuleId, forceReload = false): HTMLIFrameElement {
  const targetUrl = getActiveModuleUrl(state, id);
  let frame = iframeCache.get(id);

  if (!frame) {
    frame = document.createElement('iframe');
    frame.className = 'module-frame';
    frame.title = `${MODULES[id].name} — ${MODULES[id].subtitle}`;
    frame.allow = MODULES[id].iframeAllow;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.loading = 'eager';
    frame.src = targetUrl;
    iframeCache.set(id, frame);
    iframeUrlLoaded.set(id, targetUrl);
    return frame;
  }

  if (forceReload || iframeUrlLoaded.get(id) !== targetUrl) {
    frame.src = targetUrl;
    iframeUrlLoaded.set(id, targetUrl);
  }

  return frame;
}

function buildXfoConsole(id: ModuleId): HTMLElement {
  const mod = MODULES[id];
  const activeUrl = getActiveModuleUrl(state, id);
  const probe = telemetryMap[id];
  const windLabel = metarData?.ok
    ? `${metarData.windMph ?? 0}${metarData.gustMph ? ` G${metarData.gustMph}` : ''} mph`
    : 'KLFT Live on CF Pages';
  const catLabel = metarData?.ok ? (metarData.flightCategory ?? 'VFR') : 'Part 107 Ready';

  const wrapper = document.createElement('div');
  wrapper.className = 'xfo-console';
  wrapper.innerHTML = `
    <div class="xfo-card">
      <div class="xfo-head">
        <div>
          <span class="tele-card-kicker">${mod.code} · ${mod.projectFolder} · MISSION LAUNCH CONSOLE</span>
          <h2>${mod.name}</h2>
        </div>
        <span class="phase-pill" data-tone="amber">X-Frame-Options: ${probe?.xFrameOptions ?? 'SAMEORIGIN'}</span>
      </div>

      <p class="xfo-note">
        <strong>${activeUrl}</strong> currently sends <code>X-Frame-Options: SAMEORIGIN</code>, so browsers block cross-origin inline framing.
        Launch it in a dedicated Mission Window right now, switch to your local <code>${mod.projectFolder}</code> dev server, or update its Cloudflare Pages <code>_headers</code> to enable live inline embedding.
      </p>

      <div class="xfo-metrics">
        <div class="xfo-metric">
          <span>Lafayette Sun Elev</span>
          <strong>${latestSolar.position.elevationDeg}° · ${latestSolar.position.compass}</strong>
        </div>
        <div class="xfo-metric">
          <span>Shadow Ratio</span>
          <strong>${latestSolar.position.shadowRatio ? `${latestSolar.position.shadowRatio}×` : 'Low / Night'}</strong>
        </div>
        <div class="xfo-metric">
          <span>Next Golden Window</span>
          <strong>${latestSolar.nextGoldenLabel} ${latestSolar.nextGoldenCountdown}</strong>
        </div>
        <div class="xfo-metric">
          <span>KLFT Weather</span>
          <strong>${catLabel} · ${windLabel}</strong>
        </div>
      </div>

      <div class="xfo-actions">
        <button type="button" class="btn-amber" data-xfo-action="popup">
          Launch Dedicated Mission Window ↗
        </button>
        <a class="btn-secondary" href="${activeUrl}" target="_blank" rel="noopener noreferrer">
          Open Full Tab
        </a>
        <button type="button" class="btn-secondary" data-xfo-action="local">
          Use Local Dev Server
        </button>
        <button type="button" class="btn-secondary" data-xfo-action="force-embed">
          Try Inline Embed Anyway
        </button>
      </div>

      <details class="config-details">
        <summary>How to enable seamless inline embedding in <code>${mod.projectFolder}</code> (30-second Cloudflare Pages fix)</summary>
        <p>
          In <code>${mod.projectFolder}/public/_headers</code>, remove <code>X-Frame-Options: SAMEORIGIN</code> and allow your dashboard origin via <code>Content-Security-Policy: frame-ancestors</code>:
        </p>
        <pre class="code-box"><code>${escapeHtml(AEROGRID_HEADERS_SNIPPET)}</code></pre>
        <button type="button" class="btn-secondary-sm" data-xfo-action="copy-headers">
          Copy _headers Config
        </button>
      </details>
    </div>
  `;

  wrapper.querySelector('[data-xfo-action="popup"]')?.addEventListener('click', () => {
    openPopupWindow(id);
  });
  wrapper.querySelector('[data-xfo-action="local"]')?.addEventListener('click', () => {
    state.sources[id].mode = 'local';
    persistAndRender();
    showToast(`${mod.shortName} switched to Local Dev (${state.sources[id].localUrl})`);
  });
  wrapper.querySelector('[data-xfo-action="force-embed"]')?.addEventListener('click', () => {
    state.sources[id].forceEmbed = true;
    persistAndRender();
    showToast(`Inline embed enabled for ${mod.shortName}`);
  });
  wrapper.querySelector('[data-xfo-action="copy-headers"]')?.addEventListener('click', () => {
    void copyText(AEROGRID_HEADERS_SNIPPET, 'AeroGrid _headers snippet');
  });

  return wrapper;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function parkAllIframes(): void {
  const pool = $<HTMLDivElement>('iframe-pool');
  for (const frame of iframeCache.values()) {
    if (frame.parentElement !== pool) {
      pool.appendChild(frame);
    }
  }
}

function mountPane(
  panePrefix: 'pane-left' | 'pane-right',
  id: ModuleId,
  forceReload = false
): void {
  const mod = MODULES[id];
  const src = state.sources[id];
  const activeUrl = getActiveModuleUrl(state, id);

  const dot = $<HTMLSpanElement>(`${panePrefix}-dot`);
  dot.style.background = mod.accent;
  dot.style.boxShadow = `0 0 8px ${mod.accent}`;

  const select = $<HTMLSelectElement>(`${panePrefix}-select`);
  select.value = id;

  const modeBadge = $<HTMLSpanElement>(`${panePrefix}-mode`);
  modeBadge.textContent = src.mode === 'local' ? 'LOCAL' : 'HOSTED';
  modeBadge.dataset.mode = src.mode;

  const urlSpan = $<HTMLSpanElement>(`${panePrefix}-url`);
  urlSpan.textContent = activeUrl;

  const extLink = $<HTMLAnchorElement>(`${panePrefix}-external`);
  extLink.href = activeUrl;

  const body = $<HTMLDivElement>(`${panePrefix}-body`);
  body.innerHTML = '';

  if (canEmbedModule(id)) {
    const frame = getOrCreateIframe(id, forceReload);
    body.appendChild(frame);
  } else {
    body.appendChild(buildXfoConsole(id));
  }
}

// ============================================================================
// RENDERING
// ============================================================================

function renderShellAndNav(): void {
  const shell = $<HTMLDivElement>('app');
  shell.classList.toggle('is-rail-collapsed', state.railCollapsed);
  $<HTMLButtonElement>('btn-toggle-rail').setAttribute(
    'aria-expanded',
    String(isCompactViewport() ? mobileRailOpen : !state.railCollapsed)
  );

  // Active nav buttons
  document.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((btn) => {
    const nav = btn.dataset.nav as ViewId;
    btn.classList.toggle('is-active', nav === state.activeView);
  });

  // Topbar context pill
  const contextLabel = $<HTMLSpanElement>('active-context-label');
  const contextDot = $<HTMLDivElement>('active-context-pill').querySelector<HTMLElement>('.status-dot');
  if (state.activeView === 'overview') {
    contextLabel.textContent = 'COMMAND DECK';
    if (contextDot) contextDot.dataset.accent = 'skyframe';
  } else if (state.activeView === 'split') {
    contextLabel.textContent = `SPLIT · ${MODULES[state.splitLeft].shortName.toUpperCase()} + ${MODULES[state.splitRight].shortName.toUpperCase()}`;
    if (contextDot) contextDot.dataset.accent = 'skyframe';
  } else {
    contextLabel.textContent = `${MODULES[state.activeView].code} · ${MODULES[state.activeView].name.toUpperCase()}`;
    if (contextDot) contextDot.dataset.accent = state.activeView;
  }

  // Split toggle button
  const splitBtn = $<HTMLButtonElement>('btn-split-toggle');
  splitBtn.setAttribute('aria-pressed', String(state.activeView === 'split'));

  // Source mode summary pill in rail
  const modes = MODULE_LIST.map((m) => state.sources[m.id].mode);
  const allLocal = modes.every((m) => m === 'local');
  const anyLocal = modes.some((m) => m === 'local');
  const modeDot = $<HTMLSpanElement>('source-mode-dot');
  const modeLabel = $<HTMLSpanElement>('source-mode-label');
  modeDot.dataset.mode = anyLocal ? 'local' : 'hosted';
  modeLabel.textContent = allLocal
    ? 'LOCAL DEV FOLDERS'
    : anyLocal
      ? 'HYBRID HOSTED + LOCAL'
      : 'HOSTED PRODUCTION';

  // Per-module rail indicators
  for (const mod of MODULE_LIST) {
    const probe = telemetryMap[mod.id];
    const src = state.sources[mod.id];
    const dot = $<HTMLSpanElement>(`rail-dot-${mod.id}`);
    const meta = $<HTMLSpanElement>(`rail-meta-${mod.id}`);
    const modePrefix = src.mode === 'local' ? 'Local' : 'Hosted';

    if (src.mode === 'local') {
      dot.dataset.state = 'online';
      meta.textContent = `Local · ${src.localUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
    } else if (!probe) {
      dot.dataset.state = 'checking';
      meta.textContent = `${modePrefix} · Checking...`;
    } else if (!probe.ok) {
      dot.dataset.state = 'offline';
      meta.textContent = `${modePrefix} · Offline`;
    } else if (!canEmbedModule(mod.id)) {
      dot.dataset.state = 'xfo';
      meta.textContent = `${modePrefix} · ${probe.latencyMs ? `${probe.latencyMs}ms · ` : ''}Mission Deck`;
    } else {
      dot.dataset.state = 'online';
      meta.textContent = `${modePrefix} · ${probe.latencyMs ? `${probe.latencyMs}ms` : 'Online'}`;
    }
  }
}

function renderOverviewModules(): void {
  const grid = $<HTMLDivElement>('overview-module-grid');
  grid.innerHTML = '';

  for (const mod of MODULE_LIST) {
    const src = state.sources[mod.id];
    const probe = telemetryMap[mod.id];
    const activeUrl = getActiveModuleUrl(state, mod.id);
    const embeddable = canEmbedModule(mod.id);

    let statusText = 'CHECKING';
    let dotState = 'checking';
    if (src.mode === 'local') {
      statusText = 'LOCAL DEV';
      dotState = 'online';
    } else if (probe) {
      if (!probe.ok) {
        statusText = 'UNREACHABLE';
        dotState = 'offline';
      } else if (!embeddable) {
        statusText = probe.latencyMs ? `${probe.latencyMs}ms · MISSION DECK` : 'MISSION DECK';
        dotState = 'xfo';
      } else {
        statusText = probe.latencyMs ? `${probe.latencyMs}ms · LIVE` : 'LIVE EMBED';
        dotState = 'online';
      }
    }

    const card = document.createElement('article');
    card.className = 'module-card';
    card.style.setProperty('--card-accent', mod.accent);
    card.style.setProperty('--card-accent-soft', mod.accentSoft);

    card.innerHTML = `
      <div class="module-card-top">
        <div class="module-badge-group">
          <span class="module-code">${mod.code}</span>
          <span class="module-folder">${mod.projectFolder}</span>
        </div>
        <span class="module-status-pill">
          <span class="rail-dot" data-state="${dotState}"></span>
          ${statusText}
        </span>
      </div>
      <div>
        <h3>${mod.name}</h3>
        <span class="module-subtitle">${mod.subtitle}</span>
      </div>
      <p class="module-desc">${mod.description}</p>
      <div class="tag-row">
        ${mod.capabilities.map((cap) => `<span class="tag-chip">${cap}</span>`).join('')}
      </div>
      <div class="module-card-actions">
        <button type="button" class="btn-primary-sm" data-open-module="${mod.id}">
          ${embeddable ? 'Open in Stage' : 'Open Mission Console'}
        </button>
        <button type="button" class="btn-secondary-sm" data-split-module="${mod.id}" title="Open in Split View">
          Split
        </button>
        <a
          class="btn-secondary-sm"
          href="${activeUrl}"
          target="_blank"
          rel="noopener noreferrer"
          title="Launch in new tab"
        >
          ↗
        </a>
      </div>
    `;

    card.querySelector('[data-open-module]')?.addEventListener('click', () => {
      setView(mod.id, true);
    });
    card.querySelector('[data-split-module]')?.addEventListener('click', () => {
      state.splitLeft = mod.id;
      if (state.splitRight === mod.id) {
        state.splitRight = mod.id === 'skyframe' ? 'market' : 'skyframe';
      }
      state.activeView = 'split';
      persistAndRender(true);
    });

    grid.appendChild(card);
  }
}

function renderStage(): void {
  const overview = $<HTMLElement>('view-overview');
  const workspace = $<HTMLElement>('view-workspace');
  const grid = $<HTMLDivElement>('workspace-grid');
  const paneRight = $<HTMLDivElement>('pane-right');
  const handle = $<HTMLDivElement>('split-handle');

  if (state.activeView === 'overview') {
    overview.hidden = false;
    workspace.hidden = true;
    parkAllIframes();
    return;
  }

  overview.hidden = true;
  workspace.hidden = false;
  parkAllIframes();

  if (state.activeView === 'split') {
    if (state.splitLeft === state.splitRight) {
      state.splitRight = state.splitLeft === 'skyframe' ? 'market' : 'skyframe';
    }
    grid.dataset.layout = 'split';
    grid.style.setProperty('--split-left', `${state.splitRatio}%`);
    paneRight.hidden = false;
    handle.hidden = false;
    handle.setAttribute('aria-valuenow', String(Math.round(state.splitRatio)));

    mountPane('pane-left', state.splitLeft);
    mountPane('pane-right', state.splitRight);
  } else {
    grid.dataset.layout = 'single';
    paneRight.hidden = true;
    handle.hidden = true;
    mountPane('pane-left', state.activeView);
  }
}

function renderClockAndSolar(): void {
  const now = new Date();
  latestSolar = getLafayetteSolarSchedule(now);

  const localStr = new Intl.DateTimeFormat('en-US', {
    timeZone: LAFAYETTE_COORDS.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);

  const zuluStr = `${String(now.getUTCHours()).padStart(2, '0')}:${String(
    now.getUTCMinutes()
  ).padStart(2, '0')}Z`;

  $<HTMLSpanElement>('clock-local').textContent = localStr;
  $<HTMLSpanElement>('clock-zulu').textContent = zuluStr;

  const { position } = latestSolar;
  $<HTMLSpanElement>('solar-topbar-phase').textContent = position.phase;
  $<HTMLSpanElement>('solar-topbar-next').textContent = latestSolar.nextGoldenCountdown;

  const phasePill = $<HTMLSpanElement>('ov-solar-phase');
  phasePill.textContent = position.phase;
  phasePill.dataset.tone =
    position.phase === 'GOLDEN HOUR'
      ? 'amber'
      : position.phase === 'DAYLIGHT'
        ? 'emerald'
        : 'cyan';

  $<HTMLDivElement>('ov-solar-elev').textContent = `${position.elevationDeg}°`;
  $<HTMLElement>('ov-solar-az').textContent = `${position.azimuthDeg}° ${position.compass}`;
  $<HTMLElement>('ov-shadow-ratio').textContent = position.shadowRatio
    ? `${position.shadowRatio}× height`
    : 'Sun below horizon';

  $<HTMLElement>('ov-am-golden').textContent = `${formatLocalTime(latestSolar.sunrise)} – ${formatLocalTime(latestSolar.morningGoldenEnd)}`;
  $<HTMLElement>('ov-solar-noon').textContent = formatLocalTime(latestSolar.solarNoon);
  $<HTMLElement>('ov-pm-golden').textContent = `${formatLocalTime(latestSolar.eveningGoldenStart)} – ${formatLocalTime(latestSolar.sunset)}`;
  $<HTMLElement>('ov-next-golden').textContent = `${latestSolar.nextGoldenLabel} ${latestSolar.nextGoldenCountdown}`;

  // Drawer solar mirrors
  $<HTMLElement>('dr-solar-phase').textContent = position.phase;
  $<HTMLElement>('dr-solar-elev').textContent = `${position.elevationDeg}°`;
  $<HTMLElement>('dr-solar-az').textContent = `${position.azimuthDeg}° ${position.compass}`;
  $<HTMLElement>('dr-shadow').textContent = position.shadowRatio ? `${position.shadowRatio}×` : '--';
  $<HTMLElement>('dr-sunrise').textContent = formatLocalTime(latestSolar.sunrise);
  $<HTMLElement>('dr-sunset').textContent = formatLocalTime(latestSolar.sunset);
}

function renderMetar(): void {
  const topCat = $<HTMLSpanElement>('metar-topbar-cat');
  const topWind = $<HTMLSpanElement>('metar-topbar-wind');
  const ovCat = $<HTMLSpanElement>('ov-metar-cat');
  const ovWind = $<HTMLDivElement>('ov-metar-wind');
  const ovAdv = $<HTMLSpanElement>('ov-metar-advisory');
  const ovRaw = $<HTMLSpanElement>('ov-metar-raw');
  const ovVis = $<HTMLElement>('ov-metar-vis');
  const ovCeil = $<HTMLElement>('ov-metar-ceil');
  const ovTemp = $<HTMLElement>('ov-metar-temp');
  const ovAltim = $<HTMLElement>('ov-metar-altim');
  const drAdv = $<HTMLParagraphElement>('dr-metar-advisory');
  const drRaw = $<HTMLElement>('dr-metar-raw');

  if (!metarData || !metarData.ok) {
    topCat.textContent = 'READY';
    topWind.textContent = 'CF Edge';
    ovCat.textContent = 'EDGE API';
    ovCat.dataset.tone = 'amber';
    ovWind.textContent = 'KLFT Ready';
    ovAdv.textContent = metarData?.error ?? 'Live METAR runs on Cloudflare Pages (/api/metar)';
    ovRaw.textContent = 'Run `npm run cf:dev` or deploy to Cloudflare Pages for live KLFT METAR';
    ovVis.textContent = '--';
    ovCeil.textContent = '--';
    ovTemp.textContent = '--';
    ovAltim.textContent = '--';
    drAdv.textContent = ovAdv.textContent;
    drRaw.textContent = ovRaw.textContent;
    return;
  }

  const cat = metarData.flightCategory ?? 'VFR';
  const windDisplay = `${metarData.windMph ?? 0}${metarData.gustMph ? ` G${metarData.gustMph}` : ''} mph`;
  topCat.textContent = cat;
  topWind.textContent = windDisplay;

  ovCat.textContent = cat;
  ovCat.dataset.tone = cat === 'VFR' ? 'emerald' : cat === 'MVFR' ? 'amber' : 'rose';
  ovWind.textContent = `${metarData.windDir ?? 'VRB'}° @ ${windDisplay}`;
  ovAdv.textContent = metarData.uasAdvisory ?? 'Part 107 Flight Telemetry Active';
  ovRaw.textContent = metarData.raw || 'KLFT Observation';
  ovVis.textContent = `${metarData.visibilitySm ?? '10+'} SM`;
  ovCeil.textContent = metarData.ceilingFt ? `${metarData.ceilingFt} ft ${metarData.ceilingCover}` : metarData.ceilingCover ?? 'CLR';
  ovTemp.textContent = metarData.tempF !== null && metarData.tempF !== undefined ? `${metarData.tempF}°F` : '--';
  ovAltim.textContent = metarData.altimInHg ? `${metarData.altimInHg} inHg` : '--';

  drAdv.textContent = `${cat} · ${ovWind.textContent} — ${ovAdv.textContent}`;
  drRaw.textContent = metarData.raw || '--';
}

function renderChecklistAndNotes(): void {
  const doneCount = state.checklist.filter((c) => c.done).length;
  $<HTMLSpanElement>('checklist-badge').textContent = `${doneCount}/${state.checklist.length}`;

  const renderListInto = (ul: HTMLUListElement, allowDelete: boolean) => {
    ul.innerHTML = '';
    for (const item of state.checklist) {
      const li = document.createElement('li');
      li.className = `checklist-item${item.done ? ' is-done' : ''}`;
      li.innerHTML = `
        <label>
          <input type="checkbox" ${item.done ? 'checked' : ''} />
          <span>${escapeHtml(item.label)}</span>
        </label>
        <span class="cat-tag">${item.category}</span>
        ${allowDelete ? '<button type="button" class="checklist-del" aria-label="Remove item">✕</button>' : ''}
      `;
      li.querySelector('input')?.addEventListener('change', (e) => {
        item.done = (e.target as HTMLInputElement).checked;
        saveState(state);
        renderChecklistAndNotes();
      });
      li.querySelector('.checklist-del')?.addEventListener('click', () => {
        state.checklist = state.checklist.filter((c) => c.id !== item.id);
        saveState(state);
        renderChecklistAndNotes();
      });
      ul.appendChild(li);
    }
  };

  renderListInto($<HTMLUListElement>('overview-checklist'), true);
  renderListInto($<HTMLUListElement>('drawer-checklist'), false);

  const ovNotes = $<HTMLTextAreaElement>('overview-notes');
  const drNotes = $<HTMLTextAreaElement>('drawer-notes');
  if (ovNotes.value !== state.missionNotes) ovNotes.value = state.missionNotes;
  if (drNotes.value !== state.missionNotes) drNotes.value = state.missionNotes;
}

function renderAll(): void {
  renderShellAndNav();
  renderOverviewModules();
  renderStage();
  renderClockAndSolar();
  renderMetar();
  renderChecklistAndNotes();
}

// ============================================================================
// TELEMETRY & WEATHER POLLING
// ============================================================================

async function refreshLiveData(announce = false): Promise<void> {
  const [tele, metar] = await Promise.all([fetchTelemetry(), fetchMetar('KLFT')]);
  for (const svc of tele.services) {
    telemetryMap[svc.id] = svc;
  }
  metarData = metar;

  const ts = new Date(tele.checkedAt);
  $<HTMLSpanElement>('telemetry-timestamp').textContent =
    tele.source === 'cloudflare-pages-fn'
      ? `Edge telemetry verified at ${formatLocalTime(ts)}`
      : `Local preview mode · Edge telemetry activates on Cloudflare Pages`;

  renderAll();
  if (announce) showToast('Telemetry & KLFT METAR refreshed');
}

// ============================================================================
// COMMAND PALETTE (Ctrl+K)
// ============================================================================

function getCommandActions(): CommandAction[] {
  const actions: CommandAction[] = [
    {
      id: 'nav-overview',
      title: 'Go to Command Deck Overview',
      subtitle: 'Telemetry, Solar Ephemeris, KLFT METAR & Launch Cards',
      shortcut: '0',
      run: () => setView('overview', true),
    },
    ...MODULE_LIST.map((mod) => ({
      id: `nav-${mod.id}`,
      title: `Open ${mod.name}`,
      subtitle: `${mod.projectFolder} · ${getActiveModuleUrl(state, mod.id)}`,
      shortcut: mod.shortcut,
      run: () => setView(mod.id, true),
    })),
    {
      id: 'preset-pitch',
      title: 'Split View: Commercial Pitch Prep',
      subtitle: 'SkyFrame (left) + Acadiana Market Intel (right)',
      shortcut: 'S',
      run: () => launchPreset('pitch'),
    },
    {
      id: 'preset-flight',
      title: 'Pre-Flight Mission Brief',
      subtitle: 'Open AEROGRID // CBP + Field Ops Solar & KLFT Weather',
      run: () => launchPreset('flight'),
    },
    ...MODULE_LIST.map((mod) => ({
      id: `pop-${mod.id}`,
      title: `Pop Out ${mod.name} in New Window`,
      subtitle: getActiveModuleUrl(state, mod.id),
      run: () => openPopupWindow(mod.id),
    })),
    {
      id: 'open-sources',
      title: 'Configure Hosted vs. Local Project Endpoints',
      subtitle: 'Switch between production URLs and localhost dev folders',
      run: () => openSourcesModal(),
    },
    {
      id: 'refresh-tele',
      title: 'Refresh Live Telemetry & KLFT Weather',
      subtitle: 'Re-probe all 3 sites and fetch latest METAR',
      run: () => {
        void refreshLiveData(true);
      },
    },
    {
      id: 'toggle-rail',
      title: state.railCollapsed ? 'Expand Navigation Rail' : 'Collapse Navigation Rail',
      subtitle: 'Maximize viewport width for embedded applications',
      shortcut: 'B',
      run: () => {
        state.railCollapsed = !state.railCollapsed;
        persistAndRender();
      },
    },
  ];

  return actions;
}

function renderCommandList(query: string): CommandAction[] {
  const list = $<HTMLUListElement>('command-list');
  const q = query.trim().toLowerCase();
  const filtered = getCommandActions().filter(
    (a) => !q || a.title.toLowerCase().includes(q) || a.subtitle.toLowerCase().includes(q)
  );
  if (cmdSelectedIndex >= filtered.length) cmdSelectedIndex = 0;

  list.innerHTML = '';
  filtered.forEach((action, idx) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cmd-option${idx === cmdSelectedIndex ? ' is-selected' : ''}`;
    btn.innerHTML = `
      <span>
        <span class="cmd-option-title">${escapeHtml(action.title)}</span>
        <span class="cmd-option-sub">${escapeHtml(action.subtitle)}</span>
      </span>
      ${action.shortcut ? `<kbd>${action.shortcut}</kbd>` : ''}
    `;
    btn.addEventListener('click', () => {
      $<HTMLDialogElement>('command-dialog').close();
      action.run();
    });
    li.appendChild(btn);
    list.appendChild(li);
  });

  return filtered;
}

function openCommandPalette(): void {
  const dialog = $<HTMLDialogElement>('command-dialog');
  const input = $<HTMLInputElement>('command-search');
  input.value = '';
  cmdSelectedIndex = 0;
  renderCommandList('');
  if (!dialog.open) dialog.showModal();
  input.focus();
}

// ============================================================================
// SOURCES / ENDPOINTS MODAL (Hosted vs Local Project Folders)
// ============================================================================

function renderSourcesForm(): void {
  const container = $<HTMLDivElement>('sources-form-list');
  container.innerHTML = '';

  for (const mod of MODULE_LIST) {
    const src = state.sources[mod.id];
    const item = document.createElement('div');
    item.className = 'source-item';
    item.dataset.moduleId = mod.id;
    item.innerHTML = `
      <div class="source-item-head">
        <div>
          <strong>${mod.code} · ${mod.name}</strong>
          <span class="module-folder"> (${mod.projectFolder})</span>
        </div>
        <select class="pane-select" data-field="mode" aria-label="${mod.name} source mode">
          <option value="hosted" ${src.mode === 'hosted' ? 'selected' : ''}>Hosted Production</option>
          <option value="local" ${src.mode === 'local' ? 'selected' : ''}>Local Project Folder</option>
        </select>
      </div>
      <div class="source-fields">
        <label class="field-label">
          Hosted Production URL
          <input type="url" class="field-input" data-field="hostedUrl" value="${escapeHtml(src.hostedUrl)}" />
        </label>
        <label class="field-label">
          Local Dev Server URL
          <input type="url" class="field-input" data-field="localUrl" value="${escapeHtml(src.localUrl)}" />
        </label>
      </div>
      <div class="source-foot-row">
        <label>
          <input type="checkbox" data-field="forceEmbed" ${src.forceEmbed ? 'checked' : ''} />
          Force direct iframe embed (override X-Frame-Options console)
        </label>
        <button type="button" class="btn-ghost-sm" data-copy-cmd="${escapeHtml(mod.localStartHint)}">
          Copy local start cmd
        </button>
      </div>
    `;

    item.querySelector<HTMLButtonElement>('[data-copy-cmd]')?.addEventListener('click', (e) => {
      const cmd = (e.currentTarget as HTMLButtonElement).dataset.copyCmd || '';
      void copyText(cmd, `${mod.projectFolder} start command`);
    });

    container.appendChild(item);
  }

  $<HTMLElement>('aerogrid-headers-code').textContent = AEROGRID_HEADERS_SNIPPET;
}

function openSourcesModal(): void {
  renderSourcesForm();
  const dialog = $<HTMLDialogElement>('sources-dialog');
  if (!dialog.open) dialog.showModal();
}

function applySourcesFromModal(): void {
  const container = $<HTMLDivElement>('sources-form-list');
  container.querySelectorAll<HTMLElement>('.source-item').forEach((item) => {
    const id = item.dataset.moduleId as ModuleId;
    const mode = (item.querySelector<HTMLSelectElement>('[data-field="mode"]')?.value || 'hosted') as SourceMode;
    const hostedUrl = item.querySelector<HTMLInputElement>('[data-field="hostedUrl"]')?.value.trim() || MODULES[id].hostedUrl;
    const localUrl = item.querySelector<HTMLInputElement>('[data-field="localUrl"]')?.value.trim() || MODULES[id].defaultLocalUrl;
    const forceEmbed = Boolean(item.querySelector<HTMLInputElement>('[data-field="forceEmbed"]')?.checked);

    state.sources[id] = { mode, hostedUrl, localUrl, forceEmbed };
  });

  $<HTMLDialogElement>('sources-dialog').close();
  persistAndRender();
  showToast('Endpoint configuration updated');
}

// ============================================================================
// SPLIT HANDLE DRAG & KEYBOARD RESIZING
// ============================================================================

function initSplitter(): void {
  const handle = $<HTMLDivElement>('split-handle');
  const grid = $<HTMLDivElement>('workspace-grid');

  let dragging = false;

  handle.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('.split-swap-btn')) return;
    dragging = true;
    handle.classList.add('is-dragging');
    document.body.classList.add('is-resizing');
    handle.setPointerCapture(e.pointerId);
  });

  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const rect = grid.getBoundingClientRect();
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    state.splitRatio = Math.max(25, Math.min(75, Math.round(pct)));
    grid.style.setProperty('--split-left', `${state.splitRatio}%`);
    handle.setAttribute('aria-valuenow', String(state.splitRatio));
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('is-dragging');
    document.body.classList.remove('is-resizing');
    saveState(state);
  };

  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);

  handle.addEventListener('dblclick', () => {
    state.splitRatio = 50;
    grid.style.setProperty('--split-left', '50%');
    handle.setAttribute('aria-valuenow', '50');
    saveState(state);
  });

  handle.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      state.splitRatio = Math.max(25, state.splitRatio - 5);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      state.splitRatio = Math.min(75, state.splitRatio + 5);
    } else if (e.key === 'Home') {
      e.preventDefault();
      state.splitRatio = 50;
    } else {
      return;
    }
    grid.style.setProperty('--split-left', `${state.splitRatio}%`);
    handle.setAttribute('aria-valuenow', String(state.splitRatio));
    saveState(state);
  });
}

// ============================================================================
// PROGRESSIVE ENHANCEMENT FALLBACKS (modern-web-guidance)
// ============================================================================

function initDialogClosedByFallback(): void {
  if ('closedBy' in HTMLDialogElement.prototype) return;

  const isOutside = (e: PointerEvent, dialog: HTMLDialogElement): boolean => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e, dialog)) {
        dialog.close();
      }
    });
  }
}

// ============================================================================
// EVENT WIRING & BOOTSTRAP
// ============================================================================

function wireEvents(): void {
  // Navigation triggers
  document.querySelectorAll<HTMLElement>('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => {
      const target = el.dataset.nav as ViewId;
      setMobileRailOpen(false);
      setView(target, true);
    });
  });

  // Preset triggers
  document.querySelectorAll<HTMLElement>('[data-preset]').forEach((el) => {
    el.addEventListener('click', () => {
      const preset = el.dataset.preset as 'pitch' | 'flight';
      setMobileRailOpen(false);
      launchPreset(preset);
    });
  });

  // Rail toggle (slide-out drawer on tablet/mobile, collapsible rail on desktop)
  $<HTMLButtonElement>('btn-toggle-rail').addEventListener('click', () => {
    if (isCompactViewport()) {
      setMobileRailOpen(!mobileRailOpen);
    } else {
      state.railCollapsed = !state.railCollapsed;
      persistAndRender();
    }
  });

  $<HTMLButtonElement>('btn-close-rail').addEventListener('click', () => {
    setMobileRailOpen(false);
  });

  $<HTMLDivElement>('rail-backdrop').addEventListener('click', () => {
    setMobileRailOpen(false);
  });

  window.addEventListener('resize', () => {
    if (!isCompactViewport() && mobileRailOpen) {
      setMobileRailOpen(false);
    }
  });

  // Split toggle
  $<HTMLButtonElement>('btn-split-toggle').addEventListener('click', () => {
    if (state.activeView === 'split') {
      setView(state.splitLeft, true);
    } else {
      if (state.activeView !== 'overview') {
        state.splitLeft = state.activeView;
        if (state.splitRight === state.splitLeft) {
          state.splitRight = state.splitLeft === 'skyframe' ? 'market' : 'skyframe';
        }
      }
      setView('split', true);
    }
  });

  // Swap split panes
  $<HTMLButtonElement>('btn-swap-panes').addEventListener('click', () => {
    const tmp = state.splitLeft;
    state.splitLeft = state.splitRight;
    state.splitRight = tmp;
    persistAndRender();
  });

  // Pane module selectors
  $<HTMLSelectElement>('pane-left-select').addEventListener('change', (e) => {
    const chosen = (e.target as HTMLSelectElement).value as ModuleId;
    if (state.activeView === 'split') {
      if (chosen === state.splitRight) {
        state.splitRight = state.splitLeft;
      }
      state.splitLeft = chosen;
      persistAndRender();
    } else {
      setView(chosen, true);
    }
  });

  $<HTMLSelectElement>('pane-right-select').addEventListener('change', (e) => {
    const chosen = (e.target as HTMLSelectElement).value as ModuleId;
    if (chosen === state.splitLeft) {
      state.splitLeft = state.splitRight;
    }
    state.splitRight = chosen;
    persistAndRender();
  });

  // Pane reload & close
  $<HTMLButtonElement>('pane-left-reload').addEventListener('click', () => {
    const id = state.activeView === 'split' ? state.splitLeft : (state.activeView as ModuleId);
    if (id) {
      mountPane('pane-left', id, true);
      showToast(`Reloaded ${MODULES[id].shortName}`);
    }
  });

  $<HTMLButtonElement>('pane-right-reload').addEventListener('click', () => {
    mountPane('pane-right', state.splitRight, true);
    showToast(`Reloaded ${MODULES[state.splitRight].shortName}`);
  });

  $<HTMLButtonElement>('pane-right-close').addEventListener('click', () => {
    setView(state.splitLeft, true);
  });

  // Refresh telemetry button
  $<HTMLButtonElement>('btn-refresh-telemetry').addEventListener('click', () => {
    void refreshLiveData(true);
  });

  // Checklist add & reset
  $<HTMLFormElement>('overview-checklist-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $<HTMLInputElement>('overview-checklist-input');
    const text = input.value.trim();
    if (!text) return;
    state.checklist.push({
      id: `item_${Date.now()}`,
      label: text,
      category: 'COMMERCIAL',
      done: false,
    });
    input.value = '';
    saveState(state);
    renderChecklistAndNotes();
  });

  $<HTMLButtonElement>('btn-reset-checklist').addEventListener('click', () => {
    state.checklist = DEFAULT_CHECKLIST.map((item) => ({ ...item }));
    saveState(state);
    renderChecklistAndNotes();
    showToast('Mission checklist reset');
  });

  // Synchronized Notes (overview + drawer)
  const syncNotes = (val: string) => {
    state.missionNotes = val;
    saveState(state);
    const ov = $<HTMLTextAreaElement>('overview-notes');
    const dr = $<HTMLTextAreaElement>('drawer-notes');
    if (ov.value !== val) ov.value = val;
    if (dr.value !== val) dr.value = val;
    $<HTMLSpanElement>('notes-save-indicator').textContent = 'Saved';
  };

  $<HTMLTextAreaElement>('overview-notes').addEventListener('input', (e) => {
    syncNotes((e.target as HTMLTextAreaElement).value);
  });
  $<HTMLTextAreaElement>('drawer-notes').addEventListener('input', (e) => {
    syncNotes((e.target as HTMLTextAreaElement).value);
  });

  // Command Palette
  $<HTMLButtonElement>('btn-open-command').addEventListener('click', openCommandPalette);
  const cmdSearch = $<HTMLInputElement>('command-search');
  cmdSearch.addEventListener('input', () => {
    cmdSelectedIndex = 0;
    renderCommandList(cmdSearch.value);
  });
  cmdSearch.addEventListener('keydown', (e) => {
    const actions = renderCommandList(cmdSearch.value);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      cmdSelectedIndex = (cmdSelectedIndex + 1) % Math.max(1, actions.length);
      renderCommandList(cmdSearch.value);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      cmdSelectedIndex = (cmdSelectedIndex - 1 + Math.max(1, actions.length)) % Math.max(1, actions.length);
      renderCommandList(cmdSearch.value);
    } else if (e.key === 'Enter' && actions[cmdSelectedIndex]) {
      e.preventDefault();
      $<HTMLDialogElement>('command-dialog').close();
      actions[cmdSelectedIndex].run();
    }
  });

  // Sources Modal
  $<HTMLButtonElement>('btn-open-sources').addEventListener('click', openSourcesModal);
  $<HTMLButtonElement>('btn-rail-sources').addEventListener('click', () => {
    setMobileRailOpen(false);
    openSourcesModal();
  });

  // PWA Install Prompt
  const installBtn = $<HTMLButtonElement>('btn-install-pwa');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
    installBtn.hidden = false;
  });
  installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    await deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installBtn.hidden = true;
    setMobileRailOpen(false);
    if (outcome === 'accepted') {
      showToast('CBP Command Center installed');
    }
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installBtn.hidden = true;
  });
  $<HTMLButtonElement>('btn-save-sources').addEventListener('click', applySourcesFromModal);
  $<HTMLButtonElement>('btn-all-hosted').addEventListener('click', () => {
    document
      .querySelectorAll<HTMLSelectElement>('#sources-form-list [data-field="mode"]')
      .forEach((sel) => {
        sel.value = 'hosted';
      });
  });
  $<HTMLButtonElement>('btn-all-local').addEventListener('click', () => {
    document
      .querySelectorAll<HTMLSelectElement>('#sources-form-list [data-field="mode"]')
      .forEach((sel) => {
        sel.value = 'local';
      });
  });
  $<HTMLButtonElement>('btn-reset-sources').addEventListener('click', () => {
    state.sources = createDefaultState().sources;
    renderSourcesForm();
    showToast('Restored default endpoint settings');
  });
  $<HTMLButtonElement>('btn-copy-headers-modal').addEventListener('click', () => {
    void copyText(AEROGRID_HEADERS_SNIPPET, 'AeroGrid _headers snippet');
  });

  // Reset dialog returnValue on close (modern-web-guidance)
  for (const dlg of document.querySelectorAll<HTMLDialogElement>('dialog')) {
    dlg.addEventListener('close', () => {
      dlg.returnValue = '';
    });
  }

  // Global keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openCommandPalette();
      return;
    }

    const target = e.target as HTMLElement | null;
    const isTyping =
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable);

    if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

    const key = e.key.toLowerCase();
    if (key === 'escape' && mobileRailOpen) {
      setMobileRailOpen(false);
      return;
    }
    if (key === '0') setView('overview', true);
    else if (key === '1') setView('skyframe', true);
    else if (key === '2') setView('aerogrid', true);
    else if (key === '3') setView('market', true);
    else if (key === 's') $<HTMLButtonElement>('btn-split-toggle').click();
    else if (key === 'b') $<HTMLButtonElement>('btn-toggle-rail').click();
    else if (key === 'n') {
      const drawer = $<HTMLDialogElement>('ops-drawer');
      if (typeof drawer.togglePopover === 'function') {
        drawer.togglePopover();
      }
    }
  });

  // Browser back/forward route sync
  window.addEventListener('popstate', () => {
    const route = getRouteFromPath(window.location.pathname);
    if (route) {
      state.activeView = route;
      renderAll();
    }
  });
}

function bootstrap(): void {
  const initialRoute = getRouteFromPath(window.location.pathname);
  if (initialRoute && window.location.pathname !== '/') {
    state.activeView = initialRoute;
  }

  initDialogClosedByFallback();
  initSplitter();
  wireEvents();
  renderAll();
  void refreshLiveData(false);

  window.setInterval(renderClockAndSolar, 1000);
  window.setInterval(() => {
    void refreshLiveData(false);
  }, 180_000);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Service worker registration failed (e.g. unsupported context)
      });
    });
  }
}

bootstrap();
