// Armazenamento local. IndexedDB quando disponível; memória como último recurso (aba privada, bloqueio
// de dados do site). Interface pequena para poder trocar por um servidor sem mexer nas regras.
import type { Attempt } from '../model';

/** Música enviada pelo jogador (áudio original + charts gerados + metadados). */
export interface UserSongRecord {
  id: string;
  meta: Record<string, unknown>;
  audio: Blob;
  charts: Record<string, unknown>;
  cover: string;
  createdAt: number;
}

export interface Storage {
  readonly kind: 'indexeddb' | 'memory';
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  addAttempt(a: Attempt): Promise<number>;
  listAttempts(limit: number): Promise<Attempt[]>;
  countAttempts(): Promise<number>;
  clear(): Promise<void>;
  putSong(s: UserSongRecord): Promise<void>;
  listSongs(): Promise<UserSongRecord[]>;
  deleteSong(id: string): Promise<void>;
}

const DB_NAME = 'pulso';
const DB_VERSION = 2;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

class IdbStorage implements Storage {
  readonly kind = 'indexeddb' as const;
  constructor(private db: IDBDatabase) {}

  private tx(stores: string[], mode: IDBTransactionMode): IDBTransaction {
    return this.db.transaction(stores, mode);
  }

  async get<T>(key: string): Promise<T | undefined> {
    return req(this.tx(['kv'], 'readonly').objectStore('kv').get(key)) as Promise<T | undefined>;
  }

  async set<T>(key: string, value: T): Promise<void> {
    const tx = this.tx(['kv'], 'readwrite');
    tx.objectStore('kv').put(value, key);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async addAttempt(a: Attempt): Promise<number> {
    const tx = this.tx(['attempts'], 'readwrite');
    const id = await req(tx.objectStore('attempts').add(a));
    return id as number;
  }

  async listAttempts(limit: number): Promise<Attempt[]> {
    const store = this.tx(['attempts'], 'readonly').objectStore('attempts');
    const out: Attempt[] = [];
    await new Promise<void>((resolve, reject) => {
      const cur = store.openCursor(null, 'prev');
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c || out.length >= limit) return resolve();
        out.push({ ...(c.value as Attempt), id: c.primaryKey as number });
        c.continue();
      };
      cur.onerror = () => reject(cur.error);
    });
    return out;
  }

  async countAttempts(): Promise<number> {
    return req(this.tx(['attempts'], 'readonly').objectStore('attempts').count());
  }

  async clear(): Promise<void> {
    const tx = this.tx(['kv', 'attempts'], 'readwrite');
    tx.objectStore('kv').clear();
    tx.objectStore('attempts').clear();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async putSong(s: UserSongRecord): Promise<void> {
    const tx = this.tx(['songs'], 'readwrite');
    tx.objectStore('songs').put(s);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Sem espaço para salvar a música'));
    });
  }

  async listSongs(): Promise<UserSongRecord[]> {
    return req(this.tx(['songs'], 'readonly').objectStore('songs').getAll()) as Promise<UserSongRecord[]>;
  }

  async deleteSong(id: string): Promise<void> {
    const tx = this.tx(['songs'], 'readwrite');
    tx.objectStore('songs').delete(id);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

}

export class MemoryStorage implements Storage {
  readonly kind = 'memory' as const;
  private kv = new Map<string, unknown>();
  private attempts: Attempt[] = [];

  async get<T>(key: string): Promise<T | undefined> {
    const v = this.kv.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.kv.set(key, structuredClone(value));
  }

  async addAttempt(a: Attempt): Promise<number> {
    const id = this.attempts.length + 1;
    this.attempts.push({ ...structuredClone(a), id });
    return id;
  }

  async listAttempts(limit: number): Promise<Attempt[]> {
    return [...this.attempts].reverse().slice(0, limit).map((a) => structuredClone(a));
  }

  async countAttempts(): Promise<number> {
    return this.attempts.length;
  }

  async clear(): Promise<void> {
    this.kv.clear();
    this.attempts = [];
  }

  private songs = new Map<string, UserSongRecord>();

  async putSong(s: UserSongRecord): Promise<void> {
    this.songs.set(s.id, s);
  }

  async listSongs(): Promise<UserSongRecord[]> {
    return [...this.songs.values()];
  }

  async deleteSong(id: string): Promise<void> {
    this.songs.delete(id);
  }

}

export async function openStorage(factory: IDBFactory | null | undefined = globalThis.indexedDB): Promise<Storage> {
  if (!factory) return new MemoryStorage();
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = factory.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('attempts')) {
          const s = db.createObjectStore('attempts', { autoIncrement: true });
          s.createIndex('bySong', ['songId', 'difficulty']);
        }
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('IndexedDB bloqueado'));
    });
    return new IdbStorage(db);
  } catch {
    return new MemoryStorage();
  }
}
