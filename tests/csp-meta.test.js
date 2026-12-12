import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

import {
  collectScriptHashes,
  collectStyleHashes,
  buildCspPolicy,
  injectCspMeta,
  SVELTEKIT_ANNOUNCER_STYLE,
} from "../scripts/csp_meta.js";

const sha = (text) => `sha256-${crypto.createHash("sha256").update(text, "utf8").digest("base64")}`;
const head = `<!doctype html><html><head><meta charset="UTF-8"><style>body{color:red}</style><script>var a=1;</script></head><body></body></html>`;

test("hashes inline script text with sha256/base64 over exact UTF-8 inner text", () => {
  const html = `<script>\n  var x = "é";\n</script>`;
  const hashes = collectScriptHashes(html);
  assert.deepEqual(
    [...hashes],
    [`sha256-${crypto.createHash("sha256").update('\n  var x = "é";\n', "utf8").digest("base64")}`],
  );
});

test("ignores scripts with a src attribute", () => {
  const html = `<script src="/app.js"></script><script>var b=2;</script>`;
  const hashes = collectScriptHashes(html);
  assert.equal(hashes.size, 1);
  assert.ok(!hashes.has(sha("")));
  assert.ok(hashes.has(sha("var b=2;")));
});

test("does not confuse data-src/data-type with src/type", () => {
  const html = `<script data-src="/x.js">inline()</script><script data-type="application/json">alsoInline()</script>`;
  const hashes = collectScriptHashes(html);
  assert.equal(hashes.size, 2);
  assert.ok(hashes.has(sha("inline()")));
  assert.ok(hashes.has(sha("alsoInline()")));
});

test("ignores non-executable script types", () => {
  const html = `<script type="application/json">{"a":1}</script><script type="application/ld+json">{}</script><script type="module">var c=3;</script>`;
  const hashes = collectScriptHashes(html);
  assert.equal(hashes.size, 1);
  assert.ok(hashes.has(sha("var c=3;")));
});

test("dedupes identical inline scripts", () => {
  const hashes = collectScriptHashes(`<script>same()</script><script>same()</script>`);
  assert.equal(hashes.size, 1);
});

test("matches script/style end tags carrying whitespace or attributes", () => {
  const html = `<script>var s=1;</script ><script>var t=2;</script foo="bar"><style>a{color:red}</style foo="bar" >`;
  const scripts = collectScriptHashes(html);
  assert.ok(scripts.has(sha("var s=1;")));
  assert.ok(scripts.has(sha("var t=2;")));
  assert.ok(collectStyleHashes(html).has(sha("a{color:red}")));
});

test("collects inline style text", () => {
  const hashes = collectStyleHashes(`<style>:root{--a:1}</style><style>:root{--a:1}</style>`);
  assert.equal(hashes.size, 1);
  assert.ok(hashes.has(sha(":root{--a:1}")));
});

test("policy carries required directives and quoted hashes", () => {
  const policy = buildCspPolicy(new Set([sha("s")]), new Set([sha("c")]));
  for (const d of [
    "default-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ]) {
    assert.ok(policy.includes(d), `missing ${d}`);
  }
  assert.ok(policy.includes(`script-src 'self' '${sha("s")}'`));
  assert.ok(policy.includes(`style-src 'self' '${sha("c")}'`));
  assert.ok(
    policy.includes(`style-src-attr 'unsafe-hashes' '${sha(SVELTEKIT_ANNOUNCER_STYLE)}'`),
    "style-src-attr must allow exactly SvelteKit's announcer style under 'unsafe-hashes'",
  );
  assert.ok(!policy.includes("unsafe-inline"));
  assert.ok(!policy.includes("unsafe-eval"));
  for (const metaIgnored of ["frame-ancestors", "report-uri", "report-to", "sandbox"]) {
    assert.ok(!policy.includes(metaIgnored), `meta-ignored directive ${metaIgnored} present`);
  }
});

test("injects the CSP meta right after the charset meta, before style/script", () => {
  const out = injectCspMeta(head);
  const charsetAt = out.indexOf('<meta charset="UTF-8">');
  const cspAt = out.indexOf('http-equiv="Content-Security-Policy"');
  const styleAt = out.indexOf("<style>");
  const scriptAt = out.indexOf("<script>");
  assert.ok(charsetAt >= 0 && cspAt > charsetAt);
  assert.ok(cspAt < styleAt && cspAt < scriptAt);
  assert.ok(out.includes(`content="default-src 'self'; script-src 'self' '${sha("var a=1;")}'`));
});

test("replaces a prior CSP meta instead of stacking", () => {
  const once = injectCspMeta(head);
  const twice = injectCspMeta(once);
  assert.equal(twice.split('http-equiv="Content-Security-Policy"').length - 1, 1);
  assert.equal(once, twice);
});

test("fails closed when the charset meta is absent", () => {
  assert.throws(() => injectCspMeta(`<!doctype html><html><head><script>var a=1;</script></head></html>`), /charset/i);
});

test("fails closed when there is no inline script to hash", () => {
  assert.throws(() => injectCspMeta(`<!doctype html><html><head><meta charset="UTF-8"></head></html>`), /0 inline/i);
});
