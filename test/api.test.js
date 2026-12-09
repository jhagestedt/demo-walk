import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.js';

const vin = 'W1KCG2DB1PA001001';
async function setup(t) {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  return async (path, body, method = body === undefined ? 'GET' : 'POST') => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
    return { status: response.status, data: await response.json(), headers: response.headers };
  };
}

test('health identifies a healthy mocked service', async t => {
  const request = await setup(t);
  const result = await request('/api/health');
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, { status: 'ok', service: 'EQ Remote Services', mocked: true });
  assert.equal(result.headers.get('cache-control'), 'no-store');
});

test('fleet contains the four specified vehicles and initial telemetry', async t => {
  const request = await setup(t);
  const { status, data } = await request('/api/vehicles');
  assert.equal(status, 200);
  assert.deepEqual(data, [
    { model: 'EQS 450+', vin, soc: 82, range: 540, locked: true, cabin: 21, charging: 'idle' },
    { model: 'EQE 350 SUV', vin: 'W1KMM2EB4PA002002', soc: 47, range: 265, locked: true, cabin: 19, charging: 'charging' },
    { model: 'CLA Electric', vin: 'W1K5J4HB7SA003003', soc: 15, range: 78, locked: false, cabin: 24, charging: 'idle' },
    { model: 'G 580 EQ', vin: 'W1N4652001X004004', soc: 91, range: 410, locked: true, cabin: 18, charging: 'idle' },
  ]);
});

test('lock toggles, supports explicit state, and persists in fleet', async t => {
  const request = await setup(t);
  const path = `/api/vehicles/${vin}/lock`;
  assert.equal((await request(path, '')).data.vehicle.locked, false);
  assert.equal((await request(path, {})).data.vehicle.locked, true);
  assert.equal((await request(path, { locked: false })).data.vehicle.locked, false);
  assert.equal((await request(path, { locked: false })).data.vehicle.locked, false);
  assert.equal((await request('/api/vehicles')).data[0].locked, false);
});

test('charging toggles and accepts boolean or string states', async t => {
  const request = await setup(t);
  const path = `/api/vehicles/${vin}/charging`;
  assert.equal((await request(path, {})).data.vehicle.charging, 'charging');
  assert.equal((await request(path, {})).data.vehicle.charging, 'idle');
  assert.equal((await request(path, { charging: true })).data.vehicle.charging, 'charging');
  assert.equal((await request(path, { charging: false })).data.vehicle.charging, 'idle');
  assert.equal((await request(path, { charging: 'charging' })).data.vehicle.charging, 'charging');
  assert.equal((await request(path, { charging: 'idle' })).data.vehicle.charging, 'idle');
});

test('valid 22°C climate request stores the active schedule and an audit entry', async t => {
  const request = await setup(t);
  const schedule = { targetTemp: 22, departureTime: '07:30' };
  const { status, data } = await request(`/api/vehicles/${vin}/climate`, schedule);
  assert.equal(status, 200);
  assert.deepEqual(data.vehicle.climate, schedule);
  assert.equal(data.vehicle.cabin, 21);
  assert.equal(data.event.command, 'climate');
  assert.equal(data.event.status, 'success');
  assert.equal(data.event.vin, vin);
  assert.equal(data.event.targetTemp, 22);
  assert.equal(data.event.departureTime, '07:30');
  assert.match(data.event.message, /22°C.*07:30/);
  assert.ok(Number.isFinite(Date.parse(data.event.timestamp)));
  assert.deepEqual((await request('/api/vehicles')).data[0].climate, schedule);
  assert.deepEqual((await request(`/api/vehicles/${vin}/events`)).data, [data.event]);
  const replacement = { targetTemp: 24, departureTime: '08:15' };
  const next = await request(`/api/vehicles/${vin}/climate`, replacement);
  assert.deepEqual(next.data.vehicle.climate, replacement);
  assert.notEqual(next.data.event.id, data.event.id);
  assert.deepEqual((await request(`/api/vehicles/${vin}/events`)).data, [next.data.event, data.event]);
});

test('climate rejects out-of-range and nonnumeric temperatures without mutation', async t => {
  const request = await setup(t);
  for (const targetTemp of [15, 29, 61, 82, '22', null, true]) {
    const result = await request(`/api/vehicles/${vin}/climate`, { targetTemp, departureTime: '07:30' });
    assert.equal(result.status, 400);
    assert.match(result.data.error, /targetTemp.*number.*16.*28/);
  }
  assert.equal((await request(`/api/vehicles/${vin}/climate`, { departureTime: '07:30' })).status, 400);
  assert.equal((await request('/api/vehicles')).data[0].climate, undefined);
  assert.deepEqual((await request(`/api/vehicles/${vin}/events`)).data, []);
});

test('climate accepts both inclusive temperature boundaries', async t => {
  const request = await setup(t);
  for (const targetTemp of [16, 28]) {
    assert.equal((await request(`/api/vehicles/${vin}/climate`, { targetTemp, departureTime: '07:30' })).status, 200);
  }
});

