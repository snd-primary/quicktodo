import { getCurrentWindow } from "@tauri-apps/api/window";
import { emit, listen } from "@tauri-apps/api/event";
import {
  EDITOR_HINT_TEXT,
  EDITOR_NORMAL_HINT_TEXT,
  EDITOR_VISUAL_HINT_TEXT,
  EDITOR_SAVE_DELAY,
  HELP_SECTIONS,
  HINT_TEXT,
  isClearDoneShortcut,
  isHelpShortcut,
  isToggleTaskShortcut,
  parseGroupLabel,
} from "./config";
import { bulletsToTasks, countTasks, listContinuation, parseTaskLine, removeDoneTasks, toggleTaskLine } from "./markdown";
import { loadData, saveData, type Group, type Todo } from "./store";
import { INDENT, lineStart, normalCursor, Vim, type VisualKind } from "./vim";

const win = getCurrentWindow();

const input = document.getElementById("input") as HTMLInputElement;
const inputRow = document.getElementById("input-row") as HTMLElement;
const editor = document.getElementById("editor") as HTMLTextAreaElement;
const editorWrap = document.getElementById("editor-wrap") as HTMLElement;
const editorMirror = document.getElementById("editor-mirror") as HTMLElement;
const pageHeader = document.getElementById("page-header") as HTMLElement;
const pageTitle = document.getElementById("page-title") as HTMLElement;
const pageTitleEdit = document.getElementById("page-title-edit") as HTMLInputElement;
const pageCount = document.getElementById("page-count") as HTMLElement;
const backButton = document.getElementById("back-button") as HTMLButtonElement;
const list = document.getElementById("list") as HTMLUListElement;
const hint = document.getElementById("hint") as HTMLElement;
const clearDoneButton = document.getElementById("clear-done") as HTMLButtonElement;
const helpButton = document.getElementById("help-button") as HTMLButtonElement;
const help = document.getElementById("help") as HTMLElement;
const helpBody = document.getElementById("help-body") as HTMLElement;
const groupModeButton = document.getElementById("group-mode") as HTMLButtonElement;
const vimModeLabel = document.getElementById("vim-mode") as HTMLElement;

let todos: Todo[] = [];
let groups: Group[] = [];
/** 表示中のページ。null はトップ (TODO リスト)、それ以外はそのグループのメモ。 */
let page: string | null = null;
/** トップで選択中の行インデックス (rows() の添字)。-1 は入力欄モード。 */
let selected = -1;
/** 選択中の行をインライン編集中かどうか。編集中はフォーカスが編集欄に移る。 */
let editing = false;
/** オンの間は入力欄の Enter で TODO ではなくグループを作る。作成したら自動でオフに戻る。 */
let groupMode = false;
/** グループ (メモ) 表示中にグループ名を編集中かどうか。 */
let renamingPage = false;
/** メモの Vim のモード。ノーマルモードの間は textarea を readOnly にして文字が入らないようにする。 */
let vimMode: "normal" | "insert" = "insert";
/** ノーマルモード中のビジュアルモード (v / V)。選択範囲は textarea の選択で表す。 */
let vimVisual: VisualKind | null = null;
/** ビジュアルモードでブロックカーソルを描く位置 (選択範囲の動く側の端)。 */
let visualCursor = 0;
/** 編集欄ごとの IME 判定関数。要素は render のたびに作り直されるので要素に紐づける。 */
const editImeGuards = new WeakMap<HTMLInputElement, (e: KeyboardEvent) => boolean>();

// ---- rows ----------------------------------------------------------------

/** トップの 1 行。グループ (カード) → グループなしの TODO の順に並ぶ。 */
type Row = { kind: "todo"; todo: Todo } | { kind: "group"; group: Group };

function currentGroup(): Group | undefined {
  return page === null ? undefined : groups.find((g) => g.id === page);
}

function rows(): Row[] {
  return [
    ...groups.map((group): Row => ({ kind: "group", group })),
    ...todos.map((todo): Row => ({ kind: "todo", todo })),
  ];
}

function countText(g: Group): string {
  const { done, total } = countTasks(g.body);
  return `${total - done}/${total}`;
}

// ---- saving --------------------------------------------------------------

let saveTimer: ReturnType<typeof setTimeout> | undefined;

function save(): void {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  void saveData({ todos, groups });
}

/** メモの入力中は保存を間引く。 */
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, EDITOR_SAVE_DELAY);
}

/** 間引き中の保存があればすぐ実行する。 */
function flushSave(): void {
  if (saveTimer !== undefined) save();
}

// ---- rendering -----------------------------------------------------------

function makeEdit(value: string): HTMLInputElement {
  const edit = document.createElement("input");
  edit.className = "text edit";
  edit.type = "text";
  edit.autocomplete = "off";
  edit.spellcheck = false;
  edit.value = value;
  editImeGuards.set(edit, imeGuard(edit));
  return edit;
}

