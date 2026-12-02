/**
 * グループのメモ (Markdown) を扱う純粋関数。
 * TODO は GitHub 形式のタスクリスト行 `- [ ] text` / `- [x] text` として表す。
 */

/** タスク行: インデント, 記号 (- * +), チェック文字, 本文 */
const TASK_RE = /^(\s*)([-*+]) \[([ xX])\](?: (.*))?$/;
/** Enter で引き継ぐ箇条書きの先頭: インデント + (タスク | 記号 | 番号) */
const LIST_RE = /^(\s*)(?:([-*+]) \[[ xX]\] |([-*+]) |(\d+)\. )/;

export type Task = { text: string; done: boolean };

/**
 * タスク行を分解する。タスク行でなければ null。
 * marker は `- [ ]` 部分、checkAt は行頭からチェック文字 (空白 / x) までの位置。
 */
export function parseTaskLine(
  line: string,
): { indent: string; marker: string; rest: string; done: boolean; checkAt: number } | null {
  const m = TASK_RE.exec(line);
  if (!m) return null;
  const [, indent, bullet, check] = m;
  return {
    indent,
    marker: `${bullet} [${check}]`,
    rest: line.slice(indent.length + 5),
    done: check !== " ",
    checkAt: indent.length + 3,
  };
}

export function tasksOf(body: string): Task[] {
  const out: Task[] = [];
  for (const line of body.split("\n")) {
    const m = TASK_RE.exec(line);
    const text = (m?.[4] ?? "").trim();
    // 書きかけの空のタスク行 (- [ ] だけ) は数えない
    if (m && text) out.push({ text, done: m[3] !== " " });
  }
  return out;
}

export function countTasks(body: string): { done: number; total: number } {
  const tasks = tasksOf(body);
  return { done: tasks.filter((t) => t.done).length, total: tasks.length };
}

/** チェック済みのタスク行を取り除く。 */
export function removeDoneTasks(body: string): string {
  return body
    .split("\n")
    .filter((line) => {
      const m = TASK_RE.exec(line);
      return !m || m[3] === " ";
    })
    .join("\n");
}

/** タスクの配列を Markdown のタスク行にする (旧形式からの移行用)。 */
export function tasksToMarkdown(tasks: Task[]): string {
  return tasks.map((t) => `- [${t.done ? "x" : " "}] ${t.text}`).join("\n");
}

/**
 * 1 行のチェックを切り替える。
 * タスク行ならチェックを反転、箇条書きならタスクに、それ以外の行は先頭に `- [ ] ` を付けてタスクにする。
 */
export function toggleTaskLine(line: string): string {
  const task = /^(\s*[-*+] \[)([ xX])(\].*)$/.exec(line);
  if (task) return task[1] + (task[2] === " " ? "x" : " ") + task[3];
  const bullet = /^(\s*[-*+] )(.*)$/.exec(line);
  if (bullet) return `${bullet[1]}[ ] ${bullet[2]}`;
  const indent = /^\s*/.exec(line)![0];
  return `${indent}- [ ] ${line.slice(indent.length)}`;
}

/**
 * Enter で次の行に引き継ぐ箇条書きの記号を返す。箇条書きでなければ null。
 * `empty` は記号の後ろが空 (= Enter でリストを終わらせる) かどうか。
 */
export function listContinuation(line: string): { prefix: string; next: string; empty: boolean } | null {
  const m = LIST_RE.exec(line);
  if (!m) return null;
  const [prefix, indent, taskBullet, bullet, num] = m;
  let marker: string;
  if (taskBullet) marker = `${taskBullet} [ ] `;
  else if (bullet) marker = `${bullet} `;
  else marker = `${Number(num) + 1}. `;
  return { prefix, next: indent + marker, empty: line.slice(prefix.length).trim() === "" };
}

/** 箇条書き行 (タスクでないもの): インデント, 記号, 本文 */
const BULLET_RE = /^(\s*)([-*+])[ \t]+(?!\[[ xX]\](?:\s|$))(\S.*)$/;

/**
 * 貼り付けたテキストの箇条書き行 (`- foo` / `* foo` / `+ foo`) をタスク行 (`- [ ] foo`) にする。
 * インデントと記号は保つ。既にタスク行のものや、本文の無い行はそのまま。
 * skipFirst は 1 行目を変換しない (行の途中に貼り付ける場合、1 行目は行頭にならないため)。
 */
export function bulletsToTasks(text: string, skipFirst = false): string {
  return text
    .split("\n")
    .map((line, i) => {
      if (skipFirst && i === 0) return line;
      if (/^\s*([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) return line; // 区切り線 (- - - など)
      const m = BULLET_RE.exec(line);
      return m ? `${m[1]}${m[2]} [ ] ${m[3]}` : line;
    })
    .join("\n");
}
