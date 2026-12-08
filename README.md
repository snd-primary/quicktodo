# quicktodo

自分専用の、常駐型・キーボード専用の最小 TODO アプリ。
「今やっていること・考えていること」を思いついた瞬間に書き出し、チェックして、まとめて消す。それ以外の機能は持たない。

- Tauri v2 + Vite + vanilla TypeScript (UI フレームワークなし)
- 起動時はウィンドウを出さずトレイに常駐。グローバルホットキーで表示/非表示をトグル
- macOS / Windows 対応

## ホットキー

| キー | 状態 | 動作 |
|---|---|---|
| `Cmd/Ctrl+Shift+Space` | グローバル | ウィンドウの表示/非表示をトグル |
| `Enter` | 入力欄 | 入力内容を末尾に追加 (前後の空白は除去、空なら無視) |
| `#名前` + `Enter` | 入力欄 | グループ「名前」を作成し、そのメモを開く (全角 `＃` も可) |
| 「グループ」スイッチ | 入力欄の右 | グループ作成モードをオン/オフ。オンの間は `Enter` で入力内容をそのままグループ名として作成し、作成後は自動でオフに戻る。オン中の `Esc` はモード解除のみ |
| `↓` | 入力欄 | リストの先頭項目を選択 |
| `↑` / `↓` / `k` / `j` | リスト | 選択を上下に移動。先頭で `↑` / `k` を押すと入力欄に戻る。`5j` のように数字で回数を指定できる |
| `gg` / `G` | リスト | 先頭 / 末尾を選択 |
| `Enter` / `l` | リスト (グループ選択中) | そのグループのメモを開く。グループのカードのクリックでも同じ |
| `Space` | リスト | 選択中項目のチェックをトグル |
| `→` / `x` / `dd` | リスト | 選択中項目がチェック済みなら削除 (未チェックなら何もしない)。グループの場合はグループを削除する (確認なし)。メモは中の TODO も含めてすべて消える。グループのカードの `×` ボタンのクリックでも同じ |
| `←` / `i` / `a` | リスト | 選択中項目のテキスト / グループ名をその場で編集 (`i` はキャレットを先頭、それ以外は末尾に置く) |
| `o` | リスト | 入力欄に戻る |
| `Enter` | 編集中 | 編集内容を確定 (前後の空白は除去、空なら元のまま) |
| `Esc` | 編集中 | 編集を取り消す |
| 上記以外の文字キー | リスト | 何もしない (入力欄には入らない)。IME オンで文字を確定した場合は入力欄に戻る |
| `Cmd/Ctrl+Shift+Backspace` | どこでも | 表示中のページのチェック済み項目 (メモでは `- [x]` 行) をすべて削除 (確認なし)。最下部の「済みを削除 (N)」ボタンのクリックでも同じ |
| `Cmd/Ctrl+/` | どこでも | ショートカット一覧 (ヘルプ) を開閉。最下部の「?」ボタンのクリックでも同じ。表示中は `Esc` か背景クリックで閉じ、他のキーは閉じてそのまま通常操作になる |
| `-` + `Space` | メモ (行頭) | `- [ ] ` に置き換えて TODO (チェックボックス) にする。日本語入力の `ー` / `－` と全角スペースでも可。直後の `Cmd/Ctrl+Z` でただの `- ` に戻る |
| 貼り付け | メモ | 貼り付けたテキストの箇条書き行 (`- ` / `* ` / `+ `、字下げした行も) を `- [ ] ` 形式の TODO に変換して挿入する。既に `- [ ]` / `- [x]` の行や見出し・区切り線はそのまま。直後の `Cmd/Ctrl+Z` で貼り付け自体を取り消せる |
| `Cmd/Ctrl+Enter` | メモ | 現在行 (選択中なら各行) のチェックを切り替え。`- [ ]` / `- [x]` 以外の行は `- [ ]` を付けて TODO にする |
| `Enter` | メモ | 箇条書き (`- [ ]` / `-` / `1.`) の行なら記号を次の行に引き継ぐ。中身の無い項目で押すと記号を消して終える |
| `Tab` / `Shift+Tab` | メモ | 現在行 (選択中なら各行) を字下げ / 字下げ解除 (半角スペース 2 つ) |
| `Esc` / `Ctrl+[` | メモ (挿入モード) | ノーマルモードに切り替える |
| `Esc` | メモ (ノーマルモード、ヘルプ表示中を除く) | トップに戻る (入力途中のコマンドがあれば取り消すだけ)。左上の `‹` ボタンのクリックでも同じ |
| `Esc` | トップ (編集中・ヘルプ表示中・グループ作成モード中を除く) | ウィンドウを隠す |
| `Cmd+W` / `×` / `Alt+F4` | ウィンドウ | 終了せず隠す |

