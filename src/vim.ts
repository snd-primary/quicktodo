/**
 * メモ (textarea) の Vim ノーマルモード。
 * テキストとカーソルは VimHost 経由で読み書きし、ここではカウント・オペレータ・レジスタなどの状態だけを持つ。
 * 位置はすべて textarea の value の添字 (UTF-16 単位)。
 */
import { listContinuation } from "./markdown";

export interface VimHost {
  text(): string;
  cursor(): number;
  /** ノーマルモードのカーソルを置く (pos は normalCursor で補正済み)。 */
  setCursor(pos: number): void;
  /** [start, end) を text に置き換える。Cmd+Z / u で取り消せる編集として行う。 */
  replace(start: number, end: number, text: string): void;
  /** 挿入モードに入り、キャレットを pos に置く。 */
  insert(pos: number): void;
  undo(): void;
  redo(): void;
  /** [start, end] にかかる各行のチェックを切り替える。 */
  toggleTasks(start: number, end: number): void;
  /**
   * ビジュアルモードの表示を更新する。kind が null ならビジュアルモードを抜けた。
   * [start, end) が選択範囲、cursor がブロックカーソルを描く位置 (動く側の端)。
   */
  setVisual(kind: VisualKind | null, start: number, end: number, cursor: number): void;
  /** 何も入力途中でないときの Esc。 */
  leave(): void;
}

export type KeyInput = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">;

export const INDENT = "  ";

export type VisualKind = "char" | "line";

type Op = "d" | "c" | "y" | ">" | "<";
type Motion = { pos: number; linewise?: boolean; inclusive?: boolean };
type Range = { start: number; end: number; linewise: boolean };
type Find = { kind: "f" | "F" | "t" | "T"; ch: string };

const OPS = new Set<string>(["d", "c", "y", ">", "<"]);
const VERTICAL = new Set(["j", "k"]);
const KEY_ALIASES: Record<string, string> = {
  ArrowLeft: "h",
  ArrowDown: "j",
  ArrowUp: "k",
  ArrowRight: "l",
  Backspace: "h",
  Home: "0",
  End: "$",
};

// ---- text helpers ----------------------------------------------------------

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

function nextPos(v: string, p: number): number {
  return isHigh(v.charCodeAt(p)) && isLow(v.charCodeAt(p + 1)) ? p + 2 : p + 1;
}

function prevPos(v: string, p: number): number {
  return p >= 2 && isLow(v.charCodeAt(p - 1)) && isHigh(v.charCodeAt(p - 2)) ? p - 2 : p - 1;
}

export function lineStart(v: string, p: number): number {
  return p <= 0 ? 0 : v.lastIndexOf("\n", p - 1) + 1;
}

export function lineEnd(v: string, p: number): number {
  const i = v.indexOf("\n", p);
  return i === -1 ? v.length : i;
}

/** 行の最後の文字の位置 (空行なら行頭)。ノーマルモードのカーソルはここより右に行かない。 */
function lastCharOf(v: string, p: number): number {
  const s = lineStart(v, p);
  const e = lineEnd(v, p);
  return e > s ? prevPos(v, e) : s;
}

/** ノーマルモードで置ける位置に補正する (行末の改行の上やサロゲートペアの途中には置かない)。 */
export function normalCursor(v: string, p: number): number {
  p = Math.max(0, Math.min(p, v.length));
  if (p > 0 && isLow(v.charCodeAt(p)) && isHigh(v.charCodeAt(p - 1))) p--;
  return Math.min(p, lastCharOf(v, p));
}

/** 行頭から空白を飛ばした位置 (空白だけの行なら行末)。 */
function firstNonBlankRaw(v: string, p: number): number {
  let i = lineStart(v, p);
  const e = lineEnd(v, p);
  while (i < e && (v[i] === " " || v[i] === "\t")) i++;
  return i;
}

function firstNonBlank(v: string, p: number): number {
  return Math.min(firstNonBlankRaw(v, p), lastCharOf(v, p));
}

