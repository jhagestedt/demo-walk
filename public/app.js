const icons = {
  fleet: '<path d="m3 12 2-6h14l2 6v6h-3v-3H6v3H3z"/><path d="M3 12h18M6 9h12M6 13h2m8 0h2"/>',
  battery: '<rect x="2" y="7" width="18" height="10" rx="2"/><path d="M22 10v4M5 10v4m4-4v4m4-4v4"/>',
  bolt: '<path d="m13 2-8 12h7l-1 8 8-12h-7z"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z"/><path d="m8 12 3 3 5-6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  unlock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.5-2M12 14v3"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  range: '<path d="m5 20 3-16m8 0 3 16M12 5v3m0 4v3m0 4v1"/>',
  climate: '<path d="M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0Z"/><path d="M12 9v9m6-11h2m-2 4h2"/>',
  history: '<path d="M3 10a9 9 0 1 1 0 5M3 4v6h6m3-3v5l3 2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.fleet}</svg>`;
document.querySelectorAll('[data-icon]').forEach(element => { element.innerHTML = icon(element.dataset.icon); });
const $ = selector => document.querySelector(selector);
const state = { vehicles: [], selected: null, events: [], pending: new Set(), connected: false, unit: 'C', climateDrafts: new Map() };
let refreshing = false;
let toastTimer;
let logSignature = '';
const escape = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const displayTemp = celsius => state.unit === 'F' ? Math.round(celsius * 9 / 5 + 32) : celsius;
function climateDraft(vehicle) {
  if (!state.climateDrafts.has(vehicle.vin)) {
    state.climateDrafts.set(vehicle.vin, { targetTemp: displayTemp(vehicle.climate?.targetTemp ?? 22), departureTime: vehicle.climate?.departureTime ?? '07:30' });
  }
  return state.climateDrafts.get(vehicle.vin);
}

async function api(path, options) {
  const response = await fetch(path, { ...options, signal: AbortSignal.timeout(8000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Unable to reach the vehicle');
  return data;
}

function notify(message, error = false) {
  clearTimeout(toastTimer);
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.toggle('error', error);
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4500);
}

function updateConnection(connected) {
  state.connected = connected;
  $('.connection').classList.toggle('offline', !connected);
  $('#connection-label').textContent = connected ? 'Fleet connection active' : 'Fleet connection interrupted';
  $('#last-sync').textContent = connected ? `Last synced ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Retrying automatically · Data may be stale';
  $('.summary-note').textContent = connected ? 'All systems online' : 'Connection interrupted';
}

function renderFleet() {
  $('#total-count').innerHTML = `${state.vehicles.length} <small>vehicles</small>`;
  $('#average-soc').innerHTML = `${Math.round(state.vehicles.reduce((sum, vehicle) => sum + vehicle.soc, 0) / state.vehicles.length)}<small>%</small>`;
  const charging = state.vehicles.filter(vehicle => vehicle.charging === 'charging').length;
  $('#charging-count').innerHTML = `${charging} <small>${charging === 1 ? 'vehicle' : 'vehicles'}</small>`;
  $('#fleet-list').innerHTML = state.vehicles.map(vehicle => {
    const isCharging = vehicle.charging === 'charging';
    const low = vehicle.soc < 20;
    return `<button class="fleet-vehicle ${state.selected === vehicle.vin ? 'selected' : ''}" data-vin="${escape(vehicle.vin)}" aria-pressed="${state.selected === vehicle.vin}" aria-label="Select ${escape(vehicle.model)}">
      <span class="fleet-row"><span class="fleet-model">${escape(vehicle.model)}</span><span class="fleet-status ${isCharging ? 'charging' : low ? 'low' : ''}"><i></i>${isCharging ? 'CHARGING' : low ? 'LOW BATTERY' : 'READY'}</span></span>
      <span class="fleet-vin">${escape(vehicle.vin)}</span>
      <span class="fleet-bottom"><span class="fleet-metrics ${low ? 'low' : ''}">${icon('battery')}<span>${vehicle.soc}%</span><span class="sep">/</span><span class="range">${vehicle.range} km</span></span><span class="selection-arrow">${icon('arrow')}</span></span>
    </button>`;
  }).join('');
}

function renderDetail() {
  const vehicle = state.vehicles.find(item => item.vin === state.selected);
  if (!vehicle) return;
  const charging = vehicle.charging === 'charging';
  const busy = state.pending.has(vehicle.vin);
  const disabled = busy || !state.connected;
  const draft = climateDraft(vehicle);
  const minimum = state.unit === 'C' ? 16 : 61;
  const maximum = state.unit === 'C' ? 28 : 82;
  const category = { 'EQS 450+': 'THE ALL-ELECTRIC LUXURY SALOON', 'EQE 350 SUV': 'THE ALL-ELECTRIC BUSINESS SUV', 'CLA Electric': 'THE NEXT GENERATION OF ELECTRIC', 'G 580 EQ': 'THE ALL-ELECTRIC OFF-ROAD ICON' }[vehicle.model];
  $('#vehicle-detail').setAttribute('aria-busy', String(busy));
  $('#vehicle-detail').innerHTML = `
    <div class="vehicle-card-heading"><div><div class="vehicle-category">${category}</div><h2>${escape(vehicle.model)}</h2><p class="detail-vin">VIN ${escape(vehicle.vin)}</p></div><span class="online-badge"><i></i>${state.connected ? 'CONNECTED' : 'OFFLINE'}</span></div>
    <div class="vehicle-visual"><img src="/vehicle.svg" alt="Silver electric vehicle illustration"><span class="visual-caption">CONCEPT ILLUSTRATION</span></div>
    <div class="vehicle-metrics">
      <div class="metric ${vehicle.soc < 20 ? 'low' : ''}"><div class="metric-label">${icon('battery')} State of charge</div><div class="metric-value">${vehicle.soc}<small>%</small></div><progress class="battery-progress" value="${vehicle.soc}" max="100" aria-label="Battery charge">${vehicle.soc}%</progress></div>
      <div class="metric"><div class="metric-label">${icon('range')} Estimated range</div><div class="metric-value">${vehicle.range}<small>km</small></div><div class="metric-note">Ready for your next journey</div></div>
      <div class="metric"><div class="metric-label">${icon('climate')} Cabin temperature</div><div class="metric-value">${displayTemp(vehicle.cabin)}<small>°${state.unit}</small></div><div class="metric-note">Interior comfort</div></div>
    </div>
    <div class="remote-controls"><div class="controls-title">REMOTE CONTROLS</div><div class="control-buttons">
      <button class="control-button" data-action="lock" ${disabled ? 'disabled' : ''}>${icon(vehicle.locked ? 'unlock' : 'lock')}<span>${vehicle.locked ? 'Unlock vehicle' : 'Lock vehicle'}<small>Currently ${vehicle.locked ? 'locked' : 'unlocked'}</small></span>${icon('arrow').replace('<svg ', '<svg class="button-arrow" ')}</button>
      <button class="control-button primary" data-action="charging" ${disabled ? 'disabled' : ''}>${icon('bolt')}<span>${charging ? 'Stop charging' : 'Start charging'}<small>${charging ? 'Charging in progress' : 'Charging is idle'}</small></span>${icon('arrow').replace('<svg ', '<svg class="button-arrow" ')}</button>
    </div></div>
    <form id="climate-form" class="climate-card">
      <h3>${icon('climate')} Pre-Entry Climate</h3>
      <p>Prepare your cabin for your next departure.</p>
      <div class="climate-fields">
        <div><label for="climate-temp">Target temperature <output id="climate-temp-value" for="climate-temp">${draft.targetTemp}°${state.unit}</output></label>
          <input id="climate-temp" name="targetTemp" type="range" min="${minimum}" max="${maximum}" step="1" value="${draft.targetTemp}" ${disabled ? 'disabled' : ''}>
          <div class="slider-limits"><span>${minimum}°${state.unit}</span><span>${maximum}°${state.unit}</span></div>
        </div>
        <div><label for="departure-time">Departure time</label><input id="departure-time" name="departureTime" type="time" value="${escape(draft.departureTime)}" required ${disabled ? 'disabled' : ''}></div>
      </div>
      ${vehicle.soc < 20 ? '<p class="climate-warning">Battery protection: at least 20% charge is required.</p>' : ''}
      ${vehicle.climate ? `<p class="climate-schedule">Active schedule: ${displayTemp(vehicle.climate.targetTemp)}°${state.unit} at ${escape(vehicle.climate.departureTime)}</p>` : ''}
      <button type="submit" class="control-button primary" ${disabled ? 'disabled' : ''}>${icon('climate')}<span>Schedule Climate</span></button>
    </form>`;
}

function renderEvents() {
  const signature = `${state.selected}:${state.events.map(event => event.id).join(',')}`;
  if (signature === logSignature) return;
  logSignature = signature;
  $('#event-log').innerHTML = state.events.length ? state.events.map(event => `<div class="event-row"><span class="event-command">${icon(event.command === 'lock' ? (event.message === 'Vehicle locked' ? 'lock' : 'unlock') : event.command === 'climate' ? 'climate' : 'bolt')}${escape(event.message)}</span><span class="event-status">${icon('check')}Success</span><time class="event-time" datetime="${escape(event.timestamp)}" title="${escape(new Date(event.timestamp).toLocaleString())}">${escape(new Date(event.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }))}</time></div>`).join('') : '<div class="empty-log">No commands yet. Your next action will appear here.</div>';
}

async function selectVehicle(vin) {
  state.selected = vin;
  state.events = [];
  renderFleet();
  renderDetail();
  renderEvents();
  try {
    const events = await api(`/api/vehicles/${vin}/events`);
    if (state.selected !== vin) return;
    state.events = events;
    renderEvents();
  } catch {
    if (state.selected === vin) $('#event-log').innerHTML = '<div class="empty-log">Activity unavailable. Reconnecting automatically…</div>';
    logSignature = '';
  }
}

async function refresh() {
  if (refreshing || state.pending.size) return;
  refreshing = true;
  try {
    state.vehicles = await api('/api/vehicles');
    if (!state.selected) state.selected = state.vehicles[0].vin;
    const wasConnected = state.connected;
    updateConnection(true);
    // Avoid replacing focused controls on every background poll.
    const snapshot = JSON.stringify(state.vehicles);
    if (snapshot !== refresh.snapshot || !wasConnected) {
      refresh.snapshot = snapshot;
      renderFleet();
      renderDetail();
    }
    const vin = state.selected;
    const events = await api(`/api/vehicles/${vin}/events`);
    if (state.selected === vin) { state.events = events; renderEvents(); }
  } catch {
    updateConnection(false);
    if (state.vehicles.length) renderDetail();
    else {
      $('#fleet-list').innerHTML = '<div class="loading-state">Unable to connect to your fleet.<button class="retry-button" id="retry">Try again</button></div>';
      $('#vehicle-detail').innerHTML = '<div class="loading-state">Vehicle data is unavailable. Check the server connection and try again.</div>';
      $('#vehicle-detail').setAttribute('aria-busy', 'false');
    }
  } finally { refreshing = false; }
}

$('#fleet-list').addEventListener('click', event => {
  const button = event.target.closest('[data-vin]');
  if (button) selectVehicle(button.dataset.vin);
  if (event.target.closest('#retry')) refresh();
});

$('#temperature-units').addEventListener('click', event => {
  const button = event.target.closest('[data-unit]');
  if (!button || button.dataset.unit === state.unit) return;
  const unit = button.dataset.unit;
  for (const draft of state.climateDrafts.values()) {
    draft.targetTemp = unit === 'F'
      ? Math.max(61, Math.min(82, Math.round(draft.targetTemp * 9 / 5 + 32)))
      : Math.max(16, Math.min(28, Math.round((draft.targetTemp - 32) * 5 / 9)));
  }
  state.unit = unit;
  $('#temperature-units').querySelectorAll('[data-unit]').forEach(item => item.setAttribute('aria-pressed', String(item.dataset.unit === unit)));
  renderDetail();
});

$('#vehicle-detail').addEventListener('input', event => {
  const vehicle = state.vehicles.find(item => item.vin === state.selected);
  if (!vehicle) return;
  const draft = climateDraft(vehicle);
  if (event.target.id === 'climate-temp') {
    draft.targetTemp = Number(event.target.value);
    $('#climate-temp-value').textContent = `${draft.targetTemp}°${state.unit}`;
  } else if (event.target.id === 'departure-time') draft.departureTime = event.target.value;
});

$('#vehicle-detail').addEventListener('submit', event => {
  if (event.target.id !== 'climate-form') return;
  event.preventDefault();
  sendCommand('climate', { targetTemp: Number($('#climate-temp').value), departureTime: $('#departure-time').value });
});

$('#vehicle-detail').addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (button) sendCommand(button.dataset.action);
});

async function sendCommand(action, climateBody) {
  const vin = state.selected;
  if (state.pending.has(vin) || !state.connected) return;
  const vehicle = state.vehicles.find(item => item.vin === vin);
  state.pending.add(vin);
  renderDetail();
  try {
    const body = action === 'climate' ? climateBody : action === 'lock' ? { locked: !vehicle.locked } : { charging: vehicle.charging !== 'charging' };
    const result = await api(`/api/vehicles/${vin}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    state.vehicles = state.vehicles.map(item => item.vin === vin ? result.vehicle : item);
    if (state.selected === vin) {
      state.events = [result.event, ...state.events.filter(item => item.id !== result.event.id)].slice(0, 100);
      renderEvents();
    }
    notify(`${result.event.message} · ${result.vehicle.model}`);
    renderFleet();
  } catch (error) {
    notify(`Command not confirmed: ${error.message}. Check live status before retrying.`, true);
  } finally {
    state.pending.delete(vin);
    renderDetail();
    if (state.selected === vin) $('#vehicle-detail').querySelector(action === 'climate' ? '#climate-form button' : `[data-action="${action}"]`)?.focus({ preventScroll: true });
    refresh.snapshot = '';
  }
}

refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