function renderGroup(g: Group, i: number): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "group" + (i === selected ? " selected" : "");
  li.dataset.index = String(i);

  if (editing && i === selected) {
    li.append(makeEdit(g.label));
    return li;
  }

  const label = document.createElement("span");
  label.className = "text label";
  label.textContent = g.label;

  const count = document.createElement("span");
  count.className = "count";
  count.textContent = countText(g);

  const del = document.createElement("button");
  del.type = "button";
  del.tabIndex = -1;
  del.className = "group-delete";
  del.title = "グループを削除 (メモと TODO もすべて消える)";
  del.setAttribute("aria-label", `グループ「${g.label}」を削除`);
  del.textContent = "×";

  const chevron = document.createElement("span");
  chevron.className = "chevron";
  chevron.setAttribute("aria-hidden", "true");
  chevron.textContent = "›";

  li.append(label, count, del, chevron);
  return li;
}

function renderTodo(t: Todo, i: number): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "todo" + (t.done ? " done" : "") + (i === selected ? " selected" : "");
  li.dataset.index = String(i);
  li.dataset.id = t.id;

  const box = document.createElement("span");
  box.className = "box";
  box.setAttribute("aria-hidden", "true");
  box.textContent = t.done ? "✓" : "";

  if (editing && i === selected) {
    li.append(box, makeEdit(t.text));
    return li;
  }

  const text = document.createElement("span");
  text.className = "text";
  text.textContent = t.text;

  li.append(box, text);
  return li;
}

/** 件数・済みボタンなど、メモ入力のたびに変わる部分だけを描き直す。 */
function renderChrome(): void {
  const group = currentGroup();
  pageTitle.textContent = group?.label ?? "";
  pageCount.textContent = group ? countText(group) : "";
  const doneCount = group ? countTasks(group.body).done : todos.filter((t) => t.done).length;
  clearDoneButton.hidden = doneCount === 0;
  clearDoneButton.textContent = `済みを削除 (${doneCount})`;
}

function renderHint(): void {
  const text =
    page === null
      ? HINT_TEXT
      : vimMode === "insert"
        ? EDITOR_HINT_TEXT
        : vimVisual
          ? EDITOR_VISUAL_HINT_TEXT
          : EDITOR_NORMAL_HINT_TEXT;
  hint.textContent = displayKeys(text);
}

function render(): void {
  if (page !== null && !currentGroup()) page = null; // 表示中のグループが消えていたらトップへ
  const inGroup = page !== null;
  document.body.classList.toggle("in-group", inGroup);
  pageHeader.hidden = !inGroup;
  inputRow.hidden = inGroup;
  list.hidden = inGroup;
  editorWrap.hidden = !inGroup;
  renderHint();
  renderChrome();
  if (inGroup) return;

  const rs = rows();
  if (selected >= rs.length) selected = rs.length - 1; // 空なら -1 になる
  list.replaceChildren(
    ...rs.map((r, i) => (r.kind === "group" ? renderGroup(r.group, i) : renderTodo(r.todo, i))),
  );
  document.body.classList.toggle("list-mode", selected >= 0);
  document.body.classList.toggle("editing", editing);
  input.placeholder = groupMode ? "新しいグループ名" : "今やること・考えていること";
  document.body.classList.toggle("group-mode", groupMode);
  groupModeButton.setAttribute("aria-checked", String(groupMode));
  const sel = list.children[selected] as HTMLElement | undefined;
  sel?.scrollIntoView({ block: "nearest" });
}

function setSelected(i: number): void {
  selected = i;
  render();
}

// ---- pages ---------------------------------------------------------------

/** 表示中のページの主な入力欄 (トップは入力欄、グループはメモ) にフォーカスする。 */
function focusCurrent(): void {
  if (page !== null) editor.focus();
  else input.focus();
}

/**
 * グループのメモを開く。null でトップに戻る。
 * 戻ったときは元のグループのカードを選択する。
 */
function openPage(id: string | null): void {
  if (editing) commitEdit();
  if (renamingPage) commitPageRename(false);
  flushSave();
  const from = page;
  page = id;
  selected = -1;
  groupMode = false;
  input.value = "";
  const group = currentGroup();
  if (group) {
    editor.value = group.body;
    // 空のメモ (作ったばかりのグループなど) はすぐ書けるよう挿入モードで開く
    setVimMode(group.body === "" ? "insert" : "normal", editor.value.length);
  }
  render();
  if (id === null && from !== null) {
    const i = rows().findIndex((r) => r.kind === "group" && r.group.id === from);
    if (i >= 0) setSelected(i);
  }
  list.scrollTop = 0;
  if (group) {
    editor.scrollTop = editor.scrollHeight;
    syncMirrorScroll();
    revealCursor();
  }
  focusCurrent();
}

// ---- actions (top) -------------------------------------------------------

function addFromInput(): void {
  const text = input.value.trim();
  input.value = "";
  if (!text) {
    // 入力が空のとき、選択中がグループならそのメモを開く
    const row = rows()[selected];
    if (row?.kind === "group") openPage(row.group.id);
    else if (selected >= 0) setSelected(-1);
    return;
  }
  selected = -1;

  // 作成モードなら入力全体が、そうでなければ #名前 の記法がグループ名
  const label = groupMode ? text : parseGroupLabel(text);
  if (label !== null) {
    const group: Group = { id: crypto.randomUUID(), label, createdAt: Date.now(), body: "" };
    groups.push(group);
    save();
    openPage(group.id); // 作ったらそのままメモを書けるよう開く
    return;
  }

  const todo: Todo = { id: crypto.randomUUID(), text, done: false, createdAt: Date.now() };
  todos.push(todo);
  render();
  list.querySelector(`[data-id="${todo.id}"]`)?.scrollIntoView({ block: "nearest" });
  save();
}

