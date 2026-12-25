# Vellis

[English](./README.md) | 日本語

Vellis は Markdown・HTML・画像・3D モデル・動画・音声・PDF を開くデスクトップ用ファイルビューアです。Markdown・コード・プレーンテキストは、読んでいるその場で編集できます。

AI ツールはさまざまな種類のファイルを扱うようになりました。Vellis はそれらのファイルを1か所に集めて、入力を用意するとき・出力を確認するとき・単にファイルを開きたいときに、ブラウズして中身を確かめられるようにします。

## 機能

### 開けるもの

- **Markdown** — GitHub Flavored Markdown に対応。表・タスクリスト・脚注・打ち消し線・`> [!NOTE]` 形式のアラートは GitHub と同じ見た目で表示されます。コードブロックは Shiki でシンタックスハイライトされます。アラートは View ▸ Alerts で隠したり畳んだりできます(`⌥⌘A` で全部を隠す / 出す)。ファイル自体は変わりません。
- **図** — `mermaid` を指定した fenced ブロックは図として描画されます。Mermaid は初めて使うときに読み込むので、図の無い文書はその分のコストを払いません。
- **HTML** — `.html` / `.htm` はソースではなくレンダリングした状態で、サンドボックス化した iframe の中に開きます。スクリプトは決して動かないため、AI が生成した自己完結型のレポートをその場で安全に読めます。ローカルの別のファイルへのリンクをクリックすると Vellis で開き、Web のリンクはブラウザで開きます。クリックしない限り何も開きません。
- **画像** — 既定はウィンドウに合わせる表示(実サイズを超えて拡大はしない)で、実サイズ表示との切り替えができます。SVG もここで開き、さらにレンダリング画像と XML ソースを切り替えられます。
- **3D モデル** — STL(ASCII・バイナリ)・3MF・OBJ・PLY を、回転・平行移動・ズームができる対話的なシーンとして開きます。面の無い PLY(3D スキャナの点群)は、ファイルに入っている色の点として描きます。
- **動画** — Vellis の操作バーでインラインに再生します(`.mp4` / `.mov` はフレーム番号の表示とコマ送りも)。再生前に全体を読み込むのではなく、シークに合わせて範囲ごとにストリーミングします。コンテナとコーデックは[対応形式](#対応形式)を参照してください。
- **音声** — `.wav`・`.mp3`・`.m4a` をインラインに再生し、トランスポートの上に音声の波形を描きます。ステレオのファイルは上が左・下が右の2レーンに分かれるので、どちらのチャンネルに音があるかが見えます。2時間程度のファイルまで扱えます。
- **音声スペクトル** — 動画と音声のファイルでは、再生位置の音のスペクトルも、対数の周波数軸で 16 kHz まで表示します。ハム・背景の雑音・こもったマイクがひと目で分かります。View ▸ Show Audio Spectrum で出し入れできます。
- **コードとプレーンテキスト** — `.ts`・`.rs`・`.py`・`.json`・`.yaml`・`.sh` などのコードのファイルは、Markdown のコードブロックと同じように色付けします。
- **PDF** — WebView 内蔵の PDF ビューアで開くため、スクロール・ズーム・テキスト選択・コピーが Safari と同じように動きます。PDF ではなかったファイルは、既定のアプリケーションで開くことを提案するプレースホルダーを表示します。

### 対応形式

| 分類 | 拡張子 | 開き方 |
|---|---|---|
| Markdown | `.md` `.markdown` `.mdx` | レンダリング — GFM・Shiki・アラート・Mermaid |
| HTML | `.html` `.htm` | サンドボックス化した iframe でレンダリング |
| 画像 | `.png` `.jpg` `.jpeg` `.gif` `.webp` `.avif` `.bmp` `.ico` | 画像ビューア(ウィンドウに合わせる / 実サイズ) |
| SVG | `.svg` | 画像ビューア(XML ソースへの切り替えあり) |
| 3D モデル | `.stl` `.3mf` `.obj` `.ply` | 対話的なシーン(マウスまたは SpaceMouse) |
| 動画 | `.mp4` `.mov` `.webm` | インライン再生(波形とスペクトル付き) |
| 動画(その他のコンテナ) | `.mkv` `.avi` | 既定のアプリケーションを提案するプレースホルダー |
| 音声 | `.wav` `.mp3` `.m4a` | インライン再生(ステレオ波形とスペクトル付き) |
| PDF | `.pdf` | 内蔵 PDF ビューアでインライン表示 |
| コードとプレーンテキスト | 上記以外の拡張子 | 言語が分かれば色付け・その場で編集可能 |
| その他のバイナリ | アーカイブ・`.flac`・`.ogg`・フォント・TIFF・HEIC など | ツリーに表示するだけで開かない |

動画と音声のデコードはシステムの WebView が行うため、H.264・HEVC・ProRes は再生でき、AV1 は M3 世代以降の Mac が必要、WebM は VP8/Opus に限られます(VP9 はデコードできません)。`.flac` と `.ogg` は WebKit の対応がバージョンによって異なるため、開いて黙って失敗するより、意図的に対象から外しています。ssh リモート上の動画・音声も同じプレーヤーで再生します。必要なところだけを読み、読み取りが追いつかないときは `Buffering…` を出して止まります。波形とスペクトルも描き、再生に要る読み取りを先にします。読む量(`.mp4` / `.mov` は音声の分、ほかはファイル全体)が 50 MB までなら自動で、超えるときは `Load waveform (180 MB)` のボタンを押すと読みます。リモートでは、シーク用の索引が無い WebM は全体を読み終えてから始まり、`.mkv` と `.avi` は開くボタンの無いプレースホルダーを表示します。一覧に無い拡張子のファイルはテキストとして読み込み、最終的な判断は読み込み側が行って、UTF-8 でないものや 50 MB を超えるものは拒否します。

### 編集

保存しない限り何も書き込みません。触っていない部分は、バイト・改行コード・BOM まで元のまま保存します。

- **レンダリング表示のままの Markdown 編集** — Markdown のファイルは開いた時点から編集できます。見出し・リスト・引用・表・コードブロックに直接書き込めます。ソースの別ペインはありません。
- **書式** — Format メニュー・ショートカット・右クリックのメニューから: 太字(`⌘B`)・斜体(`⌘I`)・打ち消し線・インラインコード・リンク(`⌘K`)・見出し(`⌥⌘1`〜`⌥⌘6`)・リスト・引用・コードブロック・表・画像・脚注。入力中の Markdown の記法も効きます(`## ` で見出し、`- ` でリスト)。View ▸ Show Formatting Toolbar でツールバーを出せ、文字を選ぶとよく使う書式の小さなバーが出ます。
- **表** — 行と列の頭にある取っ手で、挿入・複製・削除・揃えができます。下と右の端の `+` で行や列を足せます。
- **Raw Source** — View ▸ Raw Source(`⌥⌘U`)で Markdown のソースに切り替え、また戻れます。カーソル・選択・未保存の編集は保たれます。
- **コードとプレーンテキスト** — テーマに合わせた色付きのまま編集します。
- **入力メソッド** — 日本語などの入力メソッドで入力できます。書式の変換は文字が確定してから行います。
- **保存** — `⌘S`。別のファイルに保存するときは File ▸ Save As…(`⇧⌘S`)。自動保存はありません。書き込む前にディスク上のファイルが変わっていないかを確かめ、アトミックな置き換えで書き込みます。
- **ほかのアプリからの変更** — 編集中のファイルをほかのアプリが書き換えたら、自分の編集と重ならない変更は取り込みます。重なったときはバーが出て、自分の編集を残す・ディスク上のファイルを使う・差分を見る・**Merge…**(重なりごとに My Edits / On Disk / 両方を選ぶ)から選べます。
- **未保存の変更** — ウィンドウを閉じる・別のファイルを開く・Reload File の前に確認します。
- **制限** — 2 MiB を超える Markdown のファイルと、SSH で開いたファイルは読み取り専用で開きます。Vellis はファイルの削除・改名・移動を決してしません。

### ソース Markdown のコピー

ツールバーの **Copy Markdown** ボタンは、レンダリングされた見た目ではなく文書の**元のソース**をクリップボードに載せます。AI チャットに貼り付けても書式が崩れません。

選択範囲の `⌘C` は、見えているとおりにコピーします。選んだ範囲の見えている文字だけで、段落全体には広がりません。

### デバイスとリモート

- **SpaceMouse** — 3Dconnexion の 6 自由度デバイスでマウスの代わりに 3D カメラを操作できます。ベンダーのドライバの有無にかかわらず動作し(3DxWare があれば公式の `3DconnexionClient` フレームワーク、無ければ生の HID)、ウィンドウのフォーカスに従います。何も同梱せず、デバイスは必須ではありません。
- **SSH リモート** — ルートは別のマシンにあっても構いません: `vellis ssh://user@host/path`(`~/.ssh/config` のホスト別名も可)。認証は `ssh-agent` から `IdentityFile`(暗号化されていない鍵のみ)へフォールバックし、ホストは `~/.ssh/known_hosts` で検証します(初回接続時に信頼)。リモートのファイルは2秒ごとに変更をポーリングします。

### 移動と検索

- **ダッシュボード** — 起動時の画面(`⇧⌘H`)。よく使うフォルダとファイルのブックマーク、最近開いたフォルダ、その中で最近変わったファイルを並べます。
- **タブ** — 同じルートのファイルを macOS 標準のウィンドウタブで開けます(`⌘T`、またはツリーで `⌘` + クリック)。
- **検索** — 開いているファイルの中を `⌘F`、置換は `⌥⌘F`。Find in Folder(`⇧⌘F`)はルートの下のテキストのファイル全部を検索し、大文字と小文字の区別・単語単位・正規表現を切り替えられます。SSH のルートでも使えます。
- **パスへ移動** — `⇧⌘G` でパスを入れて Return。`.claude/settings.json` のような隠しパスも開けます。
- **最近のファイル** — エクスプローラーの下の節(`⇧⌘R`)に、今のルートの下で開いたファイルを並べます。
- **除外の設定** — Vellis ▸ Settings…(`⌘,`)で `~/.config/vellis/settings.json` を開き、`files.exclude` と `search.exclude` に VS Code と同じ glob を書けます。

### その他

ライブリロード(開いているファイルがディスク上で変わると再描画され、ツリーも追従)・Reload File(`⌘R`)と Reload Folder・ライト / ダーク / システムの外観と `~/.config/vellis/themes/` の独自テーマ・本文の全幅表示の切り替え・ツリーのシンボリックリンクの印・Finder の「このアプリケーションで開く」・幅を変えられるエクスプローラーペイン・印刷(`⌘P`)・開いているウィンドウの Window メニュー・ツリーのコンテキストメニュー(Finder で表示・アプリケーションで開く・パスをコピー・ブックマーク)・単一インスタンス起動・新しいリリースを知らせるだけで決して勝手にインストールしない更新の確認。

## インストール

**macOS(Apple Silicon)** 用のビルド済み `.dmg` を [GitHub Releases ページ](https://github.com/firstfournotes/vellis/releases)で公開しています。リリースビルドは Developer ID 証明書で署名・公証済みです。

1. `.dmg` を開き、`Vellis.app` を `/Applications` にドラッグします。
2. 起動して、メニューバーから **Vellis → Install 'vellis' Command in PATH** を選びます。結果がダイアログで表示されます。
3. 確認します:

   ```bash
   vellis --version
   vellis .
   ```

手順 2 はターミナルからも行えます:

```bash
/Applications/vellis.app/Contents/MacOS/vellis --install-cli
```

どちらの方法でも、アプリのバイナリへのシンボリックリンクが `~/.local/bin/vellis` に作られます。`~/.local/bin` が `PATH` に無ければ追加してください:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
```

他のプラットフォーム向けのビルドは[ソースからビルドする](#ソースからビルドする)を参照してください。リリースとテストの対象は Apple Silicon の macOS だけです。

## 使い方

### 起動

```bash
vellis                         # フォルダ選択 / 最近開いたフォルダの履歴
vellis .                       # カレントディレクトリをルートとして開く
vellis path/to/file.md         # ファイルを開く(親フォルダがルートになる)
vellis -r path/to/dir          # 起動中のウィンドウのルートを切り替える
vellis -n file.md              # 必ず新しいウィンドウで開く
vellis ssh://user@host/path    # SSH 経由でリモートのルートを開く
```

フラグの一覧は `vellis --help` で表示できます。

### キーボードショートカット

| ショートカット | 動作 |
|---|---|
| `⇧⌘H` | ダッシュボード |
| `⌘N` / `⌘T` | 新しいウィンドウ / 新しいタブ |
| `⌘O` | ファイルを開く(ルートはその親フォルダに切り替わる) |
| `⇧⌘O` | フォルダを新しいルートとして開く |
| `⇧⌘G` | パスへ移動 |
| `⇧⌘R` | 最近のファイル |
| `⌘F` / `⌥⌘F` | 開いているファイルの検索 / 置換 |
| `⇧⌘F` | Find in Folder |
| `⌘S` / `⇧⌘S` | 保存 / 別名で保存 |
| `⌘R` | 開いているファイルをディスクから読み直す |
| `⌥⌘U` | Raw Source の切り替え |
| `⌘B` / `⌘I` / `⌘K` | 太字 / 斜体 / リンク |
| `⌥⌘1`〜`⌥⌘6` / `⌥⌘0` | 見出しのレベル / 本文 |
| `⌥⌘A` | アラートを全部隠す / 出す |
| `⌘P` | 印刷 |
| `⌘C` | 選んだ文字を見えているとおりにコピー(ソース全体はツールバーの Copy Markdown) |
| `⌘=` / `⌘-` / `⌘0` | 拡大 / 縮小 / 実サイズに戻す(ポインタの下のツリーか文書) |

動画・音声プレーヤーでは `Space` で再生・一時停止、`←` / `→` で 5 秒(`Shift` 併用で 1 秒)移動、波形の上で Option+ホイールで時間軸をズームします。

### Claude Code から Vellis を使う

`/vellis` スラッシュコマンドで、起動中の Vellis ウィンドウをカレントディレクトリに向けられます。`~/.claude/commands/vellis.md` を作ります:

```markdown
---
description: Point Vellis at the current directory
allowed-tools: Bash(vellis:*)
---

Switch the running Vellis window's explorer root to the current directory.

!`vellis -r .`
```

`/vellis` と打つと `vellis -r .` が実行され、起動中のウィンドウの向き先が切り替わります(起動していなければ Vellis が起動します)。

アプリ内の UI・CLI・メニューバーの表示はすべて英語です。

## ソースからビルドする

### 前提

| ツール | バージョン | 用途 |
|---|---|---|
| Rust | stable | Tauri バックエンドのコンパイル |
| Node.js | v18 以上 | SvelteKit フロントエンド |
| pnpm | v9 以上 | パッケージ管理 |
| プラットフォーム SDK | — | Tauri の WebView / ウィンドウ層 |

Rust は [rustup](https://rustup.rs/) で、Node.js は好みの方法([fnm](https://github.com/Schniz/fnm)・[nvm](https://github.com/nvm-sh/nvm)・パッケージマネージャ)で、pnpm は `corepack enable && corepack prepare pnpm@latest --activate` でインストールします。

プラットフォーム SDK は、macOS なら Xcode Command Line Tools(`xcode-select --install`)、Linux なら WebKitGTK 一式、Windows なら WebView2 と Microsoft C++ Build Tools が必要です。詳細は [Tauri 2 の前提条件ガイド](https://v2.tauri.app/start/prerequisites/)を参照してください。

### セットアップ

```bash
git clone https://github.com/firstfournotes/vellis.git
cd vellis
pnpm install
```

Rust のクレートは初回ビルド時に取得され、数分かかります。

### 開発

```bash
pnpm tauri dev     # Tauri の開発モード(フロントエンドはホットリロード)
pnpm dev           # フロントエンドのみ
```

`pnpm tauri dev` では、起動したディレクトリが初期ルートになります。

### ビルド

```bash
pnpm tauri build --no-bundle   # バイナリのみ → src-tauri/target/release/vellis
pnpm tauri build               # フルバンドル(.app / .dmg)
```

ソースからビルドしたバイナリでも同じ `--install-cli` が使えます:

```bash
./src-tauri/target/release/vellis --install-cli
```

### テストとチェック

```bash
pnpm test                                        # フロントエンドのユニットテスト(vitest)
pnpm check                                       # svelte-check / TypeScript
cargo test --manifest-path src-tauri/Cargo.toml  # Rust のテスト
pnpm test:e2e                                    # E2E(tauri-webdriver・時間がかかる)
```

### リリース

リリースは開発リポジトリで行います。`v*` タグを push すると CI が `.dmg` をビルドし、Developer ID 証明書で署名・公証して [Releases ページ](https://github.com/firstfournotes/vellis/releases)に公開します。タグ付けの前には手動のリリース前チェックリストを通します。CSP・Tauri の capability・feature flag など、テストスイートには決して現れずリリースビルドでだけ起きる回帰があるためです。

## アーキテクチャ

- **フロントエンド** — SvelteKit(Svelte 5 runes)+ TypeScript
- **デスクトップシェル** — Tauri 2(Rust)
- **Markdown** — unified パイプライン(remark-parse → remark-gfm → アラート → ソースマップ → remark-rehype → rehype-raw → mermaid → Shiki → URI 書き換え → rehype-sanitize → rehype-stringify)。ソースマップとアセット URI の書き換えは独自プラグイン
- **アセット** — 画像・3D モデル・動画・音声・PDF は独自の `vellis-asset://` プロトコルを通して WebView に届きます。HTTP の range リクエストに `206` のスライスで応えるため、大きなファイルもメモリに丸ごと読み込まずにストリーミングされます
- **波形** — `.mp4` / `.mov` は Rust で音声トラックを取り出し、`.wav` は数 MB 以上を保持しないストリーミング RIFF リーダーで 8 kHz のピークに間引き、それ以外は WebView でデコードします。3 つの経路は同じピーク・エンベロープ構造に収束するので、ズーム・レーン分割・シークの座標計算は1組の純関数です
- **3D** — three.js と STL / 3MF / OBJ / PLY の読み込み。マウスイベントも SpaceMouse の軸も同じ純関数のカメラ状態機械に写像するため、ビューア自体には入力元ごとの分岐がありません
- **編集** — Markdown は ProseMirror の面で、コードとプレーンテキストは CodeMirror 6 で編集します。保存では元のソースの変わった範囲だけを書き換えます

## コントリビューション

Vellis は private リポジトリで開発しています。公開リポジトリ [github.com/firstfournotes/vellis](https://github.com/firstfournotes/vellis) はリリースごとにソースのスナップショットを受け取るため、その履歴は開発履歴ではなく、リリースされた版ごとに1コミットです。設計ドキュメント(アーキテクチャノート・実装ガイド・feature flag の仕組み)は開発リポジトリ側にあり、スナップショットには含まれません。

不具合報告と機能要望は大歓迎です。issue を立ててください。**Pull request は現在受け付けていません**。公開リポジトリは同期先なので、そこにマージした変更は次のリリースで上書きされてしまいます。修正や機能の案があれば issue に書いてください(issue 本文にパッチや diff を貼っていただいて構いません)。上流で取り込みます。

## ライセンス

Vellis は MIT License で公開しています。全文は [LICENSE](./LICENSE) を参照してください。

Copyright (c) 2026 First Four Notes