アプリの終了はトレイメニューの「終了」からのみ行う。

### メモの Vim モード

メモには Vim 風のノーマルモード・挿入モード・ビジュアルモードがある。上部のバッジ (`NORMAL` / `INSERT` / `VISUAL` / `V-LINE`) が今のモード。中身のあるメモはノーマルモード、空のメモは挿入モードで開く。上の表の「メモ」の操作 (`-` + `Space`、貼り付け、`Enter`、`Tab`) は挿入モードでのもの。

ノーマルモードでは textarea を readOnly にして文字が入らないようにし、カーソルは下の層 (`renderMirror()`) にブロックで描く。キーの解釈は `src/vim.ts`。IME がオンのままだとキーが届かないことがあるので、ノーマルモードでは英数入力にしておく。

| キー | 動作 |
|---|---|
| `i` `a` `I` `A` `o` `O` | 挿入モードへ。`o` / `O` は箇条書き・TODO の行なら記号を引き継ぐ |
| `h` `j` `k` `l` / 矢印 | 移動。前に数字を付けると回数指定 (`3j` など) |
| `w` `b` `e` `W` `B` `E` | 単語単位で移動 (ひらがな・カタカナ・漢字の切れ目でも止まる) |
| `0` `^` `$` `gg` `G` | 行頭 / 行頭の文字 / 行末 / 先頭行 / 最終行 (`数字G` でその行) |
| `f` `t` `F` `T` `;` `,` | 行内の文字へ移動 / 繰り返し |
| `d` `c` `y` `>` `<` + 移動 | 削除 / 変更 / コピー / 字下げ / 字下げ解除 (`dw`, `c$`, `yj` など)。2 回打つと行単位、`iw` / `aw` で単語 |
| `x` `X` `D` `C` `s` `S` `Y` | 1 文字削除 / 前の文字を削除 / 行末まで削除 / 行末まで変更 / 1 文字変更 / 行を変更 / 行をコピー |
| `p` `P` | 貼り付け (アプリ内のレジスタから。システムのクリップボードとは別) |
| `r` `J` `~` | 1 文字置換 / 行を連結 / 大文字・小文字を反転 |
| `u` / `Ctrl+r` | 元に戻す / やり直し |
| `Space` | 現在行のチェックを切り替え (`Cmd/Ctrl+Enter` と同じ) |
| `v` / `V` | ビジュアルモード (文字単位 / 行単位) |

ビジュアルモードの選択範囲は textarea の選択として表示し、ブロックカーソルは動く側の端に描く。ノーマルモードでマウスで範囲を選んでも (ドラッグ・ダブルクリック) ビジュアルモードになる。

| キー (ビジュアルモード) | 動作 |
|---|---|
| 移動キー | 選択範囲を広げる / 狭める (ノーマルモードの移動はすべて使える) |
| `iw` `aw` | 選択を単語に合わせる |
| `o` | 選択範囲の反対側の端に移る |
| `d` `x` / `y` / `c` `s` | 削除 / コピー / 変更 |
| `D` `X` / `Y` / `C` `S` `R` | 選択した行ごと削除 / コピー / 変更 |
| `>` `<` `J` | 字下げ / 字下げ解除 / 行を連結 |
| `~` `u` `U` | 大文字・小文字を反転 / 小文字に / 大文字に |
| `r` + 文字 | 選択範囲の文字をすべて置き換え |
| `p` `P` | レジスタの内容で置き換え (`p` は消した内容をレジスタに入れる、`P` は入れない) |
| `Space` / `Cmd/Ctrl+Enter` | 選択した各行のチェックを切り替え |
| `Esc` / `v` / `V` | ビジュアルモードを抜ける (`v` と `V` は互いに切り替え) |

矩形選択 (`Ctrl+v`)、`.` (繰り返し)、`:` コマンド、マクロは無い。
ウィンドウがフォーカスを失うと自動で隠れる (定数で OFF にできる)。

### グループ

TODO はグループ (プロジェクト) にまとめられる。グループはいくつでも作れる。