function lineIndexAt(v: string, p: number): number {
  let n = 0;
  for (let i = v.indexOf("\n"); i !== -1 && i < p; i = v.indexOf("\n", i + 1)) n++;
  return n;
}

function lineStartOfIndex(v: string, line: number): number {
  let s = 0;
  for (let k = 0; k < line; k++) {
    const i = v.indexOf("\n", s);
    if (i === -1) return s;
    s = i + 1;
  }
  return s;
}

function lineCount(v: string): number {
  return v.split("\n").length;
}

/**
 * 単語の種類。0 は空白。日本語はひらがな・カタカナ・漢字を別の単語として扱う (Vim と同様)。
 * big (W / B / E) では空白以外をすべて同じ種類にする。
 */
function cls(ch: string | undefined, big = false): number {
  if (ch === undefined || /\s/.test(ch)) return 0;
  if (big) return 2;
  if (/\w/.test(ch)) return 2;
  const c = ch.charCodeAt(0);
  if (c < 128) return 1; // 記号
  if (/[　-〿！-／：-＠［-｀｛-･]/.test(ch) && ch !== "々") return 1;
  if (c >= 0x3040 && c <= 0x309f) return 3; // ひらがな
  if ((c >= 0x30a0 && c <= 0x30ff) || (c >= 0xff66 && c <= 0xff9f)) return 4; // カタカナ
  if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || ch === "々") return 5; // 漢字
  return 2;
}

/** w: 次の単語の先頭。空行も 1 単語として止まる。 */
function nextWord(v: string, p: number, big: boolean): number {
  const n = v.length;
  let i = p;
  const c0 = cls(v[i], big);
  if (c0 > 0) while (i < n && cls(v[i], big) === c0) i++;
  while (i < n && cls(v[i], big) === 0) {
    if (v[i] === "\n" && v[i + 1] === "\n") return i + 1;
    i++;
  }
  return i;
}

/** b: 前の単語の先頭。 */
function prevWord(v: string, p: number, big: boolean): number {
  let i = p - 1;
  while (i > 0 && cls(v[i], big) === 0) {
    if (v[i] === "\n" && v[i - 1] === "\n") return i;
    i--;
  }
  if (i <= 0) return 0;
  const c = cls(v[i], big);
  while (i > 0 && cls(v[i - 1], big) === c) i--;
  return i;
}

/** e: 単語の末尾。 */
function endWord(v: string, p: number, big: boolean): number {
  const n = v.length;
  let i = p + 1;
  while (i < n && cls(v[i], big) === 0) i++;
  if (i >= n) return Math.max(0, n - 1);
  const c = cls(v[i], big);
  while (i + 1 < n && cls(v[i + 1], big) === c) i++;
  return i;
}

function swapCase(s: string): string {
  return [...s].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join("");
}

// ---- engine ------------------------------------------------------------------

export class Vim {
  private count = "";
  private op: Op | null = null;
  private opCount: number | null = null;
  /** 続きのキーを待っているコマンド (g / r / f F t T / テキストオブジェクトの i a)。 */
  private pending: string | null = null;
  private lastFind: Find | null = null;
  private register = { text: "", linewise: false };
  /** j / k で保つ列。$ の後は Infinity (行末に付く)。 */
  private wantCol: number | null = null;
  /** ビジュアルモード (v / V)。anchor は固定側の端、vcur は動く側の端 (= カーソル)。 */
  private visual: VisualKind | null = null;
  private anchor = 0;
  private vcur = 0;

  constructor(private host: VimHost) {}

  /** カウントやオペレータの入力途中かどうか。 */
  busy(): boolean {
    return this.count !== "" || this.op !== null || this.pending !== null;
  }

  /** 入力途中のコマンドとビジュアルモードを捨てる (モードの切り替え時に呼ぶ)。表示は呼び出し側で戻す。 */
  reset(): void {
    this.clearPending();
    this.wantCol = null;
    this.visual = null;
  }

