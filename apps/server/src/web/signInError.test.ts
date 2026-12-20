import { GOOGLE_SIGN_IN_ERRORS } from "@gayagaya/shared";
import { describe, expect, it } from "vitest";
import { signInErrorFromSearch } from "./signInError";
import { dictionaries } from "./texts";

describe("signInErrorFromSearch", () => {
  it.each(GOOGLE_SIGN_IN_ERRORS)("error=%s を読み、その文がある", (code) => {
    expect(signInErrorFromSearch(`?error=${code}`)).toBe(code);
    expect(dictionaries.en.signInErrors[code].length).toBeGreaterThan(0);
    expect(dictionaries.ja.signInErrors[code].length).toBeGreaterThan(0);
  });

  it.each(["", "?", "?error=", "?error=unknown", "?other=failed", "?error=<script>"])(
    "知らない値 (%s) は無いものとして扱う",
    (search) => {
      expect(signInErrorFromSearch(search)).toBeNull();
    },
  );
});
