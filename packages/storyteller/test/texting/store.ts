// Laid over the template's lib/store.ts by eve.test.ts: a store the owner provides, in one file.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export interface Store {
  get(key: string): Promise<string | null | undefined>;
  set(key: string, value: string): Promise<unknown>;
}

const file = `${process.env.TRACES}/store.json`;
const all = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});

export function ownersStore(): Store | undefined {
  return { get: async (key) => all()[key], set: async (key, value) => writeFileSync(file, JSON.stringify({ ...all(), [key]: value })) };
}