  /** マウスで選択した範囲 [start, end) を文字単位のビジュアルモードにする。 */
  selectRange(start: number, end: number): void {
    if (end <= start) return;
    this.clearPending();
    this.visual = "char";
    this.anchor = start;
    this.vcur = normalCursor(this.host.text(), prevPos(this.host.text(), end));
    this.showVisual();
  }

  /** ビジュアルモードを抜ける (クリックでキャレットを動かしたときなど)。カーソルは動かさない。 */
  cancelVisual(): void {
    if (this.visual) this.exitVisual(false);
  }

  /** ノーマルモードのキーを処理する。処理した (既定動作を止めるべき) なら true。 */
  key(e: KeyInput): boolean {
    if (e.metaKey || e.altKey) return false; // Cmd の付くショートカットは呼び出し側に任せる
    let k = e.key;
    if (e.ctrlKey) {
      if (k === "[") k = "Escape";
      else if (k === "r") {
        if (this.visual) return true;
        const n = this.takeCount();
        this.clearPending();
        for (let i = 0; i < n; i++) this.host.redo();
        this.setCursor(this.host.cursor());
        return true;
      } else return false;
    }
    if (k === "Escape") {
      if (this.visual) {
        this.clearPending();
        this.exitVisual(true);
      } else if (this.busy()) this.clearPending();
      else this.host.leave();
      return true;
    }
    if (k === "Shift" || k === "Control" || k === "Alt" || k === "Meta" || k === "CapsLock") return true;
    k = KEY_ALIASES[k] ?? k;

    if (this.pending !== null) {
      const pend = this.pending;
      this.pending = null;
      if (pend === "r") {
        if ([...k].length !== 1) this.clearPending();
        else if (this.visual) this.visualReplaceChar(k);
        else this.replaceChar(k);
        this.clearPending();
      } else if (pend === "i" || pend === "a") {
        const r = k === "w" || k === "W" ? this.textObject(pend, k === "W") : null;
        const op = this.op;
        this.clearPending();
        if (r && this.visual) {
          // ビジュアルモードでは選択をテキストオブジェクトに合わせる
          this.anchor = r.start;
          this.vcur = prevPos(this.host.text(), r.end);
          this.showVisual();
        } else if (r && op) this.apply(op, r, this.cur());
      } else if (pend === "g") {
        if (k === "g") this.runMotion("gg");
        else this.clearPending();
      } else if ([...k].length === 1) {
        this.runMotion(pend + k); // f / F / t / T + 文字
      } else this.clearPending();
      return true;
    }

    if (/^[1-9]$/.test(k) || (k === "0" && this.count !== "")) {
      this.count += k;
      return true;
    }
    if (!VERTICAL.has(k)) this.wantCol = null;
    if (k === "g" || k === "f" || k === "F" || k === "t" || k === "T") {
      this.pending = k;
      return true;
    }

    if (this.visual) {
      if (!this.visualKey(k)) this.runMotion(k);
      return true;
    }

    if (this.op) {
      if (k === this.op) {
        // dd / cc / yy / >> / <<: カウント分の行
        const op = this.op;
        const n = (this.opCount ?? 1) * this.takeCount();
        this.clearPending();
        this.apply(op, this.lines(n), this.host.cursor());
      } else if (k === "i" || k === "a") {
        this.pending = k;
      } else {
        this.runMotion(k);
      }
      return true;
    }

    if (OPS.has(k)) {
      this.op = k as Op;
      this.opCount = this.count === "" ? null : Number(this.count);
      this.count = "";
      return true;
    }
    if (!this.command(k)) this.runMotion(k);
    return true;
  }

  // ---- internals -------------------------------------------------------------

  private clearPending(): void {
    this.count = "";
    this.op = null;
    this.opCount = null;
    this.pending = null;
  }

  /** カーソル位置。ビジュアルモードでは動く側の端。 */
  private cur(): number {
    return this.visual ? this.vcur : this.host.cursor();
  }

