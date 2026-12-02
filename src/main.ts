import { getCurrentWindow } from "@tauri-apps/api/window";
import { emit, listen } from "@tauri-apps/api/event";
import {
  HELP_SECTIONS,
  HINT_TEXT,
  isClearDoneShortcut,
  isCycleTargetKey,
  isHelpShortcut,
  parseGroupLabel,
} from "./config";
import { loadData, saveData, type Group, type Todo } from "./store";

const win = getCurrentWindow();

const input = document.getElementById("input") as HTMLInputElement;
const targetChip = document.getElementById("target") as HTMLElement;
const list = document.getElementById("list") as HTMLUListElement;
const hint = document.getElementById("hint") as HTMLElement;
const clearDoneButton = document.getElementById("clear-done") as HTMLButtonElement;
const helpButton = document.getElementById("help-button") as HTMLButtonElement;
const help = document.getElementById("help") as HTMLElement;
const helpBody = document.getElementById("help-body") as HTMLElement;
const groupModeButton = document.getElementById("group-mode") as HTMLButtonElement;

let todos: Todo[] = [];
let groups: Group[] = [];
/** 選択中の行インデックス (rows() の添字)。-1 は入力欄モード。 */
let selected = -1;
/** 入力欄から追加するときの追加先グループ id。null はグループなし。 */
let target: string | null = null;
/** 選択中の行をインライン編集中かどうか。編集中はフォーカスが編集欄に移る。 */
let editing = false;
/** オンの間は入力欄の Enter で TODO ではなくグループを作る。作成したら自動でオフに戻る。 */
let groupMode = false;
/** 編集欄ごとの IME 判定関数。要素は render のたびに作り直されるので要素に紐づける。 */
const editImeGuards = new WeakMap<HTMLInputElement, (e: KeyboardEvent) => boolean>();

// ---- rows ----------------------------------------------------------------

/** 画面上の 1 行。グループなしの TODO → (グループ見出し → その TODO) × グループ数 の順に並ぶ。 */
type Row = { kind: "todo"; todo: Todo } | { kind: "group"; group: Group };

function groupOf(t: Todo): Group | undefined {
  return t.groupId === undefined ? undefined : groups.find((g) => g.id === t.groupId);
}

function rows(): Row[] {
  const out: Row[] = todos.filter((t) => !groupOf(t)).map((todo) => ({ kind: "todo", todo }));
  for (const group of groups) {
    out.push({ kind: "group", group });
    for (const todo of todos) if (todo.groupId === group.id) out.push({ kind: "todo", todo });
  }
  return out;
}

/** 行が属するグループ id (見出し行ならそのグループ)。グループなしは null。 */
function rowGroupId(row: Row): string | null {
  if (row.kind === "group") return row.group.id;
  return groupOf(row.todo)?.id ?? null;
}

function save(): void {
  void saveData({ todos, groups });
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
  li.className = "group" + (i === selected ? " selected" : "") + (g.id === target ? " target" : "");
  li.dataset.index = String(i);

  if (editing && i === selected) {
    li.append(makeEdit(g.label));
    return li;
  }

  const label = document.createElement("span");
  label.className = "text label";
  label.textContent = g.label;

  const members = todos.filter((t) => t.groupId === g.id);
  const count = document.createElement("span");
  count.className = "count";
  count.textContent = `${members.filter((t) => !t.done).length}/${members.length}`;

  li.append(label, count);
  return li;
}

