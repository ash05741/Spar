# SPAR — Backend

Express 5, Socket.IO, MongoDB (Mongoose), and LiveKit backend API for **SPAR** — a real-time, location-verified sparring matchmaking and live-streaming platform.

- **Live Backend (Render):** https://spar-yt1e.onrender.com
- **Live Frontend (Vercel):** https://spar-frontend-tawny.vercel.app

---

## Key Features

- **Unified JWT Authentication** — Signup & login with `bcryptjs` password hashing, Zod request validation, and 7-day JWTs verified on both REST routes and Socket.IO handshakes.
- **3-Role Identity & Mode Switching (`accountTag` + `activeMode`)** — Permanent identity (`USER` | `FIGHTER` | `WATCHER`) enforced server-side from MongoDB on every protected route and socket event, paired with dynamic `activeMode` transitions.
- **10 km Proximity GPS Radar** — Global in-memory `Map<userId, ActiveFighter>` with Haversine distance calculations (`getDistanceKm`), ~300–500 m privacy coordinate fuzzing (`fuzzCoordinates`), stale-socket disconnect protection (`socketId`), and per-target `io.to("user:...")` broadcasts.
- **Rapido-Style Watcher Auto-Dispatch** — Computes the exact midpoint between confirmed fighters, sorts online Watchers by Haversine distance (excluding both fighters), and sends private `watcher:dispatch_offer` events with a **25-second automatic rollover timer**.
- **Privacy-First Match Lifecycle** — Real names, verified face photos, and exact coordinates stay hidden until mutual match acceptance (or the assigned Watcher's private **Match Dossier**). Public endpoints strip all private fields.
- **4-Item Pre-Match Safety Gate** — Server blocks transitioning to `LIVE` until all 4 ticks (`fightersGenuine`, `identityVerified`, `noWeapons`, `soloConfirmed`) are confirmed by the assigned Watcher.
- **LiveKit WebRTC Streaming Tokens** — `POST /api/matches/:matchId/stream-token` issues `canPublish: true, canPublishData: true, canSubscribe: true` strictly to the assigned Watcher when `match.status === "LIVE"`, and subscribe-only tokens (`canPublish: false, canPublishData: false`) to viewers only once `match.stream.isLive === true`.
- **Security & CORS** — `helmet` (`crossOriginResourcePolicy: "cross-origin"`), `trust proxy` enabled for Render, shared normalized CORS allowlist for both Express and Socket.IO with `credentials: true`.

---

## Tech Stack

From [`package.json`](./package.json):

- **Runtime & Language:** Node.js, TypeScript `^7.1.2` (`NodeNext` / `ES2022`), `tsx` `^4.23.16`
- **HTTP Server & Security:** Express `^5.3.0`, `cors` `^2.8.6`, `helmet` `^9.0.0`, `dotenv` `^18.0.10`
- **Database:** MongoDB with Mongoose `^9.13.6`
- **Auth & Validation:** `jsonwebtoken` `^9.0.3`, `bcryptjs` `^3.0.3`, `zod` `^4.6.7`
- **Real-Time & Video:** `socket.io` `^4.8.4`, `livekit-server-sdk` `^2.21.0`

---

## Project Structure

```text
spar-backend/
├── package.json
├── tsconfig.json
└── src/
    ├── server.ts                         # HTTP server, Socket.IO init, MongoDB connect, 0.0.0.0 bind
    ├── app.ts                            # Helmet, shared CORS, JSON parser, /health, route mounts
    ├── config/
    │   ├── env.ts                        # dotenv loader, PORT/MONGO_URI/JWT_SECRET, allowedOrigins
    │   └── db.ts                         # Mongoose connectDB()
    ├── core/
    │   ├── geo/
    │   │   └── distance.ts               # Haversine getDistanceKm(lat1, lng1, lat2, lng2)
    │   └── privacy/
    │       └── fuzzer.ts                 # fuzzCoordinates() (~300–500 m privacy offset)
    ├── middleware/
    │   └── role.middleware.ts            # requireFighter & requireWatcher (DB-backed checks)
    ├── socket/
    │   └── socket.ts                     # Socket.IO server, shared CORS, JWT handshake, rooms
    └── modules/
        ├── auth/
        │   ├── auth.middleware.ts        # requireAuth Bearer JWT verifier
        │   ├── auth.routes.ts            # POST /signup, POST /login, GET /me
        │   └── auth.validation.ts        # Zod union schemas (USER vs FIGHTER)
        ├── users/
        │   ├── user.model.ts             # User schema (accountTag, activeMode, watcherApplication)
        │   └── user.routes.ts            # PATCH /mode, /watcher-application, /apply-watcher, /watcher-settings
        ├── leaderboard/
        │   └── leaderboard.routes.ts     # GET /:city & GET /:city/status (FIGHTER-only rankings)
        ├── radar/
        │   ├── radar.service.ts          # Global in-memory 10 km radar map & proximity queries
        │   └── radar.socket.ts           # radar:ping, radar:leave, disconnect broadcasts
        ├── matches/
        │   ├── match.model.ts            # Match schema (status, checklist, stream, locationPin, outcome)
        │   ├── match.routes.ts           # GET /live & POST /:matchId/stream-token (LiveKit)
        │   └── match.socket.ts           # match:challenge, accept, confirm, cancel
        └── watchers/
            ├── progression.service.ts    # XP, rank deltas, and watcherTier calculation
            ├── watcher.service.ts        # cityWatchers map, midpoint, 25s rollover dispatch queue
            └── watcher.socket.ts         # watcher:ping, toggle, leave, accept, decline, pin, start, stream, result
```

---

## Role & Mode Rules

| `accountTag` (permanent) | Allowed `activeMode` | Fighter Radar & Matches | Watcher Dispatch & Stream |
| --- | --- | --- | --- |
| **`USER`** | `USER` only | Blocked | Blocked |
| **`FIGHTER`** | `FIGHTER` \| `USER` | Allowed in `FIGHTER` mode | Blocked (can apply via `POST /api/users/apply-watcher` when `rank >= 5`) |
| **`WATCHER`** | `WATCHER` \| `FIGHTER` \| `USER` | Allowed in `FIGHTER` mode | Allowed in `WATCHER` mode (never dispatched to own fights) |

---

## Getting Started

### Prerequisites
- Node.js 18+ (tested on Node 22)
- MongoDB connection URI (Atlas or local)
- LiveKit project credentials (required for `POST /api/matches/:matchId/stream-token`)

### Installation

```bash
npm install
```

> **Windows PowerShell note:** If `npm.ps1` is blocked by execution policy, use `npm.cmd` instead (e.g., `npm.cmd install`, `npm.cmd run dev`).

### Environment Variables

Create a `.env` file in `spar-backend/`:

```env
PORT=5000
MONGO_URI=your_mongodb_connection_string
JWT_SECRET=your_strong_jwt_secret

# Comma-separated frontend origins allowed by Express & Socket.IO CORS
# (CLIENT_URL, FRONTEND_URL, and CORS_ORIGIN are all read and merged)
CLIENT_URL=http://localhost:5173

# LiveKit credentials (required for live streaming tokens)
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=your_livekit_api_key
LIVEKIT_API_SECRET=your_livekit_api_secret
```

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run dev server with auto-reload (`tsx watch src/server.ts`) |
| `npm run build` | Typecheck and compile TypeScript to `dist/` (`tsc`) |
| `npm start` | Start compiled production server (`node dist/server.js`) |

---

## REST API Reference

Protected routes require `Authorization: Bearer <token>`.

### Health
| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Returns `{ status: "ok", timestamp }` |

### Auth (`/api/auth`)
| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/auth/signup` | Public | Creates `USER` (email, password, callSign) or `FIGHTER` (adds realName, heightCm, weightKg, fightingStyle, city). Rejects `WATCHER` with `400`. |
| `POST` | `/api/auth/login` | Public | Verifies credentials and returns `{ token, user }` |
| `GET` | `/api/auth/me` | `requireAuth` | Returns current user (excludes `password`, `realName`, `verifiedFaceUrl`) |

### Users (`/api/users`)
| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `PATCH` | `/api/users/mode` | `requireAuth` | Switches `activeMode` according to the account's allowed transitions |
| `GET` | `/api/users/watcher-application` | `requireAuth` | Returns role, `rank`, `minWatcherRank` (`5`), `watcherTier`, `totalMatches`, `conductScore`, and `watcherApplication` |
| `POST` | `/api/users/apply-watcher` | `requireAuth` + `requireFighter` | Rank-gated (`rank >= MIN_WATCHER_RANK`) approval that permanently flips `accountTag` and `activeMode` to `WATCHER` |
| `GET` | `/api/users/watcher-settings` | `requireAuth` + `requireWatcher` | Returns Watcher configuration (`403 "Watcher access only"` for non-Watchers) |

### Leaderboard (`/api/leaderboard`)
| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/leaderboard/:city` | `requireAuth` | Top 50 public `FIGHTER` entries sorted by `rank`, then `wins` (supports `global` / `all`) |
| `GET` | `/api/leaderboard/:city/status` | `requireAuth` | Returns `{ city, fightersOnline, liveSpars, watchersDispatched }` |

### Matches & Streaming (`/api/matches`)
| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/matches/live` | `requireAuth` | Returns `LIVE` bouts with `stream.isLive === true` (public fighter cards only; strips `locationPin`, `realName`, `verifiedFaceUrl`, `checklist`) |
| `POST` | `/api/matches/:matchId/stream-token` | `requireAuth` | Generates a 2-hour LiveKit token for room `match-<matchId>`. Assigned Watcher on a `LIVE` match gets `canPublish: true, canPublishData: true, canSubscribe: true`; viewers require `status === "LIVE" && stream.isLive` and receive subscribe-only access |

---

## Socket.IO Events

Clients connect with `{ auth: { token } }`. On handshake (`src/socket/socket.ts`), the server verifies the JWT, loads authoritative `accountTag` and `city` from MongoDB onto `socket.data`, and joins `user:<userId>`, `city:<city>`, and `stream:global`.

### Radar (`radar.socket.ts`)
- **Client → Server:**
  - `radar:ping` `{ lat, lng }` — Fighter mode only; upserts player and pushes personalized 10 km `radar:update`
  - `radar:leave` — Immediately removes fighter and updates nearby players
- **Server → Client:**
  - `radar:update` `{ onlineCount, fighters }` — Nearby fighters within 10 km with `exactCoords` and `socketId` stripped, `fuzzedCoords`, and `distanceKm`

### Matches (`match.socket.ts`)
- **Client → Server** (requires `FIGHTER` mode):
  - `match:challenge` `{ opponentId }`
  - `match:accept` `{ matchId }`
  - `match:confirm` `{ matchId }`
  - `match:cancel` `{ matchId }`
- **Server → Client:**
  - `match:created`, `match:incoming`, `match:revealed` (unlocks private identity for both fighters), `match:searching_watcher` (includes `midpoint`), `match:watcher_assigned`, `match:watcher_unavailable`, `match:locked`, `match:live`, `match:stream_status`, `match:completed`, `match:cancelled`, `match:error`

### Watchers (`watcher.socket.ts`)
Handlers only register when `socket.data.accountTag === "WATCHER"`:
- **Client → Server:**
  - `watcher:ping` `{ lat, lng }` — Keeps Watcher online in `cityWatchers` and streams `watcher:location_update` only to assigned fighters
  - `watcher:toggle` `{ online }`
  - `watcher:leave` — Takes Watcher off-duty
  - `watcher:accept` `{ matchId }` — Atomic claim + sends full private Match Dossier
  - `watcher:decline` `{ matchId }` — Immediately rolls dispatch offer to the next closest Watcher
  - `watcher:set_location` `{ matchId, lat, lng, label? }` — Locks neutral meetup pin (`LOCKED`)
  - `watcher:start_match` `{ matchId, checklist }` — Enforces all 4 checks (`fightersGenuine`, `identityVerified`, `noWeapons`, `soloConfirmed`) before setting `LIVE`
  - `watcher:stream_start` `{ matchId }` / `watcher:stream_stop` `{ matchId }` — Assigned Watcher only while `LIVE`; broadcasts `match:stream_status` to `city:<city>`, `stream:global`, `match:<matchId>`, and both fighters
  - `watcher:submit_result` `{ matchId, outcome }` — Completes bout (`FIGHTER_A_WIN` | `FIGHTER_B_WIN` | `DRAW` | `NO_CONTEST`), ends stream if live, and runs `applyMatchResult`
- **Server → Client:**
  - `watcher:status`, `watcher:dispatch_offer`, `watcher:dispatch_expired`, `watcher:dispatch_declined`, `watcher:location_update`, `watcher:claimed`, `watcher:error`

---

## Progression Rules (`progression.service.ts`)

- **Fighters** (when outcome is not `NO_CONTEST`):
  - Both earn `+50 XP` and `totalMatches += 1`
  - Winner: `wins += 1`, `rank += 25`
  - Loser: `losses += 1`, `rank = Math.max(0, rank - 15)`
  - `watcherTier` (requires `conductScore >= 80`): Tier 1 at `5+` matches, Tier 2 at `15+`, Tier 3 at `30+`
- **Assigned Watcher:** earns `+30 XP` per completed match (including `NO_CONTEST`).

---

## Deployment Notes (Render)

- **Build Command:** `npm run build`
- **Start Command:** `npm start`
- **Binding:** `server.ts` listens on `0.0.0.0` with `process.env.PORT || 5000` and logs `env.allowedOrigins` on startup.
- **CORS Allowlist:** `src/config/env.ts` always includes `https://spar-frontend-tawny.vercel.app` and `http://localhost:5173`, plus any comma-separated origins in `CLIENT_URL`, `FRONTEND_URL`, or `CORS_ORIGIN` (trailing slashes stripped). Same allowlist is shared by Express and Socket.IO with `credentials: true`.
- **Scaling Note:** `globalRadar`, `cityWatchers`, and `activeDispatches` live in process memory (`Map`). If scaling beyond a single server instance, move those stores and timers to Redis.
- **Rank Gate Note:** `MIN_WATCHER_RANK` in `src/modules/users/user.routes.ts` is currently `5`, while new Fighters default to ELO `rank: 1000` in `user.model.ts` — adjust either value when tuning eligibility.