function setGroupMode(on: boolean): void {
  groupMode = on;
  render();
}

function toggleSelected(): void {
  const row = rows()[selected];
  if (row?.kind !== "todo") return;
  row.todo.done = !row.todo.done;
  render();
  save();
}

/**
 * 選択中の行を削除する。TODO はチェック済みのときだけ削除する。
 * グループは常に削除でき、メモ (中の TODO を含む) もまとめて消える。
 */
function deleteSelected(): void {
  const row = rows()[selected];
  if (!row) return;
  if (row.kind === "todo") {
    if (!row.todo.done) return;
    todos = todos.filter((t) => t !== row.todo);
  } else {
    groups = groups.filter((g) => g !== row.group);
  }
  // 削除後は同じ位置 (末尾を超えたら最後の行) を選択し直す。空なら -1 になる
  setSelected(Math.min(selected, rows().length - 1));
  save();
}

function editInput(): HTMLInputElement | null {
  return list.querySelector<HTMLInputElement>("input.edit");
}

function startEdit(caretAtStart = false): void {
  if (!rows()[selected] || editing) return;
  editing = true;
  render();
  const edit = editInput();
  if (!edit) return;
  edit.focus();
  const n = caretAtStart ? 0 : edit.value.length;
  edit.setSelectionRange(n, n);
}

/** 編集内容を確定してリストモードに戻る。空にされた場合は元のテキストを保つ。 */
function commitEdit(): void {
  if (!editing) return;
  const edit = editInput();
  const row = rows()[selected];
  editing = false;
  if (edit && row) {
    const text = edit.value.trim();
    if (row.kind === "todo" && text && text !== row.todo.text) {
      row.todo.text = text;
      save();
    } else if (row.kind === "group" && text && text !== row.group.label) {
      row.group.label = text;
      save();
    }
  }
  render();
  input.focus();
}

function cancelEdit(): void {
  if (!editing) return;
  editing = false;
  render();
  input.focus();
}

/** 表示中のページの済み TODO (メモでは - [x] 行) をすべて削除する。 */
function clearDone(): void {
  const group = currentGroup();
  if (group) {
    const body = removeDoneTasks(group.body);
    if (body === group.body) return;
    replaceEditorRange(0, editor.value.length, body, Math.min(editor.selectionStart, body.length));
    return;
  }
  if (!todos.some((t) => t.done)) return;
  todos = todos.filter((t) => !t.done);
  render(); // selected は範囲外なら render が詰める
  save();
}

// ---- rename (group page) -------------------------------------------------

/** グループ (メモ) 表示中、見出しのグループ名をその場で編集し始める。 */
function startPageRename(): void {
  const group = currentGroup();
  if (!group || renamingPage) return;
  renamingPage = true;
  pageTitleEdit.value = group.label;
  pageTitle.hidden = true;
  pageTitleEdit.hidden = false;
  pageTitleEdit.focus();
  pageTitleEdit.select();
}

function endPageRename(refocus: boolean): void {
  renamingPage = false;
  pageTitleEdit.hidden = true;
  pageTitle.hidden = false;
  renderChrome();
  if (refocus) editor.focus();
}

/** グループ名の編集を確定する。空にされた場合は元の名前を保つ。 */
function commitPageRename(refocus = true): void {
  if (!renamingPage) return;
  const group = currentGroup();
  const label = pageTitleEdit.value.trim();
  if (group && label && label !== group.label) {
    group.label = label;
    save();
  }
  endPageRename(refocus);
}

function cancelPageRename(): void {
  if (!renamingPage) return;
  endPageRename(true);
}

// ---- editor (group memo) -------------------------------------------------

function onEditorInput(): void {
  const group = currentGroup();
  if (!group) return;
  group.body = editor.value;
  renderMirror();
  renderChrome();
  scheduleSave();
}

/**
 * textarea の下の層に同じテキストを描き、タスク行の `- [ ]` をチェックボックスにする。
 * 文字はそのまま (透明にして) 残すので、折り返し位置は textarea と一致する。
 */
function renderMirror(): void {
  // ノーマルモードのカーソル (ブロック) もこの層に描く
  const cursor = vimMode === "insert" ? -1 : vimVisual ? visualCursor : editor.selectionStart;
  /** value の at 文字目から始まる文字列 s のノード。カーソルがあればその 1 文字を囲む。 */
  const seg = (s: string, at: number): Node[] => {
    if (cursor < at || cursor >= at + s.length) return [document.createTextNode(s)];
    const i = cursor - at;
    const code = s.charCodeAt(i);
    const len = code >= 0xd800 && code <= 0xdbff && i + 1 < s.length ? 2 : 1;
    const span = document.createElement("span");
    span.className = "vim-cursor";
    span.textContent = s.slice(i, i + len);
    return [document.createTextNode(s.slice(0, i)), span, document.createTextNode(s.slice(i + len))];
  };
  const nodes: Node[] = [];
  let at = 0;
  editor.value.split("\n").forEach((line, i) => {
    if (i > 0) nodes.push(document.createTextNode("\n"));
    const task = parseTaskLine(line);
    if (!task) {
      nodes.push(...seg(line, at));
    } else {
      const check = document.createElement("span");
      check.className = "md-check" + (task.done ? " done" : "");
      check.dataset.line = String(i);
      check.append(...seg(task.marker, at + task.indent.length));
      const rest = document.createElement("span");
      if (task.done) rest.className = "md-task-done";
      rest.append(...seg(task.rest, at + task.indent.length + task.marker.length));
      nodes.push(...seg(task.indent, at), check, rest);
    }
    // 空行 (と行末) のカーソルは幅を取らない要素で描く
    if (cursor === at + line.length) {
      const span = document.createElement("span");
      span.className = "vim-cursor eol";
      span.textContent = "\u200b";
      nodes.push(span);
    }
    at += line.length + 1;
  });
  // 末尾の改行の分も高さを確保する (pre-wrap は最後の空行を高さに含めないため)
  nodes.push(document.createTextNode("\n\u200b"));
  editorMirror.replaceChildren(...nodes);
  syncMirrorScroll();
}

