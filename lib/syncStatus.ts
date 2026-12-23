/**
 * Tiny store that counts Firestore writes the server hasn't confirmed yet.
 * Firestore applies writes to its local cache straight away and sends them
 * when it can; this lets the UI say "3 changes waiting to sync".
 */

type Listener = () => void;

let pending = 0;
const listeners = new Set<Listener>();

function emit() {
  listeners.forEach((l) => l());
}

export function subscribePending(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPendingCount(): number {
  return pending;
}

export function getServerPendingCount(): number {
  return 0;
}

/** Count a write until the server acknowledges (or rejects) it. */
export function trackWrite<T>(write: Promise<T>): Promise<T> {
  pending += 1;
  emit();
  const tracked = write.finally(() => {
    pending = Math.max(0, pending - 1);
    emit();
  });
  // Errors that arrive after we've stopped waiting must not become unhandled.
  tracked.catch((err) => console.error("Firestore write failed:", err));
  return tracked;
}
