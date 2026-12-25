import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const html = await readFile(resolve(dirname(fileURLToPath(import.meta.url)), "index.html"));
const port = Number(process.env.YOURMOVE_FIXTURE_PORT || 4174);
const server = createServer((request, response) => {
  if (request.method !== "GET" || !["/", "/form"].includes(new URL(request.url, "http://127.0.0.1").pathname)) {
    response.writeHead(404).end("Not found");
    return;
  }
  response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  response.end(html);
});
server.listen(port, "127.0.0.1", () => console.log(`Synthetic form fixture at http://127.0.0.1:${port}/form`));