function syncMirrorScroll(): void {
  editorMirror.scrollTop = editor.scrollTop;
}

/** ノーマルモードのカーソルが見えるようにメモをスクロールする。 */
function revealCursor(): void {
  const el = editorMirror.querySelector<HTMLElement>(".vim-cursor");
  if (!el) return;
  const margin = 8;
  const top = el.offsetTop;
  const bottom = top + el.offsetHeight;
  if (top < editor.scrollTop + margin) editor.scrollTop = Math.max(0, top - margin);
  else if (bottom > editor.scrollTop + editor.clientHeight - margin)
    editor.scrollTop = bottom - editor.clientHeight + margin;
  syncMirrorScroll();
}

/**
 * メモの Vim のモードを切り替える。pos を渡すとキャレット (カーソル) をそこに置く。
 * ノーマルモードでは textarea を readOnly にし、キー入力・IME・貼り付けで文字が入らないようにする。
 */
function setVimMode(mode: "normal" | "insert", pos = editor.selectionStart): void {
  vimMode = mode;
  vimVisual = null;
  vim.reset();
  editor.readOnly = mode === "normal";
  document.body.classList.toggle("vim-normal", mode === "normal");
  renderVimModeLabel();
  const c = mode === "normal" ? normalCursor(editor.value, pos) : pos;
  editor.setSelectionRange(c, c);
  renderHint();
  renderMirror();
  if (mode === "normal") revealCursor();
}

function renderVimModeLabel(): void {
  const label = vimMode === "insert" ? "INSERT" : vimVisual === "char" ? "VISUAL" : vimVisual === "line" ? "V-LINE" : "NORMAL";
  vimModeLabel.textContent = label;
  vimModeLabel.classList.toggle("insert", vimMode === "insert");
  vimModeLabel.classList.toggle("visual", vimMode === "normal" && vimVisual !== null);
}

/** undo / redo。readOnly の間は効かないので一時的に外す。 */
function editorHistory(command: "undo" | "redo"): void {
  const ro = editor.readOnly;
  editor.readOnly = false;
  editor.focus();
  document.execCommand(command);
  editor.readOnly = ro;
}

const vim = new Vim({
  text: () => editor.value,
  cursor: () => editor.selectionStart,
  setCursor: (pos) => {
    editor.setSelectionRange(pos, pos);
    renderMirror();
    revealCursor();
  },
  replace: (start, end, text) => replaceEditorRange(start, end, text),
  insert: (pos) => setVimMode("insert", pos),
  undo: () => editorHistory("undo"),
  redo: () => editorHistory("redo"),
  toggleTasks: (start, end) => {
    editor.setSelectionRange(start, end);
    // 1 行・キャレットのみなら mapSelectedLines が行末からの位置を保つので、カーソルは同じ文字の上に残る
    mapSelectedLines(toggleTaskLine);
    const c = normalCursor(editor.value, editor.selectionStart);
    editor.setSelectionRange(c, c);
    renderMirror();
  },
  setVisual: (kind, start, end, cursor) => {
    const changed = kind !== vimVisual;
    vimVisual = kind;
    visualCursor = cursor;
    // ビジュアルモードの範囲は textarea の選択で表示する。抜けたら選択を畳む
    editor.setSelectionRange(start, end, kind && cursor < Math.max(start, end - 1) ? "backward" : "forward");
    if (changed) {
      renderVimModeLabel();
      renderHint();
    }
    renderMirror();
    revealCursor();
  },
  leave: () => openPage(null),
});

/** 画面上の座標にある、メモのチェックボックス (下の層) を返す。 */
function checkboxAt(x: number, y: number): HTMLElement | undefined {
  return document
    .elementsFromPoint(x, y)
    .find((el): el is HTMLElement => el instanceof HTMLElement && el.classList.contains("md-check"));
}

/** line 行目のタスクのチェックを切り替える。キャレット・選択範囲はそのまま保つ。 */
function toggleTaskAt(line: number): void {
  const lines = editor.value.split("\n");
  const task = parseTaskLine(lines[line] ?? "");
  if (!task) return;
  let pos = task.checkAt;
  for (let i = 0; i < line; i++) pos += lines[i].length + 1;
  const { selectionStart, selectionEnd } = editor;
  const scroll = editor.scrollTop;
  replaceEditorRange(pos, pos + 1, task.done ? " " : "x", selectionStart, selectionEnd);
  editor.scrollTop = scroll;
  syncMirrorScroll();
}

