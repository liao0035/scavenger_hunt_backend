require("../helpers/testEnv");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const TokenService = require("../../src/services/token");
const optionalAuth = require("../../src/middleware/optionalAuth");

/** Runs the middleware with the given headers and reports what it did. */
const run = (headers) => {
  const req = { headers };
  let nextCalls = 0;
  optionalAuth(req, {}, () => {
    nextCalls += 1;
  });
  return { req, nextCalls };
};

describe("optionalAuth middleware", () => {
  it("sets req.user when the token is valid", () => {
    const token = TokenService.sign({
      _id: "user-1",
      name: "Test User",
      avatar: "avatar.png",
    });

    const { req, nextCalls } = run({ authorization: `Bearer ${token}` });

    assert.equal(req.user.id, "user-1");
    assert.equal(nextCalls, 1);
  });

  it("lets a guest through without a user", () => {
    const { req, nextCalls } = run({});

    assert.equal(req.user, undefined);
    assert.equal(nextCalls, 1);
  });

  it("treats a garbage token like a guest", () => {
    const { req, nextCalls } = run({ authorization: "Bearer not-a-token" });

    assert.equal(req.user, undefined);
    assert.equal(nextCalls, 1);
  });

  it("treats a token signed with another secret like a guest", () => {
    const forged = jwt.sign({ id: "user-1" }, "some-other-secret");

    const { req, nextCalls } = run({ authorization: `Bearer ${forged}` });

    assert.equal(req.user, undefined);
    assert.equal(nextCalls, 1);
  });
});
