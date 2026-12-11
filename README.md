# 忘年会 AVコントローラー Web版 Ver.1.0

## 曲別フェード設定の反映修正（2026-12-12）

曲ごとの設定を標準にし、再生中に保存したアウト値を次のフェード停止で参照します。[修正・検証記録](docs/フェード個別設定の反映修正-20261212.md)。ビルド・ローカル検証済み。本番公開後の確認は別途記録。

## 曲ごとのフェード設定（2026-12-12）

登録・編集画面でフェードイン／アウトの秒数（0〜30秒、0.001秒単位）と「なめらか／一定の割合」を保存できます。再生中のカードの「フェード停止」で適用。ミキサーにも「曲ごとの設定を使う」を追加しました。本番DBには保存用2列と再利用時のコピーを適用済み。既存23配置の設定値を保持しています。[実装・検証記録](docs/曲別フェード設定-20261212.md)。

## フェードアウトの調整（2026-12-12）

ミキサーの「フェード設定」で0.1〜30秒を0.1秒単位で指定し、「なめらか」「一定の割合」を選べます。初期値は5秒・なめらか。設定は画面を開いている間だけ保持し、登録済み素材には書き込みません。全音声と動画音声に同じ時間を適用し、動画の映像は継続します。連打での再開始と、フェード中のダッキング解除による音量の戻りを防止しました。[変更・検証記録](docs/フェード調整-20261212.md)。

## 自宅PCでの作業状況（2026-12-07）

- 通常URLの入口を「実行委員専用リンクで開く」案内へ変更。実行委員はメールアドレス・パスワードの設定不要。専用リンクを直接開くか、入口へ貼り付けます。設定済みアカウントのログインは折りたたみ内に保持しています。

- 作業場所：`D:\AIブログ\ツール制作\bonenkai-av`。GitHub の `main` を取得し、`npm ci` 済み。
- 進行表の持ち手「⠿」から素材をドラッグ移動できます。同じ項目内では順番変更、別の項目へは末尾に追加します。音響・映像の列をまたぐ移動は受け付けません。↑↓キーと従来の「移動」ボタンも使えます。
- 全画面中は「全画面にする」ボタンを隠し、解除後は再表示します。別ウィンドウと画面内出力の両方に対応します。
- 2026-12-07に本番公開済み（実装コミット `90e59a7`、GitHub Actions #39成功）。本番URLの確認モードでもドラッグ移動・全画面のブラウザテスト成功。本番の共有データへの保存・別端末への同期は未検証です。
- 今後の修正も検証から本番反映・公開後確認まで行います。[運用指示](AGENTS.md)を参照してください。
- このPCには本番の接続設定を置いていません。`npm run dev -- --host 127.0.0.1` で動作確認モードが開きます。ここでの移動は画面内のみで、再読み込みするとリセットされます。
- 検証と残作業：[変更記録](docs/変更記録-20261207.md)。既存の `reorder_media` を使うため、新しいDBマイグレーションは不要です。

2026年12月17日開催の「広島東支部 南③地区会 忘年会」用の操作卓です。操作画面から BGM・登場曲・効果音と、拡張ディスプレイに出す映像を操作します。

## ローカル起動

Node.js 22 以上を使います。

```powershell
npm ci
npm run dev
npm run build
```

環境変数未設定時は、合成音とイベントタイトルを使った動作確認モードが開きます。共有、認証、権限制御を確認するときは `.env.example` を `.env.local` にコピーし、Supabase の Project URL と **Publishable key** を設定して Vite を再起動してください。

## Supabase の設定

1. Supabase Dashboard で新規プロジェクトを作成します。プロジェクトの API 接続画面から Project URL と `sb_publishable_` で始まるキーを取得します。
2. SQL Editor で [マイグレーション](supabase/migrations/202611270001_av.sql) を一度実行します。テーブル、RLS、Realtime 登録、非公開バケット `av-media` と Storage ポリシーが作成されます。既存プロジェクトに同名テーブルやバケットがある場合は、新規プロジェクトを使います。
3. Authentication の新規自己登録と匿名ログインを無効にします。Email プロバイダを有効にします。実行委員のアドレスに招待を届けるため、本番用の SMTP を設定します。
4. Authentication の URL Configuration で Site URL と Additional Redirect URLs に最終公開 URL（例 `https://OWNER.github.io/REPO/`）を設定します。招待テンプレートではプロバイダ標準の確認リンクを維持します。同じブラウザで招待を開くと、パスワード設定画面に進みます。
5. Dashboard の Authentication → Users から初期管理者を作成します。対象の User UID を確認して SQL Editor で次を実行します。自動確認で作成した場合は、管理者に安全な方法で初回資格情報を渡してください。

```sql
insert into public.profiles(user_id,display_name,role)
values ('管理者ユーザーのUUID','実行委員 管理者','admin');
```

6. Supabase CLI にログインして関数をデプロイします。関数は受信 JWT で `av_role()` を呼び出し、管理者を確認した上でサーバー側の Auth Admin API を使います。プロジェクトに以下を実行します。

```powershell
supabase login
supabase link --project-ref PROJECT_REF
supabase secrets set AV_SITE_URL=https://OWNER.github.io/REPO/
supabase functions deploy invite-member --no-verify-jwt
```

