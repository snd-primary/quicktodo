import { load, type Store } from "@tauri-apps/plugin-store";
import { STORE_FILE, STORE_VERSION } from "./config";
import { tasksToMarkdown } from "./markdown";

export type Todo = {
  id: string;
  text: string;
  done: boolean;
  createdAt: number; // epoch ms
  /** version 2 の名残。読み込み時にグループのメモへ移して消す。 */
  groupId?: string;
};

export type Group = {
  id: string;
  label: string;
  createdAt: number; // epoch ms
  /** グループのメモ (Markdown)。TODO は `- [ ] text` 行で書く。 */
  body: string;
};

export type Data = {
  todos: Todo[];
  groups: Group[];
};

export type StoreShape = {
  version: typeof STORE_VERSION;
} & Data;

let store: Store | null = null;

function isTodo(v: unknown): v is Todo {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    typeof o.text === "string" &&
    typeof o.done === "boolean" &&
    typeof o.createdAt === "number" &&
    (o.groupId === undefined || typeof o.groupId === "string")
  );
}

function toGroup(v: unknown): Group | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.label !== "string" || typeof o.createdAt !== "number") return null;
  return { id: o.id, label: o.label, createdAt: o.createdAt, body: typeof o.body === "string" ? o.body : "" };
}

/**
 * version 2 までの「グループに属する TODO」をグループのメモ末尾のタスク行に移す。
 * 存在しないグループを指す TODO はグループなしとして残す。移したものがあれば true。
 */
function migrateGroupedTodos(data: Data): boolean {
  let changed = false;
  for (const g of data.groups) {
    const members = data.todos.filter((t) => t.groupId === g.id);
    if (members.length === 0) continue;
    const md = tasksToMarkdown(members);
    g.body = g.body ? `${g.body.replace(/\n*$/, "")}\n${md}` : md;
    changed = true;
  }
  const ids = new Set(data.groups.map((g) => g.id));
  data.todos = data.todos.filter((t) => t.groupId === undefined || !ids.has(t.groupId));
  for (const t of data.todos) {
    if (t.groupId !== undefined) {
      delete t.groupId;
      changed = true;
    }
  }
  return changed;
}

/**
 * 保存ファイルを読み込み、TODO とグループの一覧を返す。
 * ファイルが無い・読めない・形が違う場合は空を返す
 * (壊れたファイルの .bak 退避は Rust 側が起動時に行う)。
 * 古い形式 (version 1, 2) は読み込み時に変換し、変換した場合はその場で保存し直す。
 */
export async function loadData(): Promise<Data> {
  try {
    store = await load(STORE_FILE, {
      autoSave: false,
      defaults: { version: STORE_VERSION, todos: [], groups: [] } satisfies StoreShape,
    });
    const rawTodos = await store.get<unknown>("todos");
    const rawGroups = await store.get<unknown>("groups");
    const data: Data = {
      todos: Array.isArray(rawTodos) ? rawTodos.filter(isTodo) : [],
      groups: Array.isArray(rawGroups) ? rawGroups.map(toGroup).filter((g): g is Group => g !== null) : [],
    };
    if (migrateGroupedTodos(data)) await saveData(data);
    return data;
  } catch (err) {
    console.error("failed to load store:", err);
    store = null;
    return { todos: [], groups: [] };
  }
}

/** 変更のたびに保存する (メモの入力中は呼び出し側で間引く)。 */
export async function saveData(data: Data): Promise<void> {
  if (!store) {
    try {
      store = await load(STORE_FILE, { autoSave: false });
    } catch (err) {
      console.error("failed to open store:", err);
      return;
    }
  }
  try {
    await store.set("version", STORE_VERSION);
    await store.set("groups", data.groups);
    await store.set("todos", data.todos);
    await store.save();
  } catch (err) {
    console.error("failed to save store:", err);
  }
}
