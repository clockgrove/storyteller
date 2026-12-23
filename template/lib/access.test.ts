import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { access, admit, COOKIE, playerFrom } from "./access.ts";

afterEach(() => delete process.env.ACCESS_CODE);

test("nobody gets in without a code of eight characters or more", () => {
  for (const code of ["", "short"]) {
    process.env.ACCESS_CODE = code;
    assert.equal(access(null), "not-set-up");
    assert.equal(admit(code), null);
  }
});

test("the right code gives a cookie that no one can alter, and a new code cancels it", () => {
  process.env.ACCESS_CODE = "open the cave";
  assert.equal(admit("wrong code"), null);
  const cookie = `other=1; ${COOKIE}=${admit("open the cave")}`;
  assert.ok(playerFrom(cookie));
  assert.equal(playerFrom(cookie.replace(/=[0-9a-f]{8}/, "=00000000")), null);
  process.env.ACCESS_CODE = "a different code";
  assert.equal(playerFrom(cookie), null);
});
