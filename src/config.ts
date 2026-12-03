/**
 * フロントエンド側の設定値。すべてここで変更する。
 *
 * ウィンドウ表示/非表示のグローバルショートカットと、フォーカス喪失時に隠す挙動は
 * Rust 側 (src-tauri/src/lib.rs) の定数で管理している。
 */

/** 保存ファイル名。アプリデータディレクトリ直下に置かれる。 */
export const STORE_FILE = "todos.json";

/**
 * 保存データのスキーマバージョン。
 * 2 でグループ (groups / todos[].groupId) を追加、3 でグループの中身を Markdown のメモ (groups[].body) に変更。
 */
export const STORE_VERSION = 3 as const;

/** メモ入力後、保存するまでの待ち時間 (ms)。ページを離れる・ウィンドウが隠れるときは即保存する。 */
export const EDITOR_SAVE_DELAY = 300;

/** メモで現在行 (選択範囲の各行) のチェックを切り替えるショートカット (CommandOrControl+Enter) の判定。 */
export function isToggleTaskShortcut(e: KeyboardEvent): boolean {
  return (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === "Enter";
}

/**
 * 入力欄でグループを作成する記法の判定。先頭が # (全角 ＃ も可) ならグループ名として扱い、
 * そのラベルを返す。グループ作成でなければ null。
 */
export function parseGroupLabel(text: string): string | null {
  const m = /^[#＃]\s*(.*)$/.exec(text);
  if (!m) return null;
  const label = m[1].trim();
  return label ? label : null;
}

/** チェック済み項目を一括削除するショートカット (CommandOrControl+Shift+Backspace) の判定。 */
export function isClearDoneShortcut(e: KeyboardEvent): boolean {
  return (e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "Backspace";
}

/** ヘルプ画面を開閉するショートカット (CommandOrControl+/) の判定。 */
export function isHelpShortcut(e: KeyboardEvent): boolean {
  return (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === "/";
}

/**
 * ヘルプ画面に表示するショートカット一覧。表示用の文字列で、実際の判定は各ハンドラにある。
 * キーは半角スペース区切りで複数書ける。⌘ ⇧ ⌫ は macOS 以外では Ctrl / Shift / Backspace に置き換えて表示する。
 */
export const HELP_SECTIONS: { title: string; rows: [keys: string, action: string][] }[] = [
  {
    title: "どこでも",
    rows: [
      // 実際の値は src-tauri/src/lib.rs の TOGGLE_SHORTCUT
      ["⌘⇧Space", "ウィンドウを表示 / 非表示"],
      ["Esc", "グループならトップに戻る / トップならウィンドウを隠す (ヘルプ・編集中は閉じる / 取り消し)"],
      ["⌘⇧⌫", "表示中のページの済み項目 (メモでは - [x] 行) をすべて削除"],
      ["⌘/", "このヘルプを開閉"],
    ],
  },
  {
    title: "入力欄",
    rows: [
      ["Enter", "入力内容を表示中のページに追加"],
      ["#名前 Enter", "トップでグループを作成して開く (「グループ」スイッチでも可)"],
      ["↓", "リストの先頭を選択"],
    ],
  },
  {
    title: "リスト",
    rows: [
      ["↑ ↓", "選択を移動 (先頭で ↑ は入力欄へ)"],
      ["Enter", "選択中のグループを開く"],
      ["Space", "チェックを切り替え"],
      ["←", "テキスト / グループ名を編集"],
      ["→", "済みなら削除 / グループならグループを削除 (メモと TODO もすべて消える)"],
      ["文字キー", "入力欄に戻って入力"],
    ],
  },
  {
    title: "グループ (メモ)",
    rows: [
      ["- Space", "行頭で打つと TODO (チェックボックス) になる。直後の ⌘Z でただの - に戻す"],
      ["クリック", "チェックボックスのチェックを切り替え"],
      ["⌘V", "貼り付けた箇条書き (- * +) を TODO に変換"],
      ["⌘Enter", "現在行のチェックを切り替え (普通の行は TODO にする)"],
      ["Enter", "箇条書き・TODO を次の行に引き継ぐ (空の項目で終了)"],
      ["Tab ⇧Tab", "行の字下げ / 字下げ解除"],
      ["F2", "グループ名を変更 (上部のグループ名のクリックでも可)"],
    ],
  },
  {
    title: "編集中",
    rows: [
      ["Enter", "確定 (空なら元のまま)"],
      ["Esc", "取り消し"],
    ],
  },
];

/** 最下部に表示するヒント。 */
export const HINT_TEXT = "Enter 追加・開く  #名前 グループ  ↑↓ 移動  Space チェック  ← 編集  → 削除  Esc 隠す";

/** グループ (メモ) 表示中に最下部に表示するヒント。 */
export const EDITOR_HINT_TEXT = "- Space で TODO  クリック・⌘Enter でチェック  Tab 字下げ  Esc 戻る";
