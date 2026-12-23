# Doodly

A real-time multiplayer drawing and guessing game (Skribbl-style) built as a TypeScript monorepo.

Players join a room, take turns drawing a secret word on a shared canvas, and guess what is being drawn before the timer runs out.

## Stack

- **Web:** Next.js (App Router), React, Tailwind CSS
- **Realtime:** Node.js + `ws` WebSocket server
- **State & fan-out:** Redis (room state, timers, scores, Pub/Sub)
- **Shared contracts:** Zod schemas and TypeScript types in `@doodly/shared`, linked into both `apps/web` and `apps/ws-server`

## Repository layout

```text
apps/
  web/          Next.js frontend
  ws-server/    WebSocket transport and game engine
redis/          Redis clients, key builders, Pub/Sub, health checks
shared/         Shared protocol schemas, types, and word bank
```

### Game engine modules

- `gameEngine.ts` — lobby, choosing, drawing, round summary, game over, and rematch flows
- `gameState.ts` — room state reads, turn order, score/room helpers
- `gameEvents.ts` — room broadcasts and private word-choice delivery
- `roundScoring.ts` — round scoring and drawer bonus
- `wordHint.ts` — masked word hints and reveal scheduling
- `wordBank.ts` — word selection and used-word tracking
- `timerLease.ts` — cross-pod room timer coordination

## Requirements

- Node.js 20+
- npm
- A running Redis instance

## Setup

```bash
npm install
```

Create a `.env` file in the project root for the server-side packages and configure your Redis connection:

```env
REDIS_URL=redis://localhost:6379
```

Configure the web app with its public WebSocket endpoint in `apps/web/.env.local` (see `apps/web/.env.example`):

```env
NEXT_PUBLIC_WS_URL=ws://localhost:3003/ws
```

The Redis URL stays in the root `.env` and is never hardcoded in application code. The web app only receives the public `NEXT_PUBLIC_WS_URL`; it does not need Redis credentials.

## Development

Run the web app:

```bash
npm run dev:web
```

Run the WebSocket server:

```bash
npm run dev:ws
```

Type-check the WebSocket server:

```bash
npx tsc --noEmit -p apps/ws-server
```

## Game flow

```text
lobby -> choosing -> drawing -> round_summary -> ... -> game_over
```

- **Lobby:** public rooms start after a short countdown once 2 players are connected; private rooms wait for the host.
- **Choosing:** the active drawer privately receives 3 word choices and picks one before the deadline.
- **Drawing:** the chosen word is stored server-side only; guessers see a masked hint that reveals letters progressively.
- **Round summary:** scores are updated and the word is revealed.
- **Game over:** after the final round (or when only one player remains), final standings are published and the room can be expired or reset for a rematch.

## WebSocket protocol

Client actions and server events are validated with Zod and exported from `@doodly/shared`. Room broadcasts flow through Redis Pub/Sub so multiple server pods can stay in sync.
