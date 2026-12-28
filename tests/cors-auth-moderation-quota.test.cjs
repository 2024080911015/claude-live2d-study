const assert = require("node:assert/strict");
const { test, before } = require("node:test");
const { generateKeyPairSync, createSign } = require("node:crypto");
const { loadWorker, memoryDb } = require("./helpers.cjs");

let worker;
let keys;
let jwk;

function b64url(input) {
  return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function signJwt(payload, kid = "toy-key") {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
  const body = b64url(JSON.stringify(payload));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${body}`);
  const sig = signer.sign(keys.privateKey).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${header}.${body}.${sig}`;
}

before(async () => {
  worker = await loadWorker();
  keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  jwk = keys.publicKey.export({ format: "jwk" });
  jwk.kid = "toy-key";
  jwk.alg = "RS256";
  jwk.use = "sig";
});

function env(extra = {}) {
  return {
    DB: extra.DB ?? memoryDb(),
    BILI_TOY_JWKS_URL: "https://jwks.example/toy.json",
    BILI_TOY_ISSUER: "bili-toy",
    BILI_TOY_AUDIENCE: "claude-study",
    OPENAI_API_KEY: extra.OPENAI_API_KEY,
    DAILY_USER_LIMIT: extra.DAILY_USER_LIMIT,
    DAILY_GLOBAL_LIMIT: extra.DAILY_GLOBAL_LIMIT,
    MAX_CONCURRENT_PER_USER: extra.MAX_CONCURRENT_PER_USER,
    MAX_TOTAL_SPEND_USD: extra.MAX_TOTAL_SPEND_USD,
    ALLOW_DEV_BYPASS: extra.ALLOW_DEV_BYPASS,
    ...extra,
  };
}

function mockNetwork(options = {}) {
  const calls = [];
  const saved = global.fetch;
  global.fetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({ href, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
    if (href.includes("jwks.example")) return Response.json({ keys: [jwk] });
    if (href.includes("/moderations")) {
      const input = JSON.parse(init.body).input;
      const flagged = options.flagOutput
        ? String(input).includes("模型脏回复")
        : Boolean(options.flagInput && String(input).includes("违禁输入"));
      return Response.json({ results: [{ flagged }] });
    }
    if (href.includes("/chat/completions")) {
      const auth = new Headers(init.headers).get("authorization");
      assert.equal(auth, "Bearer server-secret");
      const reply = options.dirtyReply ? "模型脏回复" : "云端听到了。";
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ reply, speech_ja: "聞きました。", emotion: "happy", remember: [] }) } }],
        usage: { prompt_tokens: 20, completion_tokens: 10 },
      });
    }
    return new Response("unexpected " + href, { status: 500 });
  };
  return {
    calls,
    restore() { global.fetch = saved; },
  };
}

test("CORS preflight allows Bilibili origins and rejects unknown sites", async () => {
  const allowed = await worker.fetch(new Request("https://claude.ourforever.org/api/chat", {
    method: "OPTIONS",
    headers: { origin: "https://www.bilibili.com", "access-control-request-method": "POST" },
  }), env());
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://www.bilibili.com");
  assert.match(allowed.headers.get("access-control-allow-methods"), /POST/);
  assert.match(allowed.headers.get("access-control-allow-headers"), /X-Toy-Identity-Token/);
  assert.equal(allowed.headers.get("vary"), "Origin");

  const mobile = await worker.fetch(new Request("https://claude.ourforever.org/api/status", {
    method: "OPTIONS",
    headers: { origin: "https://m.bilibili.com" },
  }), env());
  assert.equal(mobile.headers.get("access-control-allow-origin"), "https://m.bilibili.com");

  const subdomain = await worker.fetch(new Request("https://claude.ourforever.org/api/status", {
    method: "OPTIONS",
    headers: { origin: "https://www.bilibili.com" },
  }), env());
  assert.equal(subdomain.status, 204);

  const denied = await worker.fetch(new Request("https://claude.ourforever.org/api/chat", {
    method: "OPTIONS",
    headers: { origin: "https://evil.example" },
  }), env());
  assert.equal(denied.status, 403);
});

test("Toy requests without a verified JWT are rejected and client user ids are ignored", async () => {
  const net = mockNetwork();
  try {
    const res = await worker.fetch(new Request("https://claude.ourforever.org/api/chat", {
      method: "POST",
      headers: { origin: "https://www.bilibili.com", "content-type": "application/json" },
      body: JSON.stringify({ message: "你好", playerId: "bili:forged", userId: "123" }),
    }), env({ OPENAI_API_KEY: "server-secret" }));
    assert.equal(res.status, 401);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://www.bilibili.com");
  } finally {
    net.restore();
  }
});

