import { encryptedServer, newKey, PART_SIZE } from "../../lib/remote.js";
import { createCipheriv, createHmac, randomBytes, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import assert from "node:assert/strict";

const key = newKey(),
  id = newKey();
const data = randomBytes(20 * PART_SIZE + 177);
const replacement = randomBytes(data.length);
const replacementReads = [], reads = [],
  calls = [];
const json = (body) => ({ status: 200, type: "application/json", body: Buffer.from(JSON.stringify(body)) });
const row = { id, mtime: 1000, bytes: data.length };
let dropped = false,
  deleted = false;
const server = encryptedServer(
  key,
  async (method, path, expected) => {
    if (path === "/meta") return json({ ok: true });
    if(path==="/list"){
      if(row.mtime===1001)row.rev="c".repeat(32);
      row.mtime=1001;
    }
    if(row.rev&&path!=="/list"&&path!=="/feed")assert.equal(expected?.rev,row.rev);
    if (path === "/feed" || path === "/list")
      return json({ items: deleted ? [] : [row], tiles: { [id]: "YWJj" } });
    if (path === "/j/" + id) return json({ prompt: "测试", seed: row.rev?2:row.mtime-1000 });
    if (path === "/d/" + id && method === "DELETE") {
      deleted = true;
      return json({ ok: true });
    }
    if (path.startsWith("/part/" + id + "/")) {
      const index = Number(path.split("/").pop());
      if (index === 2 && !dropped) {
        dropped = true;
        await new Promise((r) => setTimeout(r, 80));
        return { status: 409 };
      }
      if(!row.rev)(row.mtime===1000?reads:replacementReads).push(index);
      return {
        status: 200,
        type: "image/png",
        body: (row.mtime===1000||row.rev?data:replacement).subarray(index * PART_SIZE, (index + 1) * PART_SIZE),
        size: data.length,
      };
    }
    throw Error(path);
  },
  async (input) => {
    if(input.op==="ping")return json({state:"online"});
    calls.push(input);
    return input.op === "original"
      ? { status: 200, type: "image/png", body: data }
      : json({ state: input.op === "status" ? "done" : "accepted" });
  },
);
const listen = (s) =>
  new Promise((resolve) => s.listen(0, "127.0.0.1", () => resolve("http://127.0.0.1:" + s.address().port)));
const source = await listen(server);
const topic =
  "dsg-" +
  createHmac("sha256", Buffer.from(key, "hex")).update("dsh-gallery/v1/topic").digest("hex").slice(0, 40);
const directory = createServer((req, res) => {
  const route = new URL(req.url, "http://127.0.0.1");
  const mode = route.searchParams.get("case");
  if (route.pathname === "/redirected") throw Error("redirected");
  if (
    route.pathname !== "/" + topic + "/json" ||
    route.searchParams.get("poll") !== "1" ||
    route.searchParams.get("since") !== "latest"
  )
    return res.writeHead(404).end();
  if (mode === "redirect") return res.writeHead(302, { Location: "/redirected" }).end();
  const nonce = randomBytes(12);
  const c = createCipheriv(
    "aes-256-gcm",
    createHmac("sha256", Buffer.from(key, "hex")).update("dsh-gallery/v1/address").digest(),
    nonce,
  );
  const body = Buffer.concat([
    c.update(
      JSON.stringify({
        time: Date.now() - (mode === "stale" ? 43200100 : 0),
        url: mode === "host" ? "https://a.trycloudflare.com.example.com" : "https://a.trycloudflare.com",
        backup: "https://b.free.pinggy.net",
      }),
    ),
    c.final(),
  ]);
  if (mode === "damaged") body[0] ^= 1;
  res.end(
    JSON.stringify({ message: Buffer.concat([nonce, c.getAuthTag(), body]).toString("base64url") }) + "\n",
  );
});
const ntfy = await listen(directory);
try {
  const child = spawn(
    "java",
    [
      "-ea",
      "-cp",
      "build/test:" + process.env.JSON_JAR,
      "cn.dsh.gallery.Regression",
      key,
      source,
      ntfy,
      id,
      createHash("sha256").update(data).digest("hex"),
      createHash("sha256").update(replacement).digest("hex"),
    ],
    { stdio: "inherit" },
  );
  assert.equal(await new Promise((r) => child.on("exit", r)), 0);
  // Bytes already in flight may arrive at the server after the client cancels.
  // The five authenticated parts must never be requested twice.
  assert.deepEqual(
    reads.filter((v) => v < 5),
    [0, 1, 2, 3, 4],
  );
  assert.deepEqual(
    reads.slice(-16),
    Array.from({ length: 16 }, (_, i) => i + 5),
  );
  assert.deepEqual(replacementReads,Array.from({length:21},(_,i)=>i));
  assert.equal(deleted, true);
  assert.deepEqual(
    calls.map((x) => x.op),
    ["submit", "status", "original"],
  );
  assert.equal(calls[0].seed, 0);
  assert.equal(calls[0].prompt, "星空🌿".repeat(800)+"完整结尾");
  console.log(
    "PASS v1 Node server ↔ Android Java client (loopback only), retry starts at 2, 21 distinct parts",
  );
} finally {
  directory.close();
  server.close();
}