/**
 * メモの [start, end) を text に置き換え、キャレットを caret (省略時は挿入末尾) に置く。
 * execCommand を使うと Cmd+Z で取り消せる。使えない環境では setRangeText で代用する。
 */
function replaceEditorRange(start: number, end: number, text: string, caret?: number, caretEnd?: number): void {
  if (start === end && text === "") return;
  editor.focus();
  // ノーマルモード (readOnly) からの編集も通す
  const ro = editor.readOnly;
  editor.readOnly = false;
  editor.setSelectionRange(start, end);
  const ok = text === "" ? document.execCommand("delete") : document.execCommand("insertText", false, text);
  if (!ok) {
    editor.setRangeText(text, start, end, "end");
    onEditorInput();
  }
  editor.readOnly = ro;
  const c = caret ?? start + text.length;
  editor.setSelectionRange(c, caretEnd ?? c);
}

/** pos を含む行の先頭位置。 */
function lineStartAt(v: string, pos: number): number {
  return pos <= 0 ? 0 : v.lastIndexOf("\n", pos - 1) + 1;
}

/** 選択範囲 (キャレットのみならその行) を含む行全体の範囲。 */
function selectedLines(): { start: number; end: number; lines: string[] } {
  const v = editor.value;
  const start = lineStartAt(v, editor.selectionStart);
  // 選択が次の行の先頭ちょうどで終わっている場合、その行は含めない
  const selEnd =
    editor.selectionEnd > editor.selectionStart && v[editor.selectionEnd - 1] === "\n"
      ? editor.selectionEnd - 1
      : editor.selectionEnd;
  let end = v.indexOf("\n", selEnd);
  if (end === -1) end = v.length;
  return { start, end, lines: v.slice(start, end).split("\n") };
}

/** 各行に fn を適用する。キャレットのみの場合は行末からの位置を保つ。 */
function mapSelectedLines(fn: (line: string) => string): void {
  const { start, end, lines } = selectedLines();
  const next = lines.map(fn).join("\n");
  if (next === editor.value.slice(start, end)) return;
  if (editor.selectionStart === editor.selectionEnd && lines.length === 1) {
    const fromEnd = end - editor.selectionStart;
    const caret = Math.max(start, start + next.length - fromEnd);
    replaceEditorRange(start, end, next, caret);
  } else {
    replaceEditorRange(start, end, next, start, start + next.length);
  }
}

/** Enter: 箇条書き・TODO の記号を次の行に引き継ぐ。処理したら true。 */
function continueList(): boolean {
  if (editor.selectionStart !== editor.selectionEnd) return false;
  const caret = editor.selectionStart;
  const v = editor.value;
  const start = lineStartAt(v, caret);
  let end = v.indexOf("\n", caret);
  if (end === -1) end = v.length;
  const cont = listContinuation(v.slice(start, end));
  if (!cont || caret < start + cont.prefix.length) return false;
  if (cont.empty) {
    // 中身の無い項目で Enter したら記号を消してリストを終える
    replaceEditorRange(start, end, "");
    return true;
  }
  replaceEditorRange(caret, caret, "\n" + cont.next);
  return true;
}

/**
 * 行頭で `-` + スペースを打ったら `- [ ] ` に置き換えてチェックボックスにする。
 * 日本語入力中の `ー` / `－` と全角スペースも同じ扱い。直後の Cmd+Z で `- ` に戻せる。
 */
function expandTaskShorthand(e: InputEvent): void {
  if (vimMode !== "insert" || e.isComposing || !e.data || !/[ \u3000]$/.test(e.data)) return;
  if (editor.selectionStart !== editor.selectionEnd) return;
  const caret = editor.selectionStart;
  const start = lineStartAt(editor.value, caret);
  const m = /^(\s*)[-－ー][ \u3000]$/.exec(editor.value.slice(start, caret));
  if (!m) return;
  replaceEditorRange(start, caret, `${m[1]}- [ ] `);
}

function indentLines(outdent: boolean): void {
  mapSelectedLines((line) => {
    if (!outdent) return INDENT + line;
    if (line.startsWith(INDENT)) return line.slice(INDENT.length);
    return line.replace(/^[ \t]/, "");
  });
}

// ---- help ----------------------------------------------------------------

const isMac = /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS/.test(navigator.userAgent);

/** ⌘⇧⌫ 表記を macOS 以外向けに Ctrl+Shift+Backspace 形式へ直す。 */
function displayKey(k: string): string {
  if (isMac) return k;
  return k
    .replace("⌘", "Ctrl+")
    .replace("⇧", "Shift+")
    .replace("⌥", "Alt+")
    .replace("⌫", "Backspace");
}

function renderHelp(): void {
  helpBody.replaceChildren(
    ...HELP_SECTIONS.flatMap(({ title, rows }) => {
      const h = document.createElement("h3");
      h.textContent = title;
      const table = document.createElement("table");
      for (const [keys, action] of rows) {
        const tr = table.insertRow();
        const kc = tr.insertCell();
        kc.className = "keys";
        for (const k of keys.split(" ")) {
          const kbd = document.createElement("kbd");
          kbd.textContent = displayKey(k);
          kc.append(kbd, " ");
        }
        tr.insertCell().textContent = action;
      }
      return [h, table];
    }),
  );
}

function isHelpOpen(): boolean {
  return !help.hidden;
}

