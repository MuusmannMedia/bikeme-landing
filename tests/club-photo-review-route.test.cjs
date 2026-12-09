const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync(new URL("../app/api/clubs/gallery/route.ts", `file://${__filename}`), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;
const club = "83d55868-0bb2-4d54-854d-ffbb7682dabb";
const post = "ad316beb-364c-4046-9832-cfa039cb8bf2";
const photo = "12d7695f-0dd5-4f59-96ad-faa4eb544c00";
const actor = "b3e2e356-d0a6-4e47-a26d-9ae07b322123";

function fixture({ moderator = true, origin = true } = {}) {
  class GalleryError extends Error {
    constructor(kind) { super(kind); this.kind = kind; }
  }
  const calls = [];
  const requireRoute = name => ({
    "next/server": { NextResponse: Response },
    "@/lib/clubs/content-contract": {},
    "@/lib/clubs/gallery-contract": { GalleryError, galleryLimits: { page: 24 } },
    "@/lib/clubs/gallery-normalize": {},
    "@/lib/clubs/gallery-server": {
      galleryBody: request => request.blob(),
      galleryRpc: async (_client, method, args) => {
        calls.push([method, args]);
        if (method.startsWith("club_gallery_review_") && !moderator) throw new GalleryError("access");
        if (method.endsWith("_image")) return Buffer.from("fixture JPEG").toString("base64");
        return { items: [] };
      },
    },
    "@/lib/clubs/request-origin": { isClubRequestOrigin: () => origin },
    "@/lib/clubs/types": { isClubId: value => /^[a-f0-9-]{36}$/i.test(value) },
    "@/lib/supabase/proxy": { preventAuthCaching: response => {
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    } },
    "@/lib/supabase/server": {
      createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: actor } } }) } }),
    },
  })[name] ?? require(name);
  const route = {};
  vm.runInThisContext(`(function(require,exports){${compiled}\n})`)(requireRoute, route);
  return { route, calls };
}

function request(params, inputActor = actor, body) {
  const headers = { "X-Gallery-Actor": inputActor };
  if (body) headers["Content-Type"] = "application/json";
  const query = new URLSearchParams({ clubId: club, ...params });
  const result = new Request(`https://fixture.invalid/api/clubs/gallery?${query}`, {
    method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body),
  });
  result.nextUrl = new URL(result.url);
  return result;
}

test("review metadata stays private and a mismatched account cannot reach the RPC", async () => {
  const { route, calls } = fixture({ moderator: false });
  assert.equal((await route.GET(request({ variant: "review-queue" }, "other"))).status, 401);
  assert.deepEqual(calls, []);
  assert.equal((await route.GET(request({ variant: "review-queue" }))).status, 403);
  const result = await route.GET(request({ variant: "my-submissions" }));
  assert.deepEqual(await result.json(), { userId: actor, photos: [], next: null });
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
});

test("moderator preview uses its own RPC and binds the photo to its post", async () => {
  const { route, calls } = fixture();
  const params = { variant: "review-image", id: photo, kind: "post_image" };
  assert.equal((await route.GET(request(params))).status, 400);
  const response = await route.GET(request({ ...params, postId: post }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(calls, [["club_gallery_review_image", {
    p_club: club, p_photo: photo, p_kind: "post_image", p_post: post, p_thumbnail: false,
  }]]);
});

test("a review decision requires same origin and calls the authorized review RPC", async () => {
  const body = { type: "review", id: photo, kind: "post_attachment", postId: post, decision: "approve" };
  const crossOrigin = fixture({ origin: false });
  assert.equal((await crossOrigin.route.POST(request({}, actor, body))).status, 403);
  assert.deepEqual(crossOrigin.calls, []);
  const { route, calls } = fixture();
  assert.equal((await route.POST(request({}, actor, { ...body, decision: "approved" }))).status, 400);
  assert.equal((await route.POST(request({}, actor, body))).status, 200);
  assert.deepEqual(calls, [["club_gallery_review_photo", {
    p_club: club, p_photo: photo, p_kind: "post_attachment", p_post: post, p_decision: "approve",
  }]]);
});
