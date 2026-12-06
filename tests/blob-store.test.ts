import assert from "node:assert/strict";
import test from "node:test";

import { InMemoryBlobStore } from "../src/capability/storage/index.js";

test("InMemoryBlobStore 按内容寻址存取并支持删除", async () => {
  const store = new InMemoryBlobStore();

  const first = await store.put("hello");
  const second = await store.put("hello");

  assert.equal(first.hash, second.hash);
  assert.equal(first.size, 5);
  assert.equal(first.storageType, "MEMORY");
  assert.equal(store.size, 1);

  assert.equal(await store.exists(first.hash), true);

  const bytes = await store.get(first.hash);
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(new TextDecoder().decode(bytes), "hello");

  assert.equal(await store.delete(first.hash), true);
  assert.equal(await store.exists(first.hash), false);
  assert.equal(await store.get(first.hash), null);
  assert.equal(await store.delete(first.hash), false);
});