# lab-systems-demo（動くデモと裏側）

研究室向けの2つのシステムを、サーバーなしで、見た人のブラウザの中で動かすデモです。左に本物の画面、右に「そのとき裏側で起きたこと」（通った関数・実際の SQL・増えた行・通知の中身）が出ます。

- 業績報告システム：https://nagakou777.github.io/lab-systems-demo/
- 在室管理システム：https://nagakou777.github.io/lab-systems-demo/presence/

動いているのは、公開しているコードそのものです（[lab-achievement-reports](https://github.com/nagakou777/lab-achievement-reports)・[lab-presence](https://github.com/nagakou777/lab-presence)）。人・業績はすべて架空です。入力した内容はどこにも送られず、ページを読み込み直すと消えます。

## 見方

- 上の「動かす」で、場面を1手ずつ進めます。左の画面を自分で操作することもできます。
- 右は「やさしい」（誰が何をしたか）と「コード」（関数・SQL・行）を切り替えられます。
- 本物と違う所（NAS・通知・MySQL など、差し替えた部分）は「違う所」に書いてあります。
- 業績報告は、初回に約 11 MB を読み込みます。

## しくみ

- **業績報告**（FastAPI・SQLite）：[Pyodide](https://pyodide.org/)（ブラウザ用の Python）で動かします。本体のコードは変えず、外との境目（スレッド・NAS・通知）だけを差し替えます。関数は `sys.monitoring`、SQL は `sqlite3` の trace で拾います。
- **在室管理**（Express・MySQL）：本体を esbuild で束ねて Web Worker で動かします。MySQL の文は、その場で SQLite（[sql.js](https://sql.js.org/)）の書き方に直して動かします。
- 画面の通信は、Service Worker が受け取って、ブラウザの中のサーバー役に渡します。

| 場所 | 中身 |
|---|---|
| `site/` | 2つに共通の見せ方 |
| `apps/gyoseki/`・`apps/presence/` | アプリごとの場面・言葉・サーバー役 |
| `build.sh`・`build.py` | 組み立て |
| `docs/` | 組み立てた物（GitHub Pages が配る。直接は直さない） |

## 組み立て方

Docker と git と curl が要ります。

```bash
./build.sh                                        # dist/ にできる
python3 -m http.server 8000 -d dist               # http://localhost:8000/ で見る
```

## 知っている不具合

業績報告の元は公開版 V1.1 です。この版には、種類「出張のみ」で送ると、登録はされているのに「出せませんでした。同じ出張がすでに登録されています」と出る不具合があります。直した版を公開したら、デモも替えます。

## ライセンス

デモの部分は MIT（`LICENSE`）です。元にしている本体と、ほかの人が作った部品は、それぞれのライセンスのままです（一覧と全文：https://nagakou777.github.io/lab-systems-demo/licenses.html ）。

Issue は受け付けます。Pull request はそのまま取り込まず、手元で反映します。