  private takeCount(): number {
    const n = this.count === "" ? 1 : Number(this.count);
    this.count = "";
    return n;
  }

  private setCursor(pos: number): void {
    const c = normalCursor(this.host.text(), pos);
    if (this.visual) {
      this.vcur = c;
      this.showVisual();
    } else {
      this.host.setCursor(c);
    }
  }

  // ---- visual mode -------------------------------------------------------------

  /** 選択範囲。文字単位なら両端の文字を含み、行単位なら両端の行全体 (最後の改行は含まない)。 */
  private visualRange(): Range {
    const v = this.host.text();
    const a = Math.min(this.anchor, this.vcur);
    const b = Math.max(this.anchor, this.vcur);
    if (this.visual === "line") return { start: lineStart(v, a), end: lineEnd(v, b), linewise: true };
    return { start: a, end: b < v.length ? nextPos(v, b) : b, linewise: false };
  }

  private showVisual(): void {
    const r = this.visualRange();
    this.host.setVisual(this.visual, r.start, r.end, this.vcur);
  }

  private enterVisual(kind: VisualKind): void {
    this.count = "";
    this.visual = kind;
    this.anchor = this.vcur = this.host.cursor();
    this.showVisual();
  }

  /** ビジュアルモードを抜ける。moveCursor ならカーソルを動く側の端に置く。 */
  private exitVisual(moveCursor: boolean): void {
    const c = this.vcur;
    this.visual = null;
    this.host.setVisual(null, c, c, c);
    if (moveCursor) this.setCursor(c);
  }

  /** 選択範囲を取り出してビジュアルモードを抜ける。linewise なら行単位に広げる。 */
  private takeVisual(linewise = false): Range {
    const v = this.host.text();
    const r = this.visualRange();
    this.exitVisual(false);
    this.count = "";
    if (!linewise || r.linewise) return r;
    return { start: lineStart(v, r.start), end: lineEnd(v, Math.max(r.start, r.end - 1)), linewise: true };
  }

  /** ビジュアルモードのコマンド。該当しなければ false (モーションとして扱う)。 */
  private visualKey(k: string): boolean {
    switch (k) {
      case "v":
      case "V": {
        const kind = k === "v" ? "char" : "line";
        this.count = "";
        if (kind === this.visual) this.exitVisual(true);
        else {
          this.visual = kind;
          this.showVisual();
        }
        return true;
      }
      case "o":
        this.count = "";
        [this.anchor, this.vcur] = [this.vcur, this.anchor];
        this.showVisual();
        return true;
      case "i":
      case "a":
      case "r":
        this.pending = k;
        return true;
      case "d":
      case "x":
      case "y":
      case "c":
      case "s": {
        const op = k === "x" ? "d" : k === "s" ? "c" : k;
        const r = this.takeVisual();
        this.apply(op as Op, r, r.start);
        return true;
      }
      case "D":
      case "X":
      case "Y":
      case "C":
      case "S":
      case "R": {
        const op = k === "D" || k === "X" ? "d" : k === "Y" ? "y" : "c";
        const r = this.takeVisual(true);
        this.apply(op, r, r.start);
        return true;
      }
      case ">":
      case "<": {
        const r = this.takeVisual(true);
        this.apply(k, r, r.start);
        return true;
      }
      case "J": {
        const v = this.host.text();
        const r = this.takeVisual(true);
        const lines = v.slice(r.start, r.end).split("\n").length;
        this.host.setCursor(r.start);
        this.join(Math.max(2, lines));
        return true;
      }
      case "~":
      case "u":
      case "U": {
        const v = this.host.text();
        const r = this.takeVisual();
        const text = v.slice(r.start, r.end);
        const next = k === "u" ? text.toLowerCase() : k === "U" ? text.toUpperCase() : swapCase(text);
        if (next !== text) this.host.replace(r.start, r.end, next);
        this.setCursor(r.start);
        return true;
      }
      case "p":
      case "P":
        this.visualPaste(k === "p");
        return true;
      case " ": {
        const r = this.takeVisual(true);
        this.host.toggleTasks(r.start, r.end);
        return true;
      }
    }
    return false;
  }

