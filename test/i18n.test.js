import test from "node:test";
import assert from "node:assert/strict";
import { dict, pickLang } from "../src/client/i18n.js";

const placeholders = (text) => (text.match(/\{\w+\}/g) || []).sort().join();

test("empat bahasa punya teks dan isian yang sama", () => {
  assert.deepEqual(Object.keys(dict).sort(), ["en", "es", "id", "th"]);
  for (const lang of Object.keys(dict)) {
    assert.deepEqual(Object.keys(dict[lang]).sort(), Object.keys(dict.en).sort(), lang);
    for (const key of Object.keys(dict.en)) assert.equal(placeholders(dict[lang][key]), placeholders(dict.en[key]), `${lang}.${key}`);
  }
});

test("bahasa mengikuti ponsel, selain itu Inggris", () => {
  for (const [phone, lang] of [["id-ID", "id"], ["in", "id"], ["th-TH", "th"], ["es-AR", "es"], ["es-MX", "es"], ["ja-JP", "en"], [undefined, "en"]]) {
    assert.equal(pickLang(phone), lang);
  }
});