function renderTodo(t: Todo, i: number): HTMLLIElement {
  const li = document.createElement("li");
  li.className =
    "todo" + (t.done ? " done" : "") + (i === selected ? " selected" : "") + (groupOf(t) ? " grouped" : "");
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

function render(): void {
  if (target !== null && !groups.some((g) => g.id === target)) target = null;
  const rs = rows();
  if (selected >= rs.length) selected = rs.length - 1; // 空なら -1 になる
  list.replaceChildren(
    ...rs.map((r, i) => (r.kind === "group" ? renderGroup(r.group, i) : renderTodo(r.todo, i))),
  );
  document.body.classList.toggle("list-mode", selected >= 0);
  document.body.classList.toggle("editing", editing);

  const targetGroup = groups.find((g) => g.id === target);
  targetChip.hidden = !targetGroup;
  targetChip.textContent = targetGroup?.label ?? "";
  input.placeholder = groupMode
    ? "新しいグループ名"
    : targetGroup
      ? `${targetGroup.label} に追加`
      : "今やること・考えていること";
  document.body.classList.toggle("group-mode", groupMode);
  groupModeButton.setAttribute("aria-checked", String(groupMode));

  const doneCount = todos.filter((t) => t.done).length;
  clearDoneButton.hidden = doneCount === 0;
  clearDoneButton.textContent = `済みを削除 (${doneCount})`;
  const sel = list.children[selected] as HTMLElement | undefined;
  sel?.scrollIntoView({ block: "nearest" });
}

/** 行を選択する。選択した行のグループがそのまま追加先になる。 */
function setSelected(i: number): void {
  selected = i;
  const row = rows()[i];
  if (row) target = rowGroupId(row);
  render();
}

// ---- actions -------------------------------------------------------------

function addFromInput(): void {
  const text = input.value.trim();
  input.value = "";
  if (!text) {
    if (selected >= 0) setSelected(-1);
    return;
  }
  selected = -1;

  // グループ作成モードなら入力全体がグループ名。そうでなければ #名前 の記法を見る
  const label = groupMode ? text : parseGroupLabel(text);
  if (label !== null) {
    const group: Group = { id: crypto.randomUUID(), label, createdAt: Date.now() };
    groups.push(group);
    target = group.id;
    groupMode = false;
    render();
    list.querySelector(".group.target")?.scrollIntoView({ block: "nearest" });
    save();
    return;
  }

  const todo: Todo = { id: crypto.randomUUID(), text, done: false, createdAt: Date.now() };
  if (target !== null) todo.groupId = target;
  todos.push(todo);
  render();
  list.querySelector(`[data-id="${todo.id}"]`)?.scrollIntoView({ block: "nearest" });
  save();
}

/** 追加先グループを グループなし → 各グループ の順に巡回する。 */
function setGroupMode(on: boolean): void {
  groupMode = on;
  render();
}

function cycleTarget(dir: 1 | -1): void {
  const ids: (string | null)[] = [null, ...groups.map((g) => g.id)];
  const cur = Math.max(0, ids.indexOf(target));
  target = ids[(cur + dir + ids.length) % ids.length];
  selected = -1;
  render();
  list.querySelector(".group.target")?.scrollIntoView({ block: "nearest" });
}

function toggleSelected(): void {
  const row = rows()[selected];
  if (row?.kind !== "todo") return;
  row.todo.done = !row.todo.done;
  render();
  save();
}

/**
 * 選択中の行を削除する。TODO はチェック済みのときだけ、
 * グループは未完了の TODO が無いときだけ (中の済み TODO ごと) 削除する。
 */
function deleteSelectedIfDone(): void {
  const row = rows()[selected];
  if (!row) return;
  if (row.kind === "todo") {
    if (!row.todo.done) return;
    todos = todos.filter((t) => t !== row.todo);
  } else {
    const id = row.group.id;
    if (todos.some((t) => t.groupId === id && !t.done)) return;
    todos = todos.filter((t) => t.groupId !== id);
    groups = groups.filter((g) => g !== row.group);
  }
  // 削除後は同じ位置 (末尾を超えたら最後の行) を選択し直す。空なら -1 になる
  const rs = rows();
  setSelected(Math.min(selected, rs.length - 1));
  save();
}

function editInput(): HTMLInputElement | null {
  return list.querySelector<HTMLInputElement>("input.edit");
}

function startEdit(): void {
  if (!rows()[selected] || editing) return;
  editing = true;
  render();
  const edit = editInput();
  if (!edit) return;
  edit.focus();
  const n = edit.value.length;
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

function clearDone(): void {
  if (!todos.some((t) => t.done)) return;
  todos = todos.filter((t) => !t.done);
  render(); // selected は範囲外なら render が詰める
  save();
}

// ---- help ----------------------------------------------------------------

const isMac = /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS/.test(navigator.userAgent);

/** ⌘⇧⌫ 表記を macOS 以外向けに Ctrl+Shift+Backspace 形式へ直す。 */
function displayKey(k: string): string {
  if (isMac) return k;
  return k
    .replace("⌘", "Ctrl+")
    .replace("⇧", "Shift+")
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

function hideWindow(): void {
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

let spaceToggledAt = 0;
const shouldIgnoreForIme = imeGuard(input);

input.addEventListener("keydown", (e) => {
  if (shouldIgnoreForIme(e)) return;

  if (isHelpShortcut(e)) {
    e.preventDefault();
    setHelpOpen(!isHelpOpen());
    return;
  }
  if (isHelpOpen()) {
    // ヘルプ表示中は Esc で閉じるだけ。それ以外のキーはヘルプを閉じて通常どおり処理する
    setHelpOpen(false);
    if (e.key === "Escape") {
      e.preventDefault();
      return;
    }
  }

  if (e.key === "Escape") {
    e.preventDefault();
    // グループ作成モード中の Esc はモードを解除するだけ
    if (groupMode) setGroupMode(false);
    else hideWindow();
    return;
  }
  if (isClearDoneShortcut(e)) {
    e.preventDefault();
    clearDone();
    return;
  }
  // Cmd+W / Ctrl+W でも終了せず隠す
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "w") {
    e.preventDefault();
    hideWindow();
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    addFromInput();
    return;
  }
  if (isCycleTargetKey(e)) {
    e.preventDefault();
    cycleTarget(e.shiftKey ? -1 : 1);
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

  // リストモード
  switch (e.key) {
    case "ArrowDown":
      e.preventDefault();
      if (selected < rows().length - 1) setSelected(selected + 1);
      return;
    case "ArrowUp":
      e.preventDefault();
      if (selected === 0) focusInput();
      else setSelected(selected - 1);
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
      deleteSelectedIfDone();
      return;
    case "ArrowLeft":
      e.preventDefault();
      startEdit();
      return;
    default:
      // 文字キーや Backspace など入力欄を編集するキーは入力欄モードに戻して既定動作に任せる
      if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key.length === 1 || e.key === "Backspace")) {
        setSelected(-1);
      }
  }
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

// 何かの拍子にフォーカスが外れても入力欄へ戻す (編集中は編集欄に留める)
document.addEventListener("focusin", (e) => {
  if (editing) return;
  if (e.target !== input) input.focus();
});
groupModeButton.addEventListener("click", () => {
  setGroupMode(!groupMode);
  focusInput();
});
clearDoneButton.addEventListener("click", () => {
  clearDone();
  input.focus();
});
helpButton.addEventListener("click", () => {
  setHelpOpen(!isHelpOpen());
  input.focus();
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
  // 編集欄内のクリックはキャレット移動などの既定動作に任せる
  if ((e.target as HTMLElement).classList?.contains("edit")) return;
  // 編集中に他をクリックしたら、選択を動かす前に編集を確定する
  commitEdit();
  // クリックしても構わないが、フォーカスは入力欄に留める
  const li = (e.target as HTMLElement).closest<HTMLElement>("li.todo, li.group");
  e.preventDefault();
  if (li?.dataset.index !== undefined) {
    // TODO はクリックでチェックを切り替え、グループ見出しは選択 (= 追加先に) するだけ
    setSelected(Number(li.dataset.index));
    toggleSelected();
  }
  input.focus();
});
document.addEventListener("contextmenu", (e) => e.preventDefault());

// ---- window lifecycle ----------------------------------------------------

async function main(): Promise<void> {
  hint.textContent = HINT_TEXT;
  renderHelp();
  ({ todos, groups } = await loadData());
  render();
  input.focus();

  // Rust 側がウィンドウを表示したとき
  await listen("quicktodo://shown", () => {
    setHelpOpen(false);
    focusInput();
  });
  await win.onFocusChanged(({ payload: focused }) => {
    if (!focused) return;
    const edit = editing ? editInput() : null;
    if (edit) edit.focus();
    else input.focus();
  });

  // 描画完了を Rust 側に通知 (これ以前にホットキーが押された場合は Rust が待ってから表示する)
  await emit("quicktodo://ready");
}

void main();
