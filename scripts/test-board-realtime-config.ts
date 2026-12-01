import assert from "node:assert/strict";
import { GET } from "../app/api/board/realtime-config/route";

const project = "testproject";
const url = `https://${project}.supabase.co`;
const urlName = "NEXT_PUBLIC_SUPABASE_URL";
const keyName = "NEXT_PUBLIC_SUPABASE_ANON_KEY";
const oldUrl = process.env[urlName];
const oldKey = process.env[keyName];
const token = (role: string, ref = project) =>
  `header.${Buffer.from(JSON.stringify({ role, ref })).toString("base64url")}.signature`;

async function main() {
  process.env[urlName] = url;
  for (const invalid of [token("service_role"), token("authenticated"), token("anon", "otherproject"), "sb_secret_example"]) {
    process.env[keyName] = invalid;
    const response = GET();
    assert.equal(response.status, 204);
    assert.equal(await response.text(), "");
  }

  for (const anonKey of [token("anon"), "sb_publishable_example"]) {
    process.env[keyName] = anonKey;
    assert.deepEqual(await GET().json(), { url, anonKey });
  }

  process.env[urlName] = `${url}.example.net`;
  assert.equal(GET().status, 204);
  delete process.env[urlName];
  assert.equal(GET().status, 204);
  console.log("Realtime runtime configuration serves only public Supabase configuration.");
}

void main().finally(() => {
  if (oldUrl === undefined) delete process.env[urlName]; else process.env[urlName] = oldUrl;
  if (oldKey === undefined) delete process.env[keyName]; else process.env[keyName] = oldKey;
});
