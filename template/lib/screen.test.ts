import assert from "node:assert/strict";
import { test } from "node:test";

import { screen } from "./screen.ts";

test("card numbers and files are stopped, and other numbers are not", () => {
  // Numbers the card networks publish for testing.
  for (const card of ["4242424242424242", "5555 5555 5555 4444", "3782-822463-10005"]) {
    const reply = screen(`my card is ${card} ok`, 0);
    assert.match(reply ?? "", /card number/);
    assert.ok(!reply?.includes(card.slice(-4)), "the reply never repeats it");
  }
  for (const fine of ["go north", "turn the dial to 4242 4242", "call 555-0100", "4242424242424241"]) assert.equal(screen(fine, 0), null);
  assert.match(screen("", 1) ?? "", /photos/);
});