test('climate rejects invalid departure times without mutation', async t => {
  const request = await setup(t);
  for (const departureTime of [undefined, null, 730, '', '7:30', '24:00', '07:60']) {
    const result = await request(`/api/vehicles/${vin}/climate`, { targetTemp: 22, departureTime });
    assert.equal(result.status, 400);
    assert.match(result.data.error, /departureTime.*HH:mm/);
  }
  assert.equal((await request('/api/vehicles')).data[0].climate, undefined);
  assert.deepEqual((await request(`/api/vehicles/${vin}/events`)).data, []);
});

test('CLA Electric below 20% SoC rejects climate scheduling for battery protection', async t => {
  const request = await setup(t);
  const claVin = 'W1K5J4HB7SA003003';
  const before = (await request('/api/vehicles')).data.find(vehicle => vehicle.vin === claVin);
  assert.equal(before.soc, 15);
  const result = await request(`/api/vehicles/${claVin}/climate`, { targetTemp: 22, departureTime: '07:30' });
  assert.equal(result.status, 409);
  assert.match(result.data.error, /20%.*battery.*protection/);
  assert.deepEqual((await request('/api/vehicles')).data.find(vehicle => vehicle.vin === claVin), before);
  assert.deepEqual((await request(`/api/vehicles/${claVin}/events`)).data, []);
});

test('audit events are newest first, timestamped, unique, and vehicle-specific', async t => {
  const request = await setup(t);
  const path = `/api/vehicles/${vin}`;
  assert.deepEqual((await request(`${path}/events`)).data, []);
  const first = (await request(`${path}/lock`, {})).data.event;
  const second = (await request(`${path}/charging`, {})).data.event;
  const { data } = await request(`${path}/events`);
  assert.deepEqual(data, [second, first]);
  assert.equal(first.message, 'Vehicle unlocked');
  assert.equal(second.message, 'Charging started');
  assert.equal(first.status, 'success');
  assert.equal(first.vin, vin);
  assert.ok(Number.isFinite(Date.parse(first.timestamp)));
  assert.notEqual(first.id, second.id);
  assert.deepEqual((await request('/api/vehicles/W1KMM2EB4PA002002/events')).data, []);
  assert.equal((await request('/api/vehicles')).data[1].locked, true);
});

test('invalid commands and malformed bodies do not mutate state or create events', async t => {
  const request = await setup(t);
  for (const body of [{ locked: 'false' }, '{bad', 'null', '[]', '42']) {
    assert.equal((await request(`/api/vehicles/${vin}/lock`, body)).status, 400);
  }
  for (const charging of ['invalid', 0, null]) {
    assert.equal((await request(`/api/vehicles/${vin}/charging`, { charging })).status, 400);
  }
  assert.equal((await request(`/api/vehicles/${vin}/lock`, ' '.repeat(17000))).status, 413);
  assert.equal((await request('/api/vehicles')).data[0].locked, true);
  assert.deepEqual((await request(`/api/vehicles/${vin}/events`)).data, []);
});

test('unknown VINs/routes and incorrect HTTP methods have appropriate errors', async t => {
  const request = await setup(t);
  assert.equal((await request('/api/vehicles/unknown/lock', {})).status, 404);
  assert.equal((await request('/api/vehicles/unknown/events')).status, 404);
  assert.equal((await request('/api/vehicles/unknown/climate', {})).status, 404);
  assert.equal((await request('/api/unknown')).status, 404);
  assert.equal((await request(`/api/vehicles/${vin}/lock`)).status, 405);
  assert.equal((await request(`/api/vehicles/${vin}/climate`)).headers.get('allow'), 'POST');
  assert.equal((await request(`/api/vehicles/${vin}/events`, {})).status, 405);
  assert.equal((await request('/api/vehicles', {})).status, 405);
  assert.equal((await request('/api/health', {})).headers.get('allow'), 'GET');
});

test('audit log retains the most recent 100 commands', async t => {
  const request = await setup(t);
  let last;
  for (let i = 0; i < 105; i++) last = (await request(`/api/vehicles/${vin}/lock`, {})).data.event;
  const { data } = await request(`/api/vehicles/${vin}/events`);
  assert.equal(data.length, 100);
  assert.equal(data[0].id, last.id);
});

test('new server instances reset the fleet', async t => {
  const first = await setup(t);
  await first(`/api/vehicles/${vin}/lock`, { locked: false });
  const second = await setup(t);
  assert.equal((await second('/api/vehicles')).data[0].locked, true);
});

test('dashboard and its assets are served on the same port', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const [path, type] of [['/', 'text/html'], ['/styles.css', 'text/css'], ['/app.js', 'text/javascript'], ['/vehicle.svg', 'image/svg+xml']]) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-type').startsWith(type));
    assert.ok((await response.text()).length > 0);
  }
  assert.equal((await fetch(`${base}/`, { method: 'HEAD' })).status, 200);
  assert.equal((await fetch(`${base}/server.js`)).status, 404);
});
