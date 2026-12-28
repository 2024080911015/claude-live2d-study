const esbuild = require("esbuild");
const path = require("node:path");

async function loadWorker() {
  const bundle = await esbuild.build({
    absWorkingDir: path.resolve(__dirname, ".."),
    entryPoints: ["src/worker/index.ts"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    plugins: [{
      name: "mock-worker-runtime",
      setup(b) {
        b.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: "runtime", namespace: "test" }));
        b.onLoad({ filter: /^runtime$/, namespace: "test" }, () => ({ contents: "export class DurableObject {}" }));
      },
    }],
  });
  return (await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"))).default;
}

function memoryDb(store = { personas: new Map(), memories: [], messages: [] }) {
  return {
    store,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => {
              if (sql.includes("FROM personas")) return store.personas.get(args[0]) ?? null;
              if (sql.includes("COUNT(*)") && sql.includes("memories")) {
                return { n: store.memories.filter((row) => row.owner === args[0]).length };
              }
              if (sql.includes("COUNT(*)") && sql.includes("messages")) {
                return { n: store.messages.filter((row) => row.owner === args[0]).length };
              }
              if (sql.includes("FROM memories") && sql.includes("content")) {
                return store.memories.find((row) => row.owner === args[0] && row.content === args[1]) ?? null;
              }
              return null;
            },
            all: async () => {
              if (sql.includes("FROM memories")) {
                return { results: store.memories.filter((row) => row.owner === args[0]) };
              }
              if (sql.includes("FROM messages")) {
                return { results: store.messages.filter((row) => row.owner === args[0]).slice(-args[1]) };
              }
              return { results: [] };
            },
            run: async () => {
              if (sql.includes("INSERT INTO personas")) {
                store.personas.set(args[0], {
                  name: args[1], personality: args[2], likes: args[3], address_as: args[4], system_prompt: args[5],
                });
              }
              if (sql.includes("INSERT INTO memories")) {
                store.memories.push({ id: args[0], owner: args[1], content: args[2], source: args[3], created_at: args[4], updated_at: args[5] });
              }
              if (sql.includes("INSERT INTO messages")) {
                store.messages.push({
                  id: args[0], owner: args[1], role: args[2], content: args[3], emotion: args[4], speech_ja: args[5], created_at: args[6],
                });
              }
              if (sql.includes("DELETE FROM messages")) {
                store.messages = store.messages.filter((row) => row.owner !== args[0]);
              }
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
}

module.exports = { loadWorker, memoryDb };