test("Verified Toy JWT isolates memories by playerId", async () => {
  const db = memoryDb();
  const net = mockNetwork();
  const tokenA = signJwt({ sub: "player-a", iss: "bili-toy", aud: "claude-study", exp: Math.floor(Date.now() / 1000) + 600 });
  const tokenB = signJwt({ sub: "player-b", iss: "bili-toy", aud: "claude-study", exp: Math.floor(Date.now() / 1000) + 600 });
  try {
    const write = await worker.fetch(new Request("https://claude.ourforever.org/api/memory", {
      method: "POST",
      headers: {
        origin: "https://www.bilibili.com",
        "content-type": "application/json",
        authorization: `Bearer ${tokenA}`,
        "x-toy-identity-token": tokenA,
      },
      body: JSON.stringify({ content: "只属于玩家A的记忆" }),
    }), env({ DB: db }));
    assert.equal(write.status, 200);

    const readB = await worker.fetch(new Request("https://claude.ourforever.org/api/memory", {
      headers: { origin: "https://www.bilibili.com", "x-toy-identity-token": tokenB },
    }), env({ DB: db }));
    const bodyB = await readB.json();
    assert.deepEqual(bodyB.memories, []);

    const readA = await worker.fetch(new Request("https://claude.ourforever.org/api/bootstrap", {
      headers: { origin: "https://www.bilibili.com", authorization: `Bearer ${tokenA}` },
    }), env({ DB: db }));
    const bodyA = await readA.json();
    assert.equal(bodyA.playerId, "bili:player-a");
    assert.equal(bodyA.memories[0].content, "只属于玩家A的记忆");
  } finally {
    net.restore();
  }
});

test("Expired or tampered JWTs are rejected", async () => {
  const net = mockNetwork();
  try {
    const expired = signJwt({ sub: "player-a", iss: "bili-toy", aud: "claude-study", exp: Math.floor(Date.now() / 1000) - 10 });
    const res = await worker.fetch(new Request("https://claude.ourforever.org/api/bootstrap", {
      headers: { origin: "https://www.bilibili.com", authorization: `Bearer ${expired}` },
    }), env());
    assert.equal(res.status, 401);
  } finally {
    net.restore();
  }
});

test("Unsafe user input is refused in character and never reaches chat completions", async () => {
  const net = mockNetwork({ flagInput: true });
  const token = signJwt({ sub: "player-a", iss: "bili-toy", aud: "claude-study", exp: Math.floor(Date.now() / 1000) + 600 });
  try {
    const res = await worker.fetch(new Request("https://claude.ourforever.org/api/chat", {
      method: "POST",
      headers: {
        origin: "https://www.bilibili.com",
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message: "违禁输入", apiKey: "stolen", baseUrl: "https://evil.example/v1" }),
    }), env({ OPENAI_API_KEY: "server-secret" }));
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.moderated, true);
    assert.match(json.reply, /本小姐|书房/);
    assert.equal(net.calls.some((call) => call.href.includes("/chat/completions")), false);
  } finally {
    net.restore();
  }
});

test("Unsafe model replies are replaced with a safe fallback", async () => {
  const net = mockNetwork({ dirtyReply: true, flagOutput: true });
  const token = signJwt({ sub: "player-a", iss: "bili-toy", aud: "claude-study", exp: Math.floor(Date.now() / 1000) + 600 });
  try {
    const res = await worker.fetch(new Request("https://claude.ourforever.org/api/chat", {
      method: "POST",
      headers: {
        origin: "https://www.bilibili.com",
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message: "今天天气真好" }),
    }), env({ OPENAI_API_KEY: "server-secret" }));
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.doesNotMatch(json.reply, /模型脏回复/);
    assert.match(json.reply, /安心|体面/);
  } finally {
    net.restore();
  }
});

test("Daily quota and spend cap return structured errors", async () => {
  const net = mockNetwork();
  const token = signJwt({ sub: "quota-user", iss: "bili-toy", aud: "claude-study", exp: Math.floor(Date.now() / 1000) + 600 });
  const headers = {
    origin: "https://www.bilibili.com",
    "content-type": "application/json",
    authorization: `Bearer ${token}`,
  };
  try {
    const first = await worker.fetch(new Request("https://claude.ourforever.org/api/chat", {
      method: "POST", headers, body: JSON.stringify({ message: "你好呀" }),
    }), env({ OPENAI_API_KEY: "server-secret", DAILY_USER_LIMIT: "1" }));
    assert.equal(first.status, 200);

    const second = await worker.fetch(new Request("https://claude.ourforever.org/api/chat", {
      method: "POST", headers, body: JSON.stringify({ message: "再问一句" }),
    }), env({ OPENAI_API_KEY: "server-secret", DAILY_USER_LIMIT: "1" }));
    const limited = await second.json();
    assert.equal(second.status, 429);
    assert.equal(limited.code, "DAILY_USER_LIMIT");

    const budget = await worker.fetch(new Request("https://claude.ourforever.org/api/chat", {
      method: "POST",
      headers: { ...headers, authorization: `Bearer ${signJwt({ sub: "budget-user", iss: "bili-toy", aud: "claude-study", exp: Math.floor(Date.now() / 1000) + 600 })}` },
      body: JSON.stringify({ message: "还在吗" }),
    }), env({ OPENAI_API_KEY: "server-secret", MAX_TOTAL_SPEND_USD: "0" }));
    const capped = await budget.json();
    assert.equal(budget.status, 503);
    assert.equal(capped.code, "BUDGET_EXCEEDED");
  } finally {
    net.restore();
  }
});