  /** 選択範囲をレジスタの内容で置き換える。p なら消した内容をレジスタに入れる (P は入れない)。 */
  private visualPaste(keepDeleted: boolean): void {
    const reg = this.register;
    const v = this.host.text();
    const r = this.takeVisual();
    if (!reg.text) return;
    const deleted = v.slice(r.start, r.end);
    let text: string;
    if (reg.linewise) {
      const body = reg.text.slice(0, -1);
      text = r.linewise ? body : `\n${body}\n`;
    } else {
      text = reg.text;
    }
    this.host.replace(r.start, r.end, text);
    if (keepDeleted) this.register = { text: r.linewise ? deleted + "\n" : deleted, linewise: r.linewise };
    const nv = this.host.text();
    this.setCursor(reg.linewise ? firstNonBlank(nv, r.start + (r.linewise ? 0 : 1)) : r.start + text.length - 1);
  }

  /** 選択範囲の文字 (改行以外) をすべて ch にする。 */
  private visualReplaceChar(ch: string): void {
    const v = this.host.text();
    const r = this.takeVisual();
    const next = [...v.slice(r.start, r.end)].map((c) => (c === "\n" ? c : ch)).join("");
    this.host.replace(r.start, r.end, next);
    this.setCursor(r.start);
  }

  /** カーソル行から n 行分の行単位の範囲。 */
  private lines(n: number): Range {
    const v = this.host.text();
    const p = this.host.cursor();
    const last = Math.min(lineIndexAt(v, p) + n - 1, lineCount(v) - 1);
    return { start: lineStart(v, p), end: lineEnd(v, lineStartOfIndex(v, last)), linewise: true };
  }

  /** オペレータなしで実行するコマンド。該当しなければ false (モーションとして扱う)。 */
  private command(k: string): boolean {
    const v = this.host.text();
    const p = this.host.cursor();
    switch (k) {
      case "x":
        this.opMotion("d", "l");
        return true;
      case "X":
        this.opMotion("d", "h");
        return true;
      case "D":
        this.opMotion("d", "$");
        return true;
      case "C":
        this.opMotion("c", "$");
        return true;
      case "s":
        this.opMotion("c", "l");
        return true;
      case "S":
        this.apply("c", this.lines(this.takeCount()), p);
        return true;
      case "Y":
        this.apply("y", this.lines(this.takeCount()), p);
        return true;
      case "p":
      case "P":
        this.paste(k === "p", this.takeCount());
        return true;
      case "r":
        this.pending = "r";
        return true;
      case "v":
        this.enterVisual("char");
        return true;
      case "V":
        this.enterVisual("line");
        return true;
      case "J":
        this.join(this.takeCount());
        return true;
      case "~":
        this.toggleCase(this.takeCount());
        return true;
      case "o":
      case "O":
        this.count = "";
        this.open(k === "o");
        return true;
      case "i":
        this.count = "";
        this.host.insert(p);
        return true;
      case "a":
        this.count = "";
        this.host.insert(lineEnd(v, p) > p ? nextPos(v, p) : p);
        return true;
      case "I":
        this.count = "";
        this.host.insert(firstNonBlankRaw(v, p));
        return true;
      case "A":
        this.count = "";
        this.host.insert(lineEnd(v, p));
        return true;
      case "u": {
        const n = this.takeCount();
        for (let i = 0; i < n; i++) this.host.undo();
        this.setCursor(this.host.cursor());
        return true;
      }
      case " ":
        this.count = "";
        this.host.toggleTasks(p, p);
        return true;
    }
    return false;
  }

  private opMotion(op: Op, seq: string): void {
    this.op = op;
    this.opCount = null;
    this.runMotion(seq);
  }

