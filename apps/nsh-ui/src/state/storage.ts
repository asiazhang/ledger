import { Storage } from "nsh";

const cache = new Map<string, string>();
let hydrated = false;

export async function hydrateStorage(): Promise<void> {
  if (hydrated) return;
  try {
    const keys = await Storage.keys();
    await Promise.all(
      keys.map(async (key) => {
        const value = await Storage.getItem(key);
        if (value !== null) cache.set(key, value);
      }),
    );
  } catch {
  } finally {
    hydrated = true;
  }
}

export function resetStorageCache(): void {
  cache.clear();
  hydrated = false;
}

export function loadLocal<T>(key: string, fallback: T): T {
  const raw = cache.get(key);
  if (raw === undefined) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveLocal<T>(key: string, value: T): void {
  const serialized = JSON.stringify(value);
  cache.set(key, serialized);
  void Storage.setItem(key, serialized).catch(() => {});
}

export function removeLocal(key: string): void {
  cache.delete(key);
  void Storage.removeItem(key).catch(() => {});
}

export async function readStorageJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await Storage.getItem(key);
    if (raw === null) return fallback;
    cache.set(key, raw);
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
