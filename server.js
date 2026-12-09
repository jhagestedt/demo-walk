import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const initialFleet = [
  { model: 'EQS 450+', vin: 'W1KCG2DB1PA001001', soc: 82, range: 540, locked: true, cabin: 21, charging: 'idle' },
  { model: 'EQE 350 SUV', vin: 'W1KMM2EB4PA002002', soc: 47, range: 265, locked: true, cabin: 19, charging: 'charging' },
  { model: 'CLA Electric', vin: 'W1K5J4HB7SA003003', soc: 15, range: 78, locked: false, cabin: 24, charging: 'idle' },
  { model: 'G 580 EQ', vin: 'W1N4652001X004004', soc: 91, range: 410, locked: true, cabin: 18, charging: 'idle' },
];

const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/vehicle.svg': ['vehicle.svg', 'image/svg+xml'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let body = '';
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 16_384) throw Object.assign(new Error('Request body is too large'), { status: 413 });
    body += chunk;
  }
  if (!body.trim()) return {};
  let value;
  try { value = JSON.parse(body); }
  catch { throw Object.assign(new Error('Invalid JSON body'), { status: 400 }); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw Object.assign(new Error('Body must be a JSON object'), { status: 400 });
  }
  return value;
}

// Each server gets an isolated fleet; no external services or persistence required.
export function createServer() {
  const fleet = structuredClone(initialFleet);
  const logs = new Map(fleet.map(vehicle => [vehicle.vin, []]));
  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'");
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (pathname === '/api/health' && req.method === 'GET') {
        return json(res, 200, { status: 'ok', service: 'EQ Remote Services', mocked: true });
      }
      if (pathname === '/api/vehicles' && req.method === 'GET') return json(res, 200, fleet);
      const route = pathname.match(/^\/api\/vehicles\/([^/]+)\/(lock|charging|climate|events)$/);
      if (route) {
        const [, vin, action] = route;
        const vehicle = fleet.find(item => item.vin === vin);
        if (!vehicle) return json(res, 404, { error: 'Vehicle not found' });
        const method = action === 'events' ? 'GET' : 'POST';
        if (req.method !== method) {
          res.setHeader('Allow', method);
          return json(res, 405, { error: `Use ${method} for this endpoint` });
        }
        if (action === 'events') return json(res, 200, logs.get(vin));
        const body = await readBody(req);
        if (action === 'lock') {
          if ('locked' in body && typeof body.locked !== 'boolean') {
            return json(res, 400, { error: 'locked must be a boolean' });
          }
          vehicle.locked = body.locked ?? !vehicle.locked;
        } else if (action === 'climate') {
          if (typeof body.targetTemp !== 'number' || !Number.isFinite(body.targetTemp) || body.targetTemp < 16 || body.targetTemp > 28) {
            return json(res, 400, { error: 'targetTemp must be a number between 16 and 28°C (inclusive)' });
          }
          if (typeof body.departureTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.departureTime)) {
            return json(res, 400, { error: 'departureTime must be a valid time in HH:mm format' });
          }
          if (vehicle.soc < 20) {
            return json(res, 409, { error: 'Climate scheduling requires at least 20% battery charge for battery protection' });
          }
          vehicle.climate = { targetTemp: body.targetTemp, departureTime: body.departureTime };
        } else {
          if ('charging' in body && ![true, false, 'charging', 'idle'].includes(body.charging)) {
            return json(res, 400, { error: 'charging must be a boolean, "charging", or "idle"' });
          }
          vehicle.charging = 'charging' in body
            ? (body.charging === true || body.charging === 'charging' ? 'charging' : 'idle')
            : (vehicle.charging === 'charging' ? 'idle' : 'charging');
        }
        const event = {
          id: randomUUID(), vin, command: action, status: 'success',
          message: action === 'lock'
            ? (vehicle.locked ? 'Vehicle locked' : 'Vehicle unlocked')
            : action === 'climate'
              ? `Climate scheduled to ${vehicle.climate.targetTemp}°C for ${vehicle.climate.departureTime}`
              : (vehicle.charging === 'charging' ? 'Charging started' : 'Charging stopped'),
          ...(action === 'climate' && { targetTemp: body.targetTemp, departureTime: body.departureTime }),
          timestamp: new Date().toISOString(),
        };
        logs.get(vin).unshift(event);
        logs.get(vin).splice(100);
        return json(res, 200, { vehicle, event });
      }
      if (pathname === '/api/health' || pathname === '/api/vehicles') {
        res.setHeader('Allow', 'GET');
        return json(res, 405, { error: 'Use GET for this endpoint' });
      }
      const asset = assets[pathname];
      if (asset && (req.method === 'GET' || req.method === 'HEAD')) {
        const contents = await readFile(new URL(`./public/${asset[0]}`, import.meta.url));
        res.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-cache' });
        return res.end(req.method === 'HEAD' ? undefined : contents);
      }
      return json(res, 404, { error: 'Not found' });
    } catch (error) {
      if (!res.headersSent) json(res, error.status || 500, { error: error.status ? error.message : 'Internal server error' });
      else res.end();
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const server = createServer();
  server.listen(port, '0.0.0.0', () => console.log(`EQ Remote Services ready at http://localhost:${port} (mock mode)`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
}
