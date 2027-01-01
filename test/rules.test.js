import test from "node:test";
import assert from "node:assert/strict";
import { spawnInterval, maxRoundCoins, cleanNickname } from "../src/shared/rules.js";

test("jeda spawn makin singkat tiap ronde, minimal 0.28 detik", () => {
  assert.ok(spawnInterval(2) < spawnInterval(1));
  assert.equal(spawnInterval(99), 0.28);
});
test("batas koin wajar per ronde", () => {
  assert.ok(maxRoundCoins(1, 10) < 60);
  assert.ok(maxRoundCoins(5, 60) > maxRoundCoins(1, 60));
});
test("nama pemain divalidasi", () => {
  assert.equal(cleanNickname("  okdy   27 "), "okdy 27");
  for (const bad of ["ab", "<b>x</b>", "VosilAdmin", "a".repeat(17)]) assert.equal(cleanNickname(bad), null);
});