  /** モーションを実行する。オペレータ待ちならその範囲にオペレータを適用する。 */
  private runMotion(seq: string): void {
    const c = this.count === "" ? null : Number(this.count);
    const hasCount = c !== null || this.opCount !== null;
    const n = (c ?? 1) * (this.opCount ?? 1);
    const op = this.op;
    this.count = "";
    this.op = null;
    this.opCount = null;
    this.pending = null;

    const v = this.host.text();
    const p = this.cur();
    // cw は ce と同じ (単語の後ろの空白を残す)
    if (op === "c" && (seq === "w" || seq === "W") && cls(v[p]) !== 0) seq = seq === "w" ? "e" : "E";

    const m = this.motion(seq, n, hasCount, op !== null);
    if (!m) return;
    if (!op) {
      this.setCursor(m.pos);
      if (seq === "$") this.wantCol = Infinity;
      return;
    }
    this.wantCol = null;
    const r = this.rangeOf(p, m);
    // dw は行をまたがない (行の最後の単語なら行末まで)
    if ((seq === "w" || seq === "W") && !r.linewise) {
      const le = lineEnd(v, p);
      if (r.end > le && p < le) r.end = le;
    }
    this.apply(op, r, p);
  }

  private motion(seq: string, n: number, hasCount: boolean, forOp: boolean): Motion | null {
    const v = this.host.text();
    const p = this.cur();
    const ls = lineStart(v, p);
    const le = lineEnd(v, p);
    switch (seq) {
      case "h": {
        let q = p;
        for (let i = 0; i < n && q > ls; i++) q = prevPos(v, q);
        return q === p ? null : { pos: q };
      }
      case "l": {
        const lim = forOp ? le : lastCharOf(v, p);
        let q = p;
        for (let i = 0; i < n && q < lim; i++) q = nextPos(v, q);
        return q === p ? null : { pos: Math.min(q, lim) };
      }
      case "j":
        return this.vertical(n);
      case "k":
        return this.vertical(-n);
      case "Enter":
      case "+":
      case "-": {
        const line = lineIndexAt(v, p) + (seq === "-" ? -n : n);
        if (line < 0 || line >= lineCount(v)) return null;
        return { pos: firstNonBlank(v, lineStartOfIndex(v, line)), linewise: true };
      }
      case "0":
        return { pos: ls };
      case "^":
        return { pos: firstNonBlank(v, p) };
      case "$": {
        let e = p;
        for (let i = 1; i < n; i++) {
          const ne = lineEnd(v, e);
          if (ne >= v.length) break;
          e = ne + 1;
        }
        return { pos: lastCharOf(v, e), inclusive: true };
      }
      case "w":
      case "W": {
        let q = p;
        for (let i = 0; i < n; i++) q = nextWord(v, q, seq === "W");
        return { pos: forOp ? q : Math.min(q, v.length) };
      }
      case "b":
      case "B": {
        let q = p;
        for (let i = 0; i < n; i++) q = prevWord(v, q, seq === "B");
        return { pos: q };
      }
      case "e":
      case "E": {
        let q = p;
        for (let i = 0; i < n; i++) q = endWord(v, q, seq === "E");
        return { pos: q, inclusive: true };
      }
      case "G":
      case "gg": {
        const last = lineCount(v) - 1;
        const line = hasCount ? Math.min(n - 1, last) : seq === "G" ? last : 0;
        return { pos: firstNonBlank(v, lineStartOfIndex(v, line)), linewise: true };
      }
      case ";":
      case ",": {
        if (!this.lastFind) return null;
        const { kind, ch } = this.lastFind;
        const rev = { f: "F", F: "f", t: "T", T: "t" } as const;
        return this.find(seq === ";" ? kind : rev[kind], ch, n, true);
      }
    }
    const kind = seq[0];
    if ((kind === "f" || kind === "F" || kind === "t" || kind === "T") && seq.length > 1) {
      this.lastFind = { kind, ch: seq.slice(1) };
      return this.find(kind, seq.slice(1), n, false);
    }
    return null;
  }