function setHelpOpen(open: boolean): void {
  help.hidden = !open;
  document.body.classList.toggle("help-open", open);
  helpButton.setAttribute("aria-expanded", String(open));
}

/** ヒント文などの ⌘ ⇧ ⌫ 表記を、macOS 以外では Ctrl+ / Shift+ / Backspace に直す。 */
function displayKeys(text: string): string {
  if (isMac) return text;
  return text.replaceAll("⌘", "Ctrl+").replaceAll("⇧", "Shift+").replaceAll("⌥", "Alt+").replaceAll("⌫", "Backspace");
}

function hideWindow(): void {
  flushSave();
  void win.hide();
}

function focusInput(): void {
  if (selected !== -1) setSelected(-1);
  input.focus();
  const n = input.value.length;
  input.setSelectionRange(n, n);
}

// ---- keyboard ------------------------------------------------------------

// フォーカスは常に入力欄に置き、「リスト内の選択」は仮想的に扱う。
// こうすると文字キーで即入力に戻れ、日本語 IME も自然に動く。
// macOS の WKWebView (Safari 系) は IME の変換確定 Enter を
// compositionend の「後」に isComposing=false / keyCode=229 で keydown 発火する。
// そのため isComposing だけでは弾けず、keyCode 229 と直前の compositionend も見る。
// IME が有効な間は Space や文字キーも keyCode=229 で届くので、
// 229 の判定は Enter に限定する (Space でのチェック切替や文字入力を妨げないため)。
//
// 対象要素の IME 状態を追跡し、「この keydown は IME に処理させて無視すべきか」を返す関数を作る。
function imeGuard(el: HTMLElement): (e: KeyboardEvent) => boolean {
  let composing = false;
  let composedAt = 0;
  el.addEventListener("compositionstart", () => {
    composing = true;
  });
  el.addEventListener("compositionend", () => {
    composing = false;
    composedAt = performance.now();
  });
  return (e) => {
    if (e.isComposing || composing) return true;
    // 変換確定の Enter (keyCode 229 / compositionend 直後) は無視する
    return e.key === "Enter" && (e.keyCode === 229 || performance.now() - composedAt < 50);
  };
}

/**
 * 入力欄・メモ共通のキー (ヘルプ・済み削除・ウィンドウを隠す)。処理したら true。
 * ヘルプ表示中は Esc で閉じるだけ。それ以外のキーはヘルプを閉じて通常どおり処理する。
 */
function handleCommonKeys(e: KeyboardEvent): boolean {
  if (isHelpShortcut(e)) {
    e.preventDefault();
    setHelpOpen(!isHelpOpen());
    return true;
  }
  if (isHelpOpen()) {
    setHelpOpen(false);
    if (e.key === "Escape") {
      e.preventDefault();
      return true;
    }
  }
  if (isClearDoneShortcut(e)) {
    e.preventDefault();
    clearDone();
    return true;
  }
  // Cmd+W / Ctrl+W でも終了せず隠す
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "w") {
    e.preventDefault();
    hideWindow();
    return true;
  }
  return false;
}

let spaceToggledAt = 0;
/** リストモードで入力途中のカウント (5j など) と、2 打目を待つキー (gg / dd)。 */
let listCountText = "";
let listPending: "g" | "d" | null = null;

function listCount(): number | null {
  return listCountText === "" ? null : Number(listCountText);
}
const shouldIgnoreForIme = imeGuard(input);

input.addEventListener("keydown", (e) => {
  if (shouldIgnoreForIme(e)) return;
  if (handleCommonKeys(e)) return;

  if (e.key === "Escape") {
    e.preventDefault();
    // グループ作成モード中はモード解除だけ
    if (groupMode) setGroupMode(false);
    else hideWindow();
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    addFromInput();
    return;
  }

  if (selected === -1) {
    // 入力欄モード
    if (e.key === "ArrowDown" && rows().length > 0) {
      e.preventDefault();
      setSelected(0);
    }
    return;
  }

  // リストモード (Vim 風のキーも使える)
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const last = rows().length - 1;
  if (listPending !== null) {
    const pend = listPending;
    listPending = null;
    e.preventDefault();
    if (pend === "g" && e.key === "g") setSelected(listCount() === null ? 0 : Math.min(listCount()! - 1, last));
    else if (pend === "d" && e.key === "d") deleteSelected();
    listCountText = "";
    return;
  }
  if (/^[1-9]$/.test(e.key) || (e.key === "0" && listCountText !== "")) {
    e.preventDefault();
    listCountText += e.key;
    return;
  }
  if (e.key === "g" || e.key === "d") {
    e.preventDefault();
    listPending = e.key;
    return;
  }
  const count = listCount();
  listCountText = "";
  const n = count ?? 1;
  switch (e.key) {
    case "ArrowDown":
    case "j":
      e.preventDefault();
      setSelected(Math.min(selected + n, last));
      return;
    case "ArrowUp":
    case "k":
      e.preventDefault();
      if (selected - n < 0) focusInput();
      else setSelected(selected - n);
      return;
    case "G":
      e.preventDefault();
      setSelected(count === null ? last : Math.min(count - 1, last));
      return;
    case "l": {
      e.preventDefault();
      const row = rows()[selected];
      if (row?.kind === "group") openPage(row.group.id);
      return;
    }
    case "i":
    case "I":
    case "a":
    case "A":
      e.preventDefault();
      startEdit(e.key === "i" || e.key === "I");
      return;
    case "o":
    case "O":
      e.preventDefault();
      focusInput();
      return;
    case "x":
      e.preventDefault();
      deleteSelected();
      return;
    case " ":
      e.preventDefault();
      // IME 有効時に同じ Space の keydown が二重に届くことがあるので、直後の再発火は無視する
      if (performance.now() - spaceToggledAt < 30) return;
      spaceToggledAt = performance.now();
      toggleSelected();
      return;
    case "ArrowRight":
      e.preventDefault();
      deleteSelected();
      return;
    case "ArrowLeft":
      e.preventDefault();
      startEdit();
      return;
    default:
      // 割り当てのない文字キーや Backspace は入力欄に入れない (戻るのは o / ↑ / k)
      if (e.key.length === 1 || e.key === "Backspace") e.preventDefault();
  }
});