- トップには上からグループのカード (`未完了数/全体数` 付き)、続いてグループなしの TODO が並ぶ
- グループをクリック (または選択して `Enter`) すると、そのグループのメモ (Markdown のテキスト) に切り替わる。上部にグループ名と `‹` (戻る) ボタンが出る
- メモでは `- [ ] やること` の行が TODO (行頭で `-` + スペースを打つと `- [ ] ` になる)、`- [x] やること` が済み。`- [ ]` / `- [x]` の部分はチェックボックスとして表示され、クリックでチェックを切り替えられる (済みの行は取り消し線)。カードの件数はこの行を数える (中身の無い `- [ ]` は数えない)。それ以外の行は自由なメモ (見出しなどの装飾はしない)
- メモの表示は、文字を透明にした textarea の下に同じテキストを描いた層を重ね、`- [ ]` の位置にチェックボックスを描いている (`src/main.ts` の `renderMirror()`)。2 つの層のフォント・余白・折り返しの指定は `src/style.css` で揃えてあり、片方だけ変えると表示と入力位置がずれる
- メモは入力のたびに自動保存する (ページを離れる・ウィンドウが隠れるときは即保存)
- グループの作成・削除はトップで行う。作成するとそのままそのメモが開く
- グループ名の変更はトップで選択して `←`、またはメモ表示中に上部のグループ名をクリック (`F2` でも可)。`Enter` で確定、`Esc` で取り消し (空にした場合は元の名前のまま)
- 「済みを削除」は表示中のページの済み項目だけを消す
- 表示中のページはウィンドウを隠しても保持する (アプリ再起動でトップに戻る)

## ダウンロード