  private vertical(d: number): Motion | null {
    const v = this.host.text();
    const p = this.cur();
    const line = lineIndexAt(v, p);
    const target = Math.max(0, Math.min(line + d, lineCount(v) - 1));
    if (target === line) return null;
    if (this.wantCol === null) this.wantCol = p - lineStart(v, p);
    const s = lineStartOfIndex(v, target);
    const last = lastCharOf(v, s);
    return { pos: this.wantCol === Infinity ? last : Math.min(s + this.wantCol, last), linewise: true };
  }

  /** 行内で文字を探す (f F t T)。repeat は ; , での繰り返し (t / T で直前の文字に留まらない)。 */
  private find(kind: Find["kind"], ch: string, n: number, repeat: boolean): Motion | null {
    const v = this.host.text();
    const p = this.cur();
    const ls = lineStart(v, p);
    const le = lineEnd(v, p);
    const forward = kind === "f" || kind === "t";
    const till = kind === "t" || kind === "T";
    let q = p;
    for (let i = 0; i < n; i++) {
      const skip = repeat && till && i === 0 ? 1 : 0;
      const idx = forward ? v.indexOf(ch, q + 1 + skip) : v.lastIndexOf(ch, q - 1 - skip);
      if (idx === -1 || idx < ls || idx >= le) return null;
      q = idx;
    }
    if (till) q = forward ? q - 1 : q + ch.length;
    return { pos: q, inclusive: forward };
  }

  /** iw / aw (iW / aW)。 */
  private textObject(kind: string, big: boolean): Range | null {
    const v = this.host.text();
    const p = this.cur();
    const ls = lineStart(v, p);
    const le = lineEnd(v, p);
    if (ls === le) return null;
    const c = cls(v[p], big);
    let s = p;
    let e = nextPos(v, p);
    while (s > ls && cls(v[s - 1], big) === c) s--;
    while (e < le && cls(v[e], big) === c) e++;
    if (kind === "a") {
      if (c !== 0) {
        // 後ろの空白を含める。無ければ前の空白を含める
        let e2 = e;
        while (e2 < le && cls(v[e2], big) === 0) e2++;
        if (e2 > e) e = e2;
        else while (s > ls && cls(v[s - 1], big) === 0) s--;
      } else {
        // 空白の上なら、空白 + 続く単語
        const c2 = cls(v[e], big);
        while (e < le && c2 !== 0 && cls(v[e], big) === c2) e++;
      }
    }
    return { start: s, end: e, linewise: false };
  }

  private rangeOf(p: number, m: Motion): Range {
    const v = this.host.text();
    const a = Math.min(p, m.pos);
    let b = Math.max(p, m.pos);
    if (m.linewise) return { start: lineStart(v, a), end: lineEnd(v, b), linewise: true };
    if (m.inclusive && b < lineEnd(v, b)) b = nextPos(v, b);
    return { start: a, end: b, linewise: false };
  }

  private apply(op: Op, r: Range, p: number): void {
    const v = this.host.text();
    if (!r.linewise && r.start === r.end && op !== "c") return;
    if (op === "d" || op === "c" || op === "y") {
      const text = v.slice(r.start, r.end);
      this.register = { text: r.linewise ? text + "\n" : text, linewise: r.linewise };
    }
    switch (op) {
      case "y":
        this.setCursor(r.linewise ? (lineStart(v, p) === r.start ? p : r.start) : r.start);
        return;
      case "d": {
        if (!r.linewise) {
          this.host.replace(r.start, r.end, "");
          this.setCursor(r.start);
          return;
        }
        // 行ごと消す。最終行なら前の行の改行を消す
        let { start, end } = r;
        if (end < v.length) end++;
        else if (start > 0) start--;
        this.host.replace(start, end, "");
        const nv = this.host.text();
        this.setCursor(firstNonBlank(nv, Math.min(start, nv.length)));
        return;
      }
      case "c": {
        if (!r.linewise) {
          this.host.replace(r.start, r.end, "");
          this.host.insert(r.start);
          return;
        }
        const indent = /^[ \t]*/.exec(v.slice(r.start, r.end))![0];
        this.host.replace(r.start, r.end, indent);
        this.host.insert(r.start + indent.length);
        return;
      }
      case ">":
      case "<": {
        const next = v
          .slice(r.start, r.end)
          .split("\n")
          .map((line) => {
            if (line === "") return line;
            if (op === ">") return INDENT + line;
            if (line.startsWith(INDENT)) return line.slice(INDENT.length);
            return line.replace(/^[ \t]/, "");
          })
          .join("\n");
        this.host.replace(r.start, r.end, next);
        this.setCursor(firstNonBlank(this.host.text(), r.start));
        return;
      }
    }
  }

