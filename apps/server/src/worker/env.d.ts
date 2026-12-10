// `wrangler types` が作る Env は必須の secret しか持たない。Google の資格情報は任意なので、ここで足す。
// (`wrangler types` は `.dev.vars` を読んで型を作るので、作り直しても消えないよう別のファイルに置く。)
interface Env {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}
