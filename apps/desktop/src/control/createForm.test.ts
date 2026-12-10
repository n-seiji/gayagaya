import { describe, expect, it } from "vitest";
import { createRoomOptions } from "./createForm";

describe("createRoomOptions", () => {
  it("チェックが無ければ、ドメイン欄に何が残っていても、ニックネームのルームにする", () => {
    expect(createRoomOptions({ requireGoogle: false, domainsText: "example.com" })).toEqual({
      access: "nickname",
    });
  });

  it("チェックがあって欄が空なら、許可ドメイン無しの Google ルームにする", () => {
    expect(createRoomOptions({ requireGoogle: true, domainsText: "  " })).toEqual({
      access: "google",
      allowedDomains: [],
    });
  });

  it("カンマで分けて、前後の空白と空の項目を取り除く", () => {
    expect(
      createRoomOptions({ requireGoogle: true, domainsText: " example.com, ,corp.example.jp ," }),
    ).toEqual({ access: "google", allowedDomains: ["example.com", "corp.example.jp"] });
  });
});
