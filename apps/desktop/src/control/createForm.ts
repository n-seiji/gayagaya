import type { CreateRoomOptions } from "../shared/types";

/** 「ルームを作る」の前に入力する Google ログインの指定。再描画で消えないよう、DOM の外に持つ。 */
export type CreateForm = Readonly<{ requireGoogle: boolean; domainsText: string }>;

export const initialCreateForm: CreateForm = { requireGoogle: false, domainsText: "" };

const DOMAIN_SEPARATOR = ",";

/** 入力を、main へ送る指定にする。チェックが無ければ、ドメイン欄は見えていないので使わない。 */
export const createRoomOptions = (form: CreateForm): CreateRoomOptions => {
  if (!form.requireGoogle) return { access: "nickname" };
  const allowedDomains = form.domainsText
    .split(DOMAIN_SEPARATOR)
    .map((domain) => domain.trim())
    .filter((domain) => domain.length > 0);
  return { access: "google", allowedDomains };
};