// IME オンのまま文字を打った場合は keydown を止めきれないので、確定した時点で入力欄モードに戻す
input.addEventListener("compositionend", (e) => {
  if (selected >= 0 && !editing && e.data.trim() !== "") setSelected(-1);
});

// リストモードで IME 経由のスペース (全角含む) が入力欄に挿入されてしまった場合の保険。
// keydown を preventDefault できなかったときは、挿入された 1 文字を取り除いてチェックを切り替える。
input.addEventListener("input", (e) => {
  const ev = e as InputEvent;
  if (selected < 0 || ev.isComposing) return;
  if (ev.data !== " " && ev.data !== "\u3000") return;
  if (!ev.inputType.startsWith("insert") || ev.inputType === "insertFromPaste") return;
  const pos = input.selectionStart ?? input.value.length;
  input.value = input.value.slice(0, pos - 1) + input.value.slice(pos);
  input.setSelectionRange(pos - 1, pos - 1);
  // 通常は直前の keydown 側で切り替え済み。IME の確定は keydown から遅れて届くので窓は広めに取る。
  // keydown が一切来なかった場合だけここで切り替える。
  if (performance.now() - spaceToggledAt > 500) {
    spaceToggledAt = performance.now();
    toggleSelected();
  }
});

// メモのキー操作。IME の変換中 (変換確定の Enter を含む) は何もしない
const shouldIgnoreEditorForIme = imeGuard(editor);
editor.addEventListener("keydown", (e) => {
  if (shouldIgnoreEditorForIme(e)) return;
  if (handleCommonKeys(e)) return;

  if (e.key === "F2") {
    e.preventDefault();
    startPageRename();
    return;
  }
  if (isToggleTaskShortcut(e)) {
    e.preventDefault();
    if (vimMode === "normal") vim.key({ key: " ", ctrlKey: false, metaKey: false, altKey: false });
    else mapSelectedLines(toggleTaskLine);
    return;
  }
  if (vimMode === "normal") {
    if (vim.key(e)) e.preventDefault();
    return;
  }
  // 挿入モード: Esc (Ctrl+[) でノーマルモードへ。Vim と同じくカーソルは 1 文字左に戻る
  if (e.key === "Escape" || (e.ctrlKey && !e.metaKey && !e.altKey && e.key === "[")) {
    e.preventDefault();
    const pos = editor.selectionStart;
    setVimMode("normal", pos > lineStart(editor.value, pos) ? pos - 1 : pos);
    return;
  }
  if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (continueList()) e.preventDefault();
    return;
  }
  if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    indentLines(e.shiftKey);
  }
});
editor.addEventListener("input", (e) => {
  onEditorInput();
  expandTaskShorthand(e as InputEvent);
});
editor.addEventListener("scroll", syncMirrorScroll);
// ノーマルモードではクリックでもカーソル (ブロック) を動かす。行末より右には置かない。
// ドラッグ・ダブルクリックで範囲を選んだらビジュアルモードにする
editor.addEventListener("mouseup", () => {
  if (vimMode !== "normal") return;
  if (editor.selectionStart !== editor.selectionEnd) {
    vim.selectRange(editor.selectionStart, editor.selectionEnd);
    return;
  }
  const c = normalCursor(editor.value, editor.selectionStart);
  editor.setSelectionRange(c, c);
  renderMirror();
});
document.addEventListener("selectionchange", () => {
  if (vimMode === "normal" && page !== null && document.activeElement === editor) renderMirror();
});
// 外から貼り付けた Markdown の箇条書きは TODO (チェックボックス) に変換して挿入する
editor.addEventListener("paste", (e) => {
  if (vimMode === "normal") {
    e.preventDefault(); // ノーマルモードでは貼り付けない (p / P を使う)
    return;
  }
  const raw = e.clipboardData?.getData("text/plain");
  if (!raw) return;
  const { selectionStart: start, selectionEnd: end, value } = editor;
  // 行の途中に貼り付ける場合、1 行目は行頭にならないので変換しない
  const atLineStart = value.slice(lineStartAt(value, start), start).trim() === "";
  const text = raw.replace(/\r\n?/g, "\n");
  const converted = bulletsToTasks(text, !atLineStart);
  if (converted === text) return;
  e.preventDefault();
  replaceEditorRange(start, end, converted);
});
// チェックボックスのクリックでチェックを切り替える (キャレットは動かさない)
editor.addEventListener("mousedown", (e) => {
  if (e.button === 0) vim.cancelVisual(); // クリックで選び直すので、いったんビジュアルモードを抜ける
  const box = checkboxAt(e.clientX, e.clientY);
  if (!box || e.button !== 0) return;
  e.preventDefault();
  toggleTaskAt(Number(box.dataset.line));
});
editor.addEventListener("mousemove", (e) => {
  editor.classList.toggle("over-checkbox", !!checkboxAt(e.clientX, e.clientY));
});

