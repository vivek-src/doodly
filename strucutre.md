# STRUCTURE.md — Simple, K8s-Scalable Architecture

A lean **pnpm workspace** with decoupled **Next.js (`web`)** and **Node.js + `ws` (`ws-server`)** services backed by **Redis** and **PostgreSQL**. Runs behind Nginx on a single Docker host today and scales independently per tier in Kubernetes.

---

## 1. Repository Tree

```text
doodly/
├── apps/
│   ├── web/                        # Stateless Next.js App Router (UI only, no DB/Redis creds)
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── layout.tsx
│   │   │   │   ├── page.tsx        # Landing: Create / Join room
│   │   │   │   ├── leaderboard/page.tsx
│   │   │   │   └── room/[code]/page.tsx
│   │   │   ├── components/
│   │   │   │   ├── CanvasBoard.tsx # HTML5 canvas ref + normalized strokes
│   │   │   │   ├── ChatPanel.tsx   # Guesses + system messages
│   │   │   │   ├── PlayerList.tsx  # Scores, host crown, drawer badge
│   │   │   │   └── WordSelector.tsx
│   │   │   ├── hooks/
│   │   │   │   └── useGameSocket.ts # Auto-reconnect + stroke hydration
│   │   │   └── lib/api.ts          # Typed fetch helpers to /api/*
│   │   ├── next.config.ts          # output: "standalone"
│   │   ├── Dockerfile
│   │   └── package.json
│   │
│   └── ws-server/                  # Realtime WebSockets + lightweight REST API + DB/Redis owner
│       ├── prisma/
│       │   ├── schema.prisma       # Word, Match, MatchScore
│       │   ├── migrations/
│       │   └── seed.ts             # Default drawing word bank
│       ├── src/
│       │   ├── index.ts            # HTTP (/health, /api/*) + ws upgrade + SIGTERM drain
│       │   ├── env.ts              # Zod env validation
│       │   ├── lib/
│       │   │   ├── prisma.ts       # Singleton Prisma client
│       │   │   └── redis.ts        # cmd, pub, and sub clients + key helpers
│       │   ├── routes/
│       │   │   ├── health.ts       # GET /health (liveness & readiness)
│       │   │   └── api.ts          # GET /api/rooms/:code, GET /api/leaderboard
│       │   ├── roomManager.ts      # Room create/join/leave, host promotion, Pub/Sub fan-out
│       │   ├── gameEngine.ts       # Turn state machine, Redis timer lease, match flush
│       │   ├── rateLimiter.ts      # Per-socket throttle for strokes & chat
│       │   └── handlers.ts         # Routes validated WS events (room, canvas, guess)
│       ├── Dockerfile
│       └── package.json
│
├── packages/
│   └── shared/                     # Pure TS only (zero I/O, imported by web & ws-server)
│       ├── src/
│       │   ├── events.ts           # WS discriminated unions + Zod schemas
│       │   ├── gameLogic.ts        # Scoring math, guess matching, word hint masking
│       │   └── index.ts
│       └── package.json
│
├── k8s/                            # Flat, readable K8s manifests (HPA-ready)
│   ├── configmap.yaml              # Non-secret config + secret example notes
│   ├── web.yaml                    # Deployment + Service + HPA
│   ├── ws-server.yaml              # Deployment + sticky Service + HPA + PDB
│   └── ingress.yaml                # / -> web, /ws and /api -> ws-server
│
├── tests/
│   └── gameLogic.test.ts           # Vitest unit tests for packages/shared
│
├── nginx.conf                      # Single-host mirror of k8s/ingress.yaml
├── docker-compose.yml              # nginx + web + ws-server + postgres + redis
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── package.json
├── .env.example
├── agent.md
├── PLAN.md
└── README.md
```

---

## 2. How Traffic Flows

```text
Browser
  ├── /          ──► Nginx / K8s Ingress ──► apps/web (Next.js, stateless UI)
  └── /ws, /api  ──► Nginx / K8s Ingress ──► apps/ws-server (Pod 1..N)
                                               ├── Hot state + strokes + Pub/Sub ──► Redis
                                               └── Words + finished matches ───────► PostgreSQL
```

---

## 3. Data Split (Redis vs. PostgreSQL)

All room keys use `{CODE}` hash tags so they stay Redis Cluster-compatible if Redis is ever sharded later.

- **Redis (ephemeral / high frequency):**
  - `room:{CODE}:meta` (Hash): host ID, phase, round, drawer ID, secret word, round deadline
  - `room:{CODE}:players` (Hash): player metadata & connection status
  - `room:{CODE}:scores` (Sorted Set): live match leaderboard
  - `room:{CODE}:strokes` (List): capped stroke history for mid-round reconnects
  - `room:{CODE}:owner` (String, short TTL): pod lock via `SET NX PX` so only one pod triggers round transitions
  - `room:events:{CODE}` (Pub/Sub): broadcasts drawing strokes, chat, and phase updates across pods
- **PostgreSQL (durable / low frequency):**
  - `Word`: seeded word bank (cached in memory per pod on boot so rounds never hammer Postgres)
  - `Match` and `MatchScore`: written once when a game reaches `GAME_OVER`

---

## 4. What Makes It Ready to Scale in K8s

1. **Independent autoscaling:** `web.yaml` scales on HTTP traffic; `ws-server.yaml` scales on socket/CPU load without spinning up extra Next.js pods.
2. **Cross-pod rooms:** Every room broadcast goes through Redis Pub/Sub—local memory holds only raw socket handles (`socketId -> WebSocket`).
3. **No duplicate round timers:** One lightweight `SET NX PX` lease in `gameEngine.ts` ensures only the owning pod advances a room's timer.
4. **Clean pod shutdown:** On `SIGTERM`, `ws-server` fails readiness checks, sends a `SERVER_DRAINING` event so clients auto-reconnect to another pod, and hydrates the canvas from Redis.
5. **Required K8s settings preserved:** `resources.requests` (for HPA), `/health` probes, `sessionAffinity: ClientIP` on the `ws-server` Service, and a `PodDisruptionBudget` protecting active matches.
6. **Future escape hatch (not built yet):** If match-write throughput or Postgres connections ever grow significantly, extract the `GAME_OVER` write into a worker queue or place PgBouncer in front of PostgreSQL—neither change requires altering `apps/web` or `packages/shared`.

---

## 5. Import Rules

- `packages/shared` has zero infra imports (safe in browser and Node).
- `apps/web` and `apps/ws-server` can import from `packages/shared`, never from each other.
