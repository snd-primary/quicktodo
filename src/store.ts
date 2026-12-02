import { load, type Store } from "@tauri-apps/plugin-store";
import { STORE_FILE, STORE_VERSION } from "./config";

export type Todo = {
  id: string;
  text: string;
  done: boolean;
  createdAt: number; // epoch ms
  /** 所属グループの id。無い (または存在しないグループを指す) 場合はグループなし。 */
  groupId?: string;
};

export type Group = {
  id: string;
  label: string;
  createdAt: number; // epoch ms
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

function isGroup(v: unknown): v is Group {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === "string" && typeof o.label === "string" && typeof o.createdAt === "number";
}

/**
 * 保存ファイルを読み込み、TODO とグループの一覧を返す。
 * ファイルが無い・読めない・形が違う場合は空を返す
 * (壊れたファイルの .bak 退避は Rust 側が起動時に行う)。
 * version 1 のファイル (groups が無い) はそのまま全件グループなしとして読める。
 */
export async function loadData(): Promise<Data> {
  try {
    store = await load(STORE_FILE, {
      autoSave: false,
      defaults: { version: STORE_VERSION, todos: [], groups: [] } satisfies StoreShape,
    });
    const rawTodos = await store.get<unknown>("todos");
    const rawGroups = await store.get<unknown>("groups");
    return {
      todos: Array.isArray(rawTodos) ? rawTodos.filter(isTodo) : [],
      groups: Array.isArray(rawGroups) ? rawGroups.filter(isGroup) : [],
    };
  } catch (err) {
    console.error("failed to load store:", err);
    store = null;
    return { todos: [], groups: [] };
  }
}

/** 追加・トグル・削除・編集のたびに即時保存する。 */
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
