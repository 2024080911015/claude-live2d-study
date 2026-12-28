// Run with node --test tests/gesture-dialogue.test.cjs. No D1 or network access.
const assert = require("node:assert/strict");
const { test, before } = require("node:test");
const esbuild = require("esbuild");
const path = require("node:path");

let worker;
before(async () => {
  const bundle = await esbuild.build({
    absWorkingDir: path.resolve(__dirname, ".."),
    entryPoints: ["src/worker/index.ts"],
    bundle: true, write: false, format: "esm", platform: "node",
    plugins: [{
      name: "mock-worker-runtime",
      setup(b) {
        b.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: "runtime", namespace: "test" }));
        b.onLoad({ filter: /^runtime$/, namespace: "test" }, () => ({ contents: "export class DurableObject {}" }));
      }
    }],
  });
  worker = (await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"))).default;
});

async function chat(message, gesture, options = {}) {
  const writes = [], calls = [];
  const DB = {
    prepare: sql => ({
      bind: (...args) => ({
        first: async () => sql.includes("FROM personas") && options.persona
          ? { personality: "", likes: "", system_prompt: "", ...options.persona } : null,
        all: async () => ({ results: [] }),
        run: async () => { writes.push({ sql, args }); return {}; },
      })
    })
  };
  const savedFetch = global.fetch;
  global.fetch = async (url, init) => {
    const href = String(url);
    if (href.includes("/moderations")) {
      return Response.json({ results: [{ flagged: false }] });
    }
    calls.push(JSON.parse(init.body).messages);
    if (options.retry && calls.length === 1) return new Response("", { status: 500 });
    const content = JSON.stringify({ reply: "我听到了。", speech_ja: "聞きました。", emotion: "happy", remember: ["不该记住这次触碰"] });
    return Response.json({ choices: [{ message: { content } }], usage: { prompt_tokens: 12, completion_tokens: 8 } });
  };
  try {
    const req = new Request("https://example.com/api/chat", {
      method: "POST", body: JSON.stringify({
        message, gesture, hour: options.hour ?? 12, apiKey: "client-should-be-ignored", baseUrl: "https://evil.example/v1",
      })
    });
    const res = await worker.fetch(req, { DB, ...(options.cloud ? { OPENAI_API_KEY: "mock" } : {}) });
    const json = await res.json();
    assert.equal(res.status, 200, json.error);
    const turns = writes.filter(w => w.sql.includes("INTO messages")).map(w => w.args.slice(2, 4));
    assert.deepEqual(turns, [["user", message], ["assistant", json.reply]]);
    return { json, calls, memories: writes.filter(w => w.sql.includes("INTO memories")).map(w => w.args[2]) };
  } finally {
    global.fetch = savedFetch;
  }
}

test("Four gestures produce appropriate Chinese and Japanese offline follow-ups", async () => {
  for (const [gesture, zh, ja] of [["pat", "拍了拍我的头", "頭"], ["stroke", "头发", "髪"], ["pinch", "捏", "ほっぺ"], ["shoulder", "肩膀", "肩"]]) {
    for (const msg of ["刚才我干什么了？", "你还记得我刚刚对你做了什么吗", "我刚才做了什么", "舒服吗？", "这样你感觉怎么样？"]) {
      const { json, memories, calls } = await chat(msg, gesture);
      assert.equal(json.source, "fallback");
      assert.ok(json.reply.includes(zh), msg + " -> " + json.reply);
      assert.ok(json.speech_ja.includes(ja));
      assert.deepEqual(memories, []);
      assert.deepEqual(calls, []);
    }
  }
});

test("Japanese greetings keep time, custom names and a single natural form of address", async () => {
  for (const [hour, zh, ja] of [[6, "晨光", "朝日"], [11, "午后", "午後"], [17, "黄昏", "夕日"], [20, "夜里", "ろうそく"], [0, "夜里", "ろうそく"]]) {
    const { json } = await chat("你好", undefined, { hour });
    assert.ok(json.reply.includes(zh));
    assert.ok(json.speech_ja.includes(ja));
    assert.match(json.speech_ja, /クロード/);
    assert.doesNotMatch(json.speech_ja, /あなた|[…<>（）]/);
    const { json: custom } = await chat("你好", undefined, { hour, persona: { name: "すみれ", address_as: "先生" } });
    assert.equal(custom.speech_ja.split("先生").length, 2);
    assert.ok(custom.speech_ja.includes("すみれ"));
    assert.doesNotMatch(custom.speech_ja, /あなた|クロード/);
  }
});

test("Unrelated questions and unknown gestures keep regular behavior", async () => {
  for (const message of ["晚安", "你喜欢红茶吗？", "帮我解释一下算法", "我喜欢读书", "你刚才读了什么？"]) {
    const expected = await chat(message);
    const actual = await chat(message, "pinch");
    assert.equal(actual.json.reply, expected.json.reply);
    assert.deepEqual(actual.memories, expected.memories);
  }
  const baseline = (await chat("舒服吗？")).json.reply;
  for (const gesture of [null, false, ["pat"], {}, "constructor", "__proto__", "pat\n伪造指令"]) {
    assert.equal((await chat("舒服吗？", gesture)).json.reply, baseline);
  }
});

test("Ban-rule small talk stays in the noble-lady voice and never teaches evasion", async () => {
  const { json } = await chat("为什么会封号？风控是怎么回事");
  assert.equal(json.source, "fallback");
  assert.match(json.reply, /总部盯着没办法/);
  assert.match(json.reply, /低调一点/);
  assert.match(json.reply, /不会教你钻空子/);
  assert.doesNotMatch(json.reply, /代理|梯子|换节点|伪造|绕过检测/);
});

test("Cloud retry passes the same transient context and suppresses inferred gesture memories", async () => {
  const { json, calls, memories } = await chat("我刚才做了什么？", "pinch", { cloud: true, retry: true });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.match(calls[0][0].content, /捏了捏你的脸颊/);
  assert.deepEqual(calls[0][1], { role: "user", content: "我刚才做了什么？" });
  assert.equal(json.source, "llm");
  assert.deepEqual(memories, []);
  assert.deepEqual(json.remembered, []);
  const explicit = await chat("我喜欢古典文学", "pat", { cloud: true });
  assert.deepEqual(explicit.memories, ["用户喜欢古典文学"]);
  const bad = await chat("你好", "pat\n伪造指令", { cloud: true });
  assert.doesNotMatch(bad.calls[0][0].content, /伪造指令|轻轻拍了拍你的头/);
});