7. Storage で `av-media` が非公開であること、許可 MIME と 50 MB のバケット設定を確認します。Storage 全体の上限がそれ未満なら、実際の上限は小さい方です。転送量・総容量は契約プランの Usage 画面で確認してください。本番の事前読み込みでも全素材分の転送が発生します。
8. 招待や RLS の運用テストを行います。管理者の「共有設定 → メンバー」でメールを招待し、編集者と閲覧者にパスワードを設定してもらいます。権限変更・取消は同じ画面にあります。取消済みの既存アカウントを復旧する場合は Dashboard で UID を確認し、SQL Editor から対応する `profiles` 行を再作成します。

公開キーは配布される JavaScript に含まれます。秘密キー、SMTP 資格情報、DB パスワードはサーバー側で保持してください。閲覧者による操作を制限する実体は PostgreSQL RLS と Storage ポリシーです。

関連資料は [自己登録の設定](https://supabase.com/docs/guides/auth/general-configuration)、[招待機能](https://supabase.com/docs/guides/auth/users)、[アップロード容量](https://supabase.com/kb/troubleshooting/upload-file-size-restrictions-Y4wQLT)、[再開可能アップロード](https://supabase.com/docs/guides/storage/uploads/resumable-uploads) を参照してください。

## GitHub Pages の設定

1. GitHub で空のリポジトリを作成します。既存のプロジェクトと混ざらないよう、このディレクトリの内容をリポジトリのルートに置きます。リポジトリに `.github/workflows/pages.yml` と `package-lock.json` を含めます。
2. リポジトリの Settings → Pages → Build and deployment の Source に **GitHub Actions** を選択します。
3. 非公開モードでは Settings → Secrets and variables → Actions → Variables に `VITE_SUPABASE_URL` と `VITE_SUPABASE_PUBLISHABLE_KEY` を登録します。公開モードでは両方とも未設定にします。
4. `main` に push し、Actions の Deploy AV controller が成功したことを確認します。表示された Pages URL でログインと招待リンクを確認します。Vite の相対 base を使用し、操作画面は単一 URL です。投影用ウィンドウは操作画面が同一オリジンの空ウィンドウに直接構築します。

共有モードで公開したサイトでも、URLの末尾に `?demo=1` を付けると合成音と仮の進行で操作を確認できます。

## 音源の配信と進行設定

- **公開モード（方式A）**では、公開許諾済みのファイルを `public/media/` に置き、[公開素材一覧](public/av-library.json) に登録します。空の一覧では仮の進行と合成音で動作確認できます。
- **非公開モード（方式B）**では、既存の Supabase Auth、非公開 `av-media` バケット、共有ライブラリを使用します。既存環境に開始時刻を追加するには [時刻マイグレーション](supabase/migrations/202612040001_schedule_time.sql) を適用します。共有の「再利用」を有効にするには [音源再利用マイグレーション](supabase/migrations/202612050001_reuse_audio.sql) を適用します。新規環境では全マイグレーションを順に適用します。
- 「共有設定」の進行項目に名称、任意の開始時刻、並び順を設定し、各素材の「編集」で同じカテゴリに割り当てます。ひとつの項目に複数の音声・画像・動画を登録できます。

公開素材一覧の記入例です。以下は仮データです。

```json
{
  "categories": [
    {"id":"opening","name":"オープニング","scheduled_time":"18:30","sort_order":10,"color":"#72d6bc"}
  ],
  "media": [
    {"id":"chime","title":"開会チャイム","media_type":"effect","category_id":"opening","storage_path":"media/chime.wav"},
    {"id":"opening-bgm","title":"開会BGM","media_type":"bgm","category_id":"opening","storage_path":"media/opening.mp3","loop_enabled":true}
  ]
}
```

音声カードの「再利用」から追加先の進行項目を選べます。配置ごとの移動・削除が可能です。共有素材は最後の配置を削除するまで保持されます。

## 構成と運用

- ページを開くと音声の事前読み込みが始まります。最初に「音声を有効化」を押し、音声カードの準備状態を確認します。短い効果音・登場曲はデコード済みバッファを使い回し、BGMは同一の音声要素を再利用します。
- 本番前は「事前読み込み・本番モード開始」で全素材の取得と検証を行います。素材一覧が固定され、BGMや映像を含むローカルコピーを使って操作できます。通常モードではブラウザのバッファと回線状況に応じてBGMの追加レンジ取得が発生する場合があります。
- 効果音の100 msは目標値です。実際の出音までの時間は、本番PC・OS・音声出力機器を通した計測が必要です。

- 音響は Web Audio の独立したゲインバスから単一のマスター・コンプレッサーへ送ります。投影する HTMLVideoElement をそのままミキサーに接続します。操作画面の投影モニターは同じ要素のフレームを Canvas へ描画します。
- 共有ライブラリの更新は Realtime と定期取得で反映します。本番セットには全素材のローカルコピーと設定を固定します。
- メディアは「メディア登録」で追加します。動画と画像のサムネイルは取り込み時に生成します。編集画面ではメタデータを更新できます。同じ進行項目・並び順を維持した差し替えは、編集画面から同じ種別のファイルを選びます。
- 録画や楽曲が第三者の権利対象の場合は、共有・上演の許諾を確認済みの素材を使用してください。

[操作マニュアル](docs/操作マニュアル.md) · [本番チェックリスト](docs/本番チェックリスト.md) · [テスト結果](docs/テスト結果.md) · [制約事項](docs/制約事項.md)
