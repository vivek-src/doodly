/**
 * TODO(roomSync): Cross-pod room sync & targeted delivery.
 *
 * Needed for horizontal scaling: each ws-server pod must subscribe to
 * `room:events:{CODE}` when its first local socket enters a room, and
 * unsubscribe when its last local socket leaves.
 *
 * Implementation sketch:
 * - Track local room subscriptions (ref-counted by local sockets per room).
 * - Wrap published payloads in an internal envelope:
 *   { type: "broadcast" | "targeted" | "filtered", event, excludePlayerId?,
 *     targetPlayerId?, audiencePlayerIds? }
 * - On Pub/Sub message, forward via the local socket registry:
 *   - broadcast -> every local socket in roomCode, optionally skipping
 *     excludePlayerId (e.g. don't echo live strokes to the drawer).
 *   - targeted -> only the local socket for targetPlayerId (required for
 *     secrets like WORD_CHOICES / drawer-only data; never broadcast secrets).
 *   - filtered -> only drawer and already-guessed players during DRAWING so
 *     guessed players can't spoil the word in main chat.
 * - All room broadcasts should flow through this module so single-pod and
 *   multi-pod behavior stay identical.
 */
export {};
