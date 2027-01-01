import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { vosBalance } from "../src/rewards.js";

// RPC tiruan: saldo 12.5 token dengan 18 desimal.
test("saldo VOS diformat sesuai decimals kontrak", async () => {
  const word = (n) => "0x" + n.toString(16).padStart(64, "0");
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const { id, params } = JSON.parse(body);
      const isDecimals = params[0].data.startsWith("0x313ce567");
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result: word(isDecimals ? 18n : 125n * 10n ** 17n) }));
    });
  });
  await new Promise((done) => server.listen(0, done));
  const env = { RPC_URL: `http://127.0.0.1:${server.address().port}`, TOKEN_ADDRESS: "0x37187dbEBC6778EA23ba9d37eB0Aac8990504544" };
  assert.equal(await vosBalance(env, "0x0000000000000000000000000000000000000001"), "12.5");
  server.close();
});
