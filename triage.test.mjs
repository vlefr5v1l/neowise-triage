import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { server } from "./server.mjs";

let endpoint;

before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  endpoint = `http://127.0.0.1:${server.address().port}/api/triage`;
});

after(() => new Promise((resolve) => server.close(resolve)));

async function post(body) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(3000),
  });
  return { code: response.status, body: await response.json() };
}

test("некорректный ввод и битый JSON дают 400", async () => {
  const invalidTexts = ["", " \n\t ", 42, false, null, [], {}];
  const withText = invalidTexts.map((text) => JSON.stringify({ text }));
  for (const body of ["", "{", "null", "[]", "{}", ...withText]) {
    assert.deepEqual(await post(body), { code: 400, body: { status: "invalid_input" } }, body);
  }
});

for (const [text, topic] of [
  ["Срок доставки?", "delivery"],
  ["Какая цена?", "pricing"],
  ["Как изменить адрес?", "other"],
]) {
  test(`корректный ответ модели даёт тему ${topic} и черновик`, async () => {
    const result = await post(JSON.stringify({ text }));
    assert.equal(result.code, 200);
    assert.equal(result.body.status, "ready");
    assert.equal(result.body.topic, topic);
    assert.ok(result.body.draft.trim());
  });
}

for (const marker of ["error", "bad-json", "bad-topic", "empty-draft", "timeout"]) {
  test(`[${marker}] требует ручного разбора без темы и черновика`, async () => {
    const started = performance.now();
    const result = await post(JSON.stringify({ text: `Цена [${marker}]` }));
    const elapsed = performance.now() - started;
    assert.deepEqual(result, {
      code: 200,
      body: { status: "manual_review", topic: null, draft: null },
    });
    if (marker === "timeout") {
      // Допускаем накладные расходы HTTP и CI, но не все 1200 мс имитатора.
      assert.ok(elapsed >= 250 && elapsed < 900, `Ответ занял ${elapsed} мс`);
    }
  });
}
