import test from "node:test";
import assert from "node:assert/strict";
import { levelAt, spawnInterval, maxPlausibleCoins } from "../src/shared/rules.js";

test("level naik tiap 15 detik", () => {
  assert.equal(levelAt(14.9), 1);
  assert.equal(levelAt(15), 2);
});
test("jeda spawn tidak lebih cepat dari 0.28 detik", () => assert.equal(spawnInterval(99), 0.28));
test("batas koin wajar", () => {
  assert.ok(maxPlausibleCoins(10) < 60);
  assert.ok(maxPlausibleCoins(60) > maxPlausibleCoins(10));
});

test("nama pemain divalidasi", async () => {
  const { cleanNickname } = await import("../src/shared/rules.js");
  assert.equal(cleanNickname("  okdy   27 "), "okdy 27");
  for (const bad of ["ab", "<b>x</b>", "VosilAdmin", "a".repeat(17)]) assert.equal(cleanNickname(bad), null);
});