// 編集欄のキー操作。要素は render のたびに作り直されるので list に委譲する。
list.addEventListener("keydown", (e) => {
  const edit = e.target as HTMLElement;
  if (!(edit instanceof HTMLInputElement) || !edit.classList.contains("edit")) return;
  if (editImeGuards.get(edit)?.(e)) return;
  if (e.key === "Enter") {
    e.preventDefault();
    commitEdit();
  } else if (e.key === "Escape") {
    e.preventDefault();
    cancelEdit();
  }
});
// 編集中にフォーカスが外れた場合 (クリックなど) は確定扱いにする
list.addEventListener("focusout", (e) => {
  if (editing && (e.target as HTMLElement).classList?.contains("edit")) commitEdit();
});

// グループ名の編集欄のキー操作
const shouldIgnoreTitleForIme = imeGuard(pageTitleEdit);
pageTitleEdit.addEventListener("keydown", (e) => {
  if (shouldIgnoreTitleForIme(e)) return;
  if (e.key === "Enter") {
    e.preventDefault();
    commitPageRename();
  } else if (e.key === "Escape") {
    e.preventDefault();
    cancelPageRename();
  }
});
// フォーカスが外れた場合 (ウィンドウが隠れるなど) は確定扱いにする
pageTitleEdit.addEventListener("blur", () => commitPageRename(false));

// 何かの拍子にフォーカスが外れても、表示中のページの入力欄 / メモへ戻す (編集中は編集欄に留める)
document.addEventListener("focusin", (e) => {
  if (editing || renamingPage) return;
  const want = page !== null ? editor : input;
  if (e.target !== want) want.focus();
});
backButton.addEventListener("click", () => openPage(null));
groupModeButton.addEventListener("click", () => {
  setGroupMode(!groupMode);
  focusInput();
});
clearDoneButton.addEventListener("click", () => {
  clearDone();
  focusCurrent();
});
helpButton.addEventListener("click", () => {
  setHelpOpen(!isHelpOpen());
  focusCurrent();
});
// パネルの外側 (背景) をクリックしたら閉じる。パネル内のクリックは何もしない
help.addEventListener("click", (e) => {
  if (e.target === help) setHelpOpen(false);
});
document.addEventListener("mousedown", (e) => {
  // ヘルプ表示中はリストが隠れているので項目のトグルはしない
  if (isHelpOpen()) {
    e.preventDefault();
    return;
  }
  // メモ表示中: メモ内・グループ名の編集欄のクリックは既定動作 (キャレット移動・選択) に任せ、
  // グループ名のクリックはその編集を始める。それ以外ではフォーカスを動かさない
  if (page !== null) {
    if (e.target === editor || e.target === pageTitleEdit) return;
    e.preventDefault();
    if (e.target === pageTitle && e.button === 0) startPageRename();
    return;
  }
  // 編集欄内のクリックはキャレット移動などの既定動作に任せる
  if ((e.target as HTMLElement).classList?.contains("edit")) return;
  // 編集中に他をクリックしたら、選択を動かす前に編集を確定する
  commitEdit();
  // クリックしても構わないが、フォーカスは入力欄に留める
  const li = (e.target as HTMLElement).closest<HTMLElement>("li.todo, li.group");
  // グループの × はそのグループを削除する
  if ((e.target as HTMLElement).closest(".group-delete") && li?.dataset.index !== undefined) {
    e.preventDefault();
    setSelected(Number(li.dataset.index));
    deleteSelected();
    input.focus();
    return;
  }
  e.preventDefault();
  if (li?.dataset.index !== undefined) {
    // TODO はクリックでチェックを切り替え、グループはそのメモを開く
    const row = rows()[Number(li.dataset.index)];
    if (row?.kind === "group") {
      openPage(row.group.id);
      return;
    }
    setSelected(Number(li.dataset.index));
    toggleSelected();
  }
  input.focus();
});
document.addEventListener("contextmenu", (e) => e.preventDefault());
window.addEventListener("beforeunload", flushSave);

// ---- window lifecycle ----------------------------------------------------

async function main(): Promise<void> {
  renderHelp();
  ({ todos, groups } = await loadData());
  render();
  input.focus();

  // Rust 側がウィンドウを表示したとき
  await listen("quicktodo://shown", () => {
    setHelpOpen(false);
    if (page !== null) editor.focus();
    else focusInput();
  });
  await win.onFocusChanged(({ payload: focused }) => {
    // フォーカスを失うとウィンドウが隠れるので、書きかけのメモはここで保存する
    if (!focused) {
      flushSave();
      return;
    }
    const edit = editing ? editInput() : renamingPage ? pageTitleEdit : null;
    if (edit) edit.focus();
    else focusCurrent();
  });

  // 描画完了を Rust 側に通知 (これ以前にホットキーが押された場合は Rust が待ってから表示する)
  await emit("quicktodo://ready");
}

void main();
