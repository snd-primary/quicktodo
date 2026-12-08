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
 * キーは半角スペース区切りで複数書ける。⌘ ⇧ ⌥ ⌫ は macOS 以外では Ctrl / Shift / Alt / Backspace に置き換えて表示する。
 */
export const HELP_SECTIONS: { title: string; rows: [keys: string, action: string][] }[] = [
  {
    title: "どこでも",
    rows: [
      // 実際の値は src-tauri/src/lib.rs の TOGGLE_SHORTCUT (dev ビルドは Alt 付き)
      [import.meta.env.DEV ? "⌘⇧⌥Space" : "⌘⇧Space", "ウィンドウを表示 / 非表示"],
      ["Esc", "メモ (ノーマル) ならトップに戻る / トップならウィンドウを隠す (ヘルプ・編集中は閉じる / 取り消し)"],
      ["⌘⇧⌫", "表示中のページの済み項目 (メモでは - [x] 行) をすべて削除"],
      ["⌘/", "このヘルプを開閉"],
    ],
  },
  {
    title: "入力欄",
    rows: [
      ["Enter", "入力内容を表示中のページに追加"],
      ["#名前 Enter", "トップでグループを作成して開く (「グループ」スイッチでも可)"],
      ["↓", "リストの先頭を選択 (リストに入ると Vim 風のキーで操作できる)"],
    ],
  },
  {
    title: "リスト",
    rows: [
      ["↑ ↓ k j", "選択を移動 (先頭で ↑ / k は入力欄へ。5j のように数字で回数指定)"],
      ["gg G", "先頭 / 末尾へ"],
      ["Enter l", "選択中のグループを開く"],
      ["Space", "チェックを切り替え"],
      ["← i a", "テキスト / グループ名を編集 (i は先頭、a は末尾から)"],
      ["→ x dd", "済みなら削除 / グループならグループを削除 (メモと TODO もすべて消える)"],
      ["o", "入力欄に戻る"],
    ],
  },
  {
    title: "メモ (共通)",
    rows: [
      ["クリック", "チェックボックスのチェックを切り替え"],
      ["⌘Enter", "現在行のチェックを切り替え (普通の行は TODO にする)"],
      ["F2", "グループ名を変更 (上部のグループ名のクリックでも可)"],
    ],
  },
  {
    title: "メモ (挿入モード)",
    rows: [
      ["Esc Ctrl+[", "ノーマルモードへ"],
      ["- Space", "行頭で打つと TODO (チェックボックス) になる。直後の ⌘Z でただの - に戻す"],
      ["⌘V", "貼り付けた箇条書き (- * +) を TODO に変換"],
      ["Enter", "箇条書き・TODO を次の行に引き継ぐ (空の項目で終了)"],
      ["Tab ⇧Tab", "行の字下げ / 字下げ解除"],
    ],
  },
  {
    title: "メモ (ノーマルモード / Vim)",
    rows: [
      ["Esc", "トップに戻る (入力途中のコマンドがあれば取り消すだけ)"],
      ["i a I A o O", "挿入モードへ (o / O は箇条書き・TODO の記号を引き継ぐ)"],
      ["h j k l", "移動 (矢印キーも可)。数字を前に付けると回数指定"],
      ["w b e W B E", "単語単位で移動"],
      ["0 ^ $ gg G", "行頭 / 行頭の文字 / 行末 / 先頭行 / 最終行 (数字 G でその行)"],
      ["f t F T ; ,", "行内の文字へ移動 / 繰り返し"],
      ["d c y", "削除 / 変更 / コピー + 移動 (dw, c$, yj など)。dd cc yy で行、iw aw で単語"],
      ["x X D C s S Y", "1 文字削除 / 前を削除 / 行末まで削除 / 行末まで変更 / 1 文字変更 / 行を変更 / 行をコピー"],
      ["p P", "貼り付け (アプリ内のレジスタから)"],
      ["r J ~", "1 文字置換 / 行を連結 / 大文字小文字を反転"],
      [">> <<", "字下げ / 字下げ解除"],
      ["u Ctrl+r", "元に戻す / やり直し"],
      ["Space", "現在行のチェックを切り替え"],
      ["v V", "ビジュアルモード (文字単位 / 行単位) で範囲を選ぶ"],
    ],
  },
  {
    title: "メモ (ビジュアルモード)",
    rows: [
      ["移動キー", "選択範囲を広げる / 狭める (h j k l w b e $ gg G f など)"],
      ["iw aw", "選択を単語に合わせる"],
      ["o", "選択範囲の反対側の端に移る"],
      ["d x y c s", "削除 / 削除 / コピー / 変更 / 変更"],
      ["D X Y C S R", "選択した行ごと削除 / 削除 / コピー / 変更 / 変更 / 変更"],
      ["> < J", "字下げ / 字下げ解除 / 行を連結"],
      ["~ u U", "大文字小文字を反転 / 小文字 / 大文字"],
      ["r p P", "全文字を置換 / 貼り付けて置き換え (P は消した内容をレジスタに残さない)"],
      ["Space", "選択した行のチェックを切り替え"],
      ["Esc v V", "ビジュアルモードを抜ける (v と V は互いに切り替え)"],
      ["ドラッグ", "ノーマルモードでマウスで選んでもビジュアルモードになる"],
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
export const HINT_TEXT = "Enter 追加・開く  #名前 グループ  ↑↓/jk 移動  Space チェック  ←/i 編集  →/x 削除  Esc 隠す";

/** グループ (メモ) の挿入モード中に最下部に表示するヒント。 */
export const EDITOR_HINT_TEXT = "- Space で TODO  ⌘Enter でチェック  Tab 字下げ  Esc ノーマルモード";

/** グループ (メモ) のノーマルモード中に最下部に表示するヒント。 */
export const EDITOR_NORMAL_HINT_TEXT = "i/a/o 入力  hjkl 移動  v/V 選択  dd 行削除  u 戻す  Space チェック  Esc 戻る";

/** グループ (メモ) のビジュアルモード中に最下部に表示するヒント。 */
export const EDITOR_VISUAL_HINT_TEXT = "移動キーで範囲を選ぶ  d 削除  y コピー  c 変更  > < 字下げ  Space チェック  Esc 抜ける";
