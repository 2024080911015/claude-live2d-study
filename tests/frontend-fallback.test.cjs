const assert = require("node:assert/strict");
const { test } = require("node:test");
const { buildSync } = require("esbuild");

function load(entry) {
  const script = buildSync({
    entryPoints: [require.resolve("../" + entry)],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    define: { "import.meta.env": "{}" },
  }).outputFiles[0].text;
  return new Function("module", "exports", "require", script + "\nreturn module.exports;")({ exports: {} }, {}, require);
}

function installStorage() {
  const data = new Map();
  global.localStorage = {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
  global.crypto = global.crypto ?? require("node:crypto").webcrypto;
}

test("local dialogue engine still answers after a simulated cloud failure", () => {
  installStorage();
  const { localChatTurn, loadLocalState, setActivePlayerId } = load("src/lib/localChat.ts");
  setActivePlayerId("bili:player-a");
  const first = localChatTurn({
    message: "你好",
    hour: 10,
    state: loadLocalState(),
  });
  assert.match(first.reply, /晨光|书房|克劳德/);
  assert.ok(first.speechJa.length > 0);

  setActivePlayerId("bili:player-b");
  const other = loadLocalState();
  assert.equal(other.messages.length, 0);

  setActivePlayerId("bili:player-a");
  const again = loadLocalState();
  assert.ok(again.messages.length >= 2);
});

test("classifyChatFailure maps quota, budget and network errors for UI fallback", () => {
  const { classifyChatFailure } = load("src/lib/api.ts");
  assert.equal(classifyChatFailure(429, "DAILY_USER_LIMIT"), "quota");
  assert.equal(classifyChatFailure(429, "CONCURRENCY_GLOBAL"), "concurrency");
  assert.equal(classifyChatFailure(503, "BUDGET_EXCEEDED"), "budget");
  assert.equal(classifyChatFailure(401, "UNAUTHORIZED"), "auth");
  assert.equal(classifyChatFailure(0), "network");
});

test("toy bridge stays inert without window.toy and treats 307044 as non-fatal for chat safety", async () => {
  global.window = { toy: { checkInputSafety: async () => ({ status: "unavailable", passed: false }) } };
  global.location = { hostname: "127.0.0.1", pathname: "/" };
  const bridge = load("src/lib/toyBridge.ts");
  bridge.resetToyBridgeForTests();
  assert.equal(bridge.isToyRuntime(), false);
  assert.equal(await bridge.getIdentityToken(), "");
  const skipped = await bridge.checkInputSafety("你好");
  assert.equal(skipped.status, "skipped");

  global.window = {
    toy: {
      checkInputSafety: async () => {
        const error = new Error("rate");
        error.code = 307044;
        throw error;
      },
    },
  };
  global.location = { hostname: "www.bilibili.com" };
  const limited = await bridge.checkInputSafety("你好");
  assert.equal(limited.status, "rate_limited");
  assert.equal(limited.passed, true);
});