ビルド済みの成果物は [Releases](https://github.com/snd-primary/quicktodo/releases) から取得できる。

- macOS (Apple Silicon): `quicktodo_<ver>_aarch64.dmg`
- macOS (Intel): `quicktodo_<ver>_x64.dmg`
- Windows: `quicktodo_<ver>_x64-setup.exe` または `quicktodo_<ver>_x64_en-US.msi`

署名・公証はしていない。macOS で「開発元を検証できない」と出る場合は、Finder で右クリック →「開く」で起動するか、`xattr -dr com.apple.quarantine /Applications/quicktodo.app` を実行する。Windows で SmartScreen が出る場合は「詳細情報」→「実行」。

### リリースの作り方

`v` で始まるタグを push すると、GitHub Actions (`.github/workflows/release.yml`) が macOS (arm64 / x64) と Windows (x64) をビルドし、同名の Release に成果物を添付して公開する。

```sh
# package.json / src-tauri/tauri.conf.json / src-tauri/Cargo.toml の version を揃えて上げてから
git tag v0.1.0
git push origin v0.1.0
```

Actions タブから手動実行 (`workflow_dispatch`) した場合は `tauri.conf.json` の version から `v<version>` のタグ・Release を作る。

## ビルド手順

### 必要なもの

- Node.js 20+ / npm
- Rust (stable) — <https://rustup.rs>
- macOS: Xcode Command Line Tools (`xcode-select --install`)
- Windows: Visual Studio Build Tools (C++ ワークロード) と WebView2 ランタイム

### 開発

```sh
npm install
npm run dev:app
```

`dev:app` は `src-tauri/tauri.dev.conf.json` で identifier を `com.snd.quicktodo.dev` に差し替えて起動する。インストール済みのアプリとは別のデータディレクトリ (macOS なら `~/Library/Application Support/com.snd.quicktodo.dev/`) を使うので、普段使いのデータには触れない。

- 素の `npm run tauri dev` は本番と同じ identifier になるため、起動時にエラーで止める
- ウィンドウ表示のショートカットは `Cmd/Ctrl+Shift+Alt+Space` (本番と同時に起動できるように)。トレイのツールチップは「quicktodo (dev)」
- ログイン時自動起動の登録は行わない (開発用バイナリのパスが登録されるのを避けるため)

### リリースビルド

```sh
npm install
npm run tauri build
```

成果物は `src-tauri/target/release/bundle/` 以下に生成される。

- macOS: `macos/quicktodo.app`, `dmg/quicktodo_0.1.0_aarch64.dmg`
- Windows: `nsis/quicktodo_0.1.0_x64-setup.exe`, `msi/quicktodo_0.1.0_x64_en-US.msi`

`src-tauri/Cargo.toml` の `[profile.release]` は `opt-level = "s"`, `lto = true`, `codegen-units = 1`, `strip = true`, `panic = "abort"` を指定している。

### ビルドサイズ (macOS arm64, 2026-09-26 時点)

| 成果物 | サイズ |
|---|---|
| `target/release/quicktodo` (実行ファイル単体) | 3.4 MB (3,420,080 bytes) |
| `bundle/macos/quicktodo.app` | 3.3 MB |
| `bundle/dmg/quicktodo_0.1.0_aarch64.dmg` | 1.6 MB (1,616,165 bytes) |

Rust 1.98.1 / Tauri 2.11 / macOS 26 (Apple Silicon) でのビルド。Windows 版のサイズは未計測。

## 保存ファイルの場所

`tauri-plugin-store` を使い、アプリデータディレクトリ直下の `todos.json` に保存する。

| OS | パス |
|---|---|
| macOS | `~/Library/Application Support/com.snd.quicktodo/todos.json` |
| Windows | `%APPDATA%\com.snd.quicktodo\todos.json` |

```json
{
  "version": 3,
  "groups": [{ "id": "g…", "label": "仕事", "createdAt": 1758800000000, "body": "# メモ\n- [ ] やること\n- [x] 済んだこと" }],
  "todos": [{ "id": "…", "text": "…", "done": false, "createdAt": 1758800000000 }]
}
```

`todos` はトップ (グループなし) の TODO、`groups[].body` はグループのメモ。古い形式は起動時に変換して保存し直す。version 1 はそのまま全件トップの TODO になり、version 2 のグループに属する TODO (`groupId` 付き) はそのグループのメモ末尾に `- [ ]` / `- [x]` 行として移る。

トップの TODO・グループは追加・チェック・削除・編集のたびに即時保存する。
ファイルが無ければ空リストで起動する。JSON として壊れている、または `todos` / `groups` が配列でない場合は、起動時に `todos.json.bak` へ退避してから空リストで起動する (既存の `.bak` は上書き)。

同じディレクトリの `.autostart-initialized` は「自動起動を初回に有効化済み」のマーカー。消すと次回起動時に再度有効化する。

## 定数の変更箇所

設定画面は無い。設定値はソース内の定数で持つ。

| 設定 | 場所 | 定数 |
|---|---|---|
| 表示/非表示のグローバルホットキー | `src-tauri/src/lib.rs` | `TOGGLE_SHORTCUT` (`"CommandOrControl+Shift+Space"`) |
| フォーカス喪失時に隠す | `src-tauri/src/lib.rs` | `HIDE_ON_BLUR` (`true`) |
| ログイン時自動起動を初回に有効化 | `src-tauri/src/lib.rs` | `ENABLE_AUTOSTART` (`true`) |
| 保存ファイル名 | `src-tauri/src/lib.rs` と `src/config.ts` | `STORE_FILE` (`"todos.json"`、両方を揃える) |
| チェック済み一括削除のキー判定 | `src/config.ts` | `isClearDoneShortcut()` |
| グループ作成の記法 | `src/config.ts` | `parseGroupLabel()` |
| メモのチェック切り替えのキー判定・自動保存の待ち時間 | `src/config.ts` | `isToggleTaskShortcut()`, `EDITOR_SAVE_DELAY` (300ms) |
| 最下部のヒント文 (メモ表示中) | `src/config.ts` | `EDITOR_HINT_TEXT` |
| ヘルプ開閉のキー判定・ヘルプの内容 | `src/config.ts` | `isHelpShortcut()`, `HELP_SECTIONS` |
| 最下部のヒント文 | `src/config.ts` | `HINT_TEXT` |
| ウィンドウサイズ・常に手前・装飾なし | `src-tauri/tauri.conf.json` | `app.windows[0]` (420×480) |
| トレイメニュー項目 | `src-tauri/src/lib.rs` | `build_tray()` |

ホットキーの書式は `tauri-plugin-global-shortcut` の形式 (`CommandOrControl`, `Shift`, `Alt`, `Super` などを `+` で連結)。

## 実装メモ

- キーボードフォーカスは常に入力欄に置き、「リスト内の選択」は仮想的に扱っている。文字キーで即入力に戻れ、日本語 IME の変換中 (`isComposing`) は Space / Enter をリスト操作として扱わない。
- macOS では `ActivationPolicy::Accessory` で Dock に出ない。Windows では `skipTaskbar` でタスクバーに出ない。
- ホットキーがフロントエンドの初回描画より先に押された場合、Rust 側は描画完了イベント (`quicktodo://ready`) を待ってからウィンドウを表示する。

## 非スコープ

トップの TODO の並べ替え、メモの Markdown の (チェックボックス以外の) 表示装飾、期限・優先度・タグ、検索・フィルタ、同期・通知、設定画面、Undo (メモ内のテキスト編集の `Cmd/Ctrl+Z` を除く) は実装しない。
