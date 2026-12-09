# EQ Remote Services

A dependency-free Node.js mock backend and responsive charcoal/silver electric-vehicle dashboard. One server, one port, no build step or external assets.

## Run

Requires Node.js 20 or newer. No package installation needed.

```sh
npm test
npm run dev
```

Open **http://localhost:3000** in Preview. `npm start` runs without the development watcher. Optionally override the port with `PORT`.

## Mock API

| Method | Endpoint | Behavior |
| --- | --- | --- |
| GET | `/api/health` | Service health and mock indicator |
| GET | `/api/vehicles` | Four vehicles with `model`, `vin`, `soc` (%), `range` (km), `locked`, `cabin` (°C), and `charging` (`idle` / `charging`) |
| POST | `/api/vehicles/:vin/lock` | Toggle with an empty body or `{}`; set with `{"locked": true}` or `false` |
| POST | `/api/vehicles/:vin/charging` | Toggle with an empty body or `{}`; set with `{"charging": true}` / `false` or `"charging"` / `"idle"` |
| GET | `/api/vehicles/:vin/events` | Most recent 100 successful commands, newest first |

Commands return `{ vehicle, event }`. Audit entries include `id`, `vin`, `command`, `status`, `message`, and an ISO `timestamp`. Invalid bodies return 400, oversized bodies 413, unknown vehicles 404, and unsupported API methods 405.

The UI refreshes telemetry and the selected vehicle's audit log every five seconds, and updates immediately after commands. Includes low-battery indicators, connection/error states, keyboard-accessible controls, and mobile layouts.

**Demo only:** telemetry is simulated, commands complete immediately, and all state resets on server restart. No real vehicle connection, authentication, encryption layer, or persistence is implemented. Use HTTPS and proper authorization before adapting this for a real service.