  private paste(after: boolean, n: number): void {
    const { text, linewise } = this.register;
    if (!text) return;
    const v = this.host.text();
    const p = this.host.cursor();
    const body = text.repeat(n);
    if (linewise) {
      if (after) {
        const le = lineEnd(v, p);
        this.host.replace(le, le, "\n" + body.slice(0, -1));
        this.setCursor(firstNonBlank(this.host.text(), le + 1));
      } else {
        const ls = lineStart(v, p);
        this.host.replace(ls, ls, body);
        this.setCursor(firstNonBlank(this.host.text(), ls));
      }
      return;
    }
    const at = after && lineEnd(v, p) > p ? nextPos(v, p) : p;
    this.host.replace(at, at, body);
    this.setCursor(prevPos(this.host.text(), at + body.length));
  }

  private replaceChar(ch: string): void {
    const n = this.takeCount();
    const v = this.host.text();
    const p = this.host.cursor();
    const le = lineEnd(v, p);
    let e = p;
    for (let i = 0; i < n; i++) {
      if (e >= le) return; // 足りなければ何もしない
      e = nextPos(v, e);
    }
    this.host.replace(p, e, ch.repeat(n));
    this.setCursor(p + ch.length * (n - 1));
  }

  /** J: 次の行を空白 1 つで連結する (count 行を 1 行に)。 */
  private join(n: number): void {
    const v = this.host.text();
    const p = this.host.cursor();
    const ls = lineStart(v, p);
    let cur = lineEnd(v, p);
    if (cur >= v.length) return;
    let out = v.slice(ls, cur);
    let at = p;
    for (let i = 0; i < Math.max(1, n - 1) && cur < v.length; i++) {
      const ne = lineEnd(v, cur + 1);
      const next = v.slice(cur + 1, ne).replace(/^[ \t]+/, "");
      const sep = next === "" || out === "" || /[ \t]$/.test(out) ? "" : " ";
      at = ls + out.length;
      out += sep + next;
      cur = ne;
    }
    this.host.replace(ls, cur, out);
    this.setCursor(at);
  }

  private toggleCase(n: number): void {
    const v = this.host.text();
    const p = this.host.cursor();
    const le = lineEnd(v, p);
    let e = p;
    for (let i = 0; i < n && e < le; i++) e = nextPos(v, e);
    if (e === p) return;
    this.host.replace(p, e, swapCase(v.slice(p, e)));
    this.setCursor(e);
  }

  /** o / O: 下 (上) に行を開いて挿入モードへ。箇条書き・TODO の行なら記号を引き継ぐ。 */
  private open(below: boolean): void {
    const v = this.host.text();
    const p = this.host.cursor();
    const ls = lineStart(v, p);
    const le = lineEnd(v, p);
    const line = v.slice(ls, le);
    const cont = listContinuation(line);
    const indent = /^[ \t]*/.exec(line)![0];
    // 上に開くときは番号を引き継がない (次の番号になってしまうため)
    const prefix = cont && !cont.empty && (below || !/\d/.test(cont.next)) ? cont.next : indent;
    if (below) {
      this.host.replace(le, le, "\n" + prefix);
      this.host.insert(le + 1 + prefix.length);
    } else {
      this.host.replace(ls, ls, prefix + "\n");
      this.host.insert(ls + prefix.length);
    }
  }
}
