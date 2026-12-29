const db = require("../helpers/testDb");

const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const Listing = require("../../src/models/Listing");
const listingService = require("../../src/services/listing");

const { idOf, suggestionBody } = db;

describe("listing service", () => {
  let owner;
  let buyer;
  let other;

  // the first run downloads the MongoDB binary, so allow plenty of time
  before(db.startDb, { timeout: 300000 });
  after(db.stopDb);

  beforeEach(async () => {
    await db.clearDb();
    owner = await db.createUser("Owner");
    buyer = await db.createUser("Buyer");
    other = await db.createUser("Other");
  });

  describe("interested", () => {
    it("moves an available listing to INTERESTED and stores the buyer", async () => {
      const listing = await db.createListing(owner);

      const result = await listingService.interested(
        idOf(listing),
        idOf(buyer),
      );

      assert.equal(result.status, "INTERESTED");
      assert.equal(idOf(result.buyer), idOf(buyer));
    });

    it("does not let owners request their own listing", async () => {
      const listing = await db.createListing(owner);

      await assert.rejects(
        listingService.interested(idOf(listing), idOf(owner)),
        { status: 403 },
      );
    });

    it("rejects a listing that is already in progress", async () => {
      const listing = await db.createListing(owner, {
        status: "INTERESTED",
        buyer: buyer._id,
      });

      await assert.rejects(
        listingService.interested(idOf(listing), idOf(other)),
        { status: 400 },
      );
    });

    it("rejects a buyer the owner declined before", async () => {
      const listing = await db.createListing(owner, {
        declinedBy: [buyer._id],
      });

      await assert.rejects(
        listingService.interested(idOf(listing), idOf(buyer)),
        { status: 403 },
      );
    });
  });

  describe("decline", () => {
    it("makes the listing available again and remembers the buyer", async () => {
      const listing = await db.createListing(owner, {
        status: "INTERESTED",
        buyer: buyer._id,
      });

      const result = await listingService.decline(idOf(listing), idOf(owner));

      assert.equal(result.status, "AVAILABLE");
      assert.equal(result.buyer, null);
      assert.deepEqual(result.declinedBy.map(String), [idOf(buyer)]);
    });

    it("also declines a reschedule request and clears its data", async () => {
      const listing = await db.createListing(owner, {
        status: "RESCHEDULED",
        buyer: buyer._id,
        suggestion: suggestionBody(),
        rescheduleReason: "I work that day",
      });

      await listingService.decline(idOf(listing), idOf(owner));

      const saved = await Listing.findById(listing._id);
      assert.equal(saved.status, "AVAILABLE");
      assert.ok(!saved.buyer);
      assert.ok(!saved.suggestion);
      assert.equal(saved.rescheduleReason, undefined);
      assert.deepEqual(saved.declinedBy.map(String), [idOf(buyer)]);
    });

    it("only lets the owner decline", async () => {
      const listing = await db.createListing(owner, {
        status: "INTERESTED",
        buyer: buyer._id,
      });

      await assert.rejects(
        listingService.decline(idOf(listing), idOf(buyer)),
        { status: 403 },
      );
    });

    it("rejects a listing that has no request to decline", async () => {
      const available = await db.createListing(owner);
      const scheduled = await db.createListing(owner, {
        status: "SCHEDULED",
        buyer: buyer._id,
        suggestion: suggestionBody(),
      });

      await assert.rejects(
        listingService.decline(idOf(available), idOf(owner)),
        { status: 400 },
      );
      await assert.rejects(
        listingService.decline(idOf(scheduled), idOf(owner)),
        { status: 400 },
      );
    });

    it("keeps the listing open for everyone except the declined buyer", async () => {
      const listing = await db.createListing(owner, {
        status: "INTERESTED",
        buyer: buyer._id,
      });
      await listingService.decline(idOf(listing), idOf(owner));

      await assert.rejects(
        listingService.interested(idOf(listing), idOf(buyer)),
        { status: 403 },
      );
      const result = await listingService.interested(
        idOf(listing),
        idOf(other),
      );
      assert.equal(result.status, "INTERESTED");
    });
  });

  describe("suggest", () => {
    it("schedules a pickup from INTERESTED", async () => {
      const listing = await db.createListing(owner, {
        status: "INTERESTED",
        buyer: buyer._id,
      });

      const result = await listingService.suggest(
        idOf(listing),
        idOf(owner),
        suggestionBody(),
      );

      assert.equal(result.status, "SCHEDULED");
      assert.equal(result.suggestion.address, "12 Test Street");
      assert.equal(result.suggestion.time, "10:30");
    });

    it("schedules a new time from RESCHEDULED and clears the reason", async () => {
      const listing = await db.createListing(owner, {
        status: "RESCHEDULED",
        buyer: buyer._id,
        suggestion: suggestionBody(),
        rescheduleReason: "I work that day",
      });

      const result = await listingService.suggest(idOf(listing), idOf(owner), {
        ...suggestionBody(),
        time: "16:00",
      });

      assert.equal(result.status, "SCHEDULED");
      assert.equal(result.suggestion.time, "16:00");
      assert.equal(result.rescheduleReason, undefined);
    });

    it("rejects a listing that is not waiting for a schedule", async () => {
      const listing = await db.createListing(owner);

      await assert.rejects(
        listingService.suggest(idOf(listing), idOf(owner), suggestionBody()),
        { status: 400 },
      );
    });

    it("only lets the owner schedule", async () => {
      const listing = await db.createListing(owner, {
        status: "INTERESTED",
        buyer: buyer._id,
      });

      await assert.rejects(
        listingService.suggest(idOf(listing), idOf(buyer), suggestionBody()),
        { status: 403 },
      );
    });
  });

  describe("reschedule", () => {
    const scheduledListing = () =>
      db.createListing(owner, {
        status: "SCHEDULED",
        buyer: buyer._id,
        suggestion: suggestionBody(),
      });

    it("moves a scheduled listing to RESCHEDULED with a trimmed reason", async () => {
      const listing = await scheduledListing();

      const result = await listingService.reschedule(
        idOf(listing),
        idOf(buyer),
        "  I work that day  ",
      );

      assert.equal(result.status, "RESCHEDULED");
      assert.equal(result.rescheduleReason, "I work that day");
      // the owner can still see the schedule the buyer wants to change
      assert.equal(result.suggestion.address, "12 Test Street");
    });

    it("requires a reason", async () => {
      const listing = await scheduledListing();

      for (const reason of [undefined, "", "   ", 42, { text: "x" }]) {
        await assert.rejects(
          listingService.reschedule(idOf(listing), idOf(buyer), reason),
          { status: 400 },
        );
      }
    });

    it("rejects a reason longer than 255 characters", async () => {
      const listing = await scheduledListing();

      await assert.rejects(
        listingService.reschedule(idOf(listing), idOf(buyer), "x".repeat(256)),
        { name: "ValidationError" },
      );
    });

    it("only lets the buyer of the listing reschedule", async () => {
      const listing = await scheduledListing();

      await assert.rejects(
        listingService.reschedule(idOf(listing), idOf(owner), "Busy"),
        { status: 403 },
      );
      await assert.rejects(
        listingService.reschedule(idOf(listing), idOf(other), "Busy"),
        { status: 403 },
      );
    });

    it("rejects a listing that is not scheduled", async () => {
      const listing = await db.createListing(owner, {
        status: "INTERESTED",
        buyer: buyer._id,
      });

      await assert.rejects(
        listingService.reschedule(idOf(listing), idOf(buyer), "Busy"),
        { status: 400 },
      );
    });
  });

  describe("agree", () => {
    it("lets the buyer accept a scheduled pickup", async () => {
      const listing = await db.createListing(owner, {
        status: "SCHEDULED",
        buyer: buyer._id,
        suggestion: suggestionBody(),
      });

      const result = await listingService.agree(idOf(listing), idOf(buyer));

      assert.equal(result.status, "AGREED");
    });

    it("rejects someone who is not the buyer", async () => {
      const listing = await db.createListing(owner, {
        status: "SCHEDULED",
        buyer: buyer._id,
        suggestion: suggestionBody(),
      });

      await assert.rejects(listingService.agree(idOf(listing), idOf(other)), {
        status: 403,
      });
    });
  });

  describe("reset (the buyer cancels a request)", () => {
    it("makes the listing available again", async () => {
      const listing = await db.createListing(owner, {
        status: "INTERESTED",
        buyer: buyer._id,
      });

      const result = await listingService.reset(idOf(listing), idOf(buyer));

      assert.equal(result.status, "AVAILABLE");
      assert.equal(result.buyer, null);
    });

    it("does not add the buyer to the declined list", async () => {
      const listing = await db.createListing(owner, {
        status: "INTERESTED",
        buyer: buyer._id,
      });

      await listingService.reset(idOf(listing), idOf(buyer));

      const saved = await Listing.findById(listing._id);
      assert.deepEqual(saved.declinedBy, []);
    });

    it("only lets the buyer cancel, not the owner or a stranger", async () => {
      const listing = await db.createListing(owner, {
        status: "INTERESTED",
        buyer: buyer._id,
      });

      await assert.rejects(listingService.reset(idOf(listing), idOf(owner)), {
        status: 403,
      });
      await assert.rejects(listingService.reset(idOf(listing), idOf(other)), {
        status: 403,
      });
    });

    it("cannot cancel once a pickup is scheduled", async () => {
      const listing = await db.createListing(owner, {
        status: "SCHEDULED",
        buyer: buyer._id,
        suggestion: suggestionBody(),
      });

      await assert.rejects(listingService.reset(idOf(listing), idOf(buyer)), {
        status: 400,
      });
    });
  });

  describe("flush", () => {
    it("completes an agreed pickup for the owner", async () => {
      const listing = await db.createListing(owner, {
        status: "AGREED",
        buyer: buyer._id,
        suggestion: suggestionBody(),
      });

      const result = await listingService.flush(idOf(listing), idOf(owner));

      assert.equal(result.status, "FLUSHED");
    });

    it("rejects a listing that was not agreed", async () => {
      const listing = await db.createListing(owner, {
        status: "SCHEDULED",
        buyer: buyer._id,
        suggestion: suggestionBody(),
      });

      await assert.rejects(listingService.flush(idOf(listing), idOf(owner)), {
        status: 400,
      });
    });
  });

  describe("deleteOne", () => {
    it("deletes an available listing for its owner", async () => {
      const listing = await db.createListing(owner);

      await listingService.deleteOne(idOf(listing), idOf(owner));

      assert.equal(await Listing.countDocuments(), 0);
    });

    it("refuses to delete a listing in the middle of a deal", async () => {
      for (const status of ["INTERESTED", "SCHEDULED", "RESCHEDULED", "AGREED"]) {
        const listing = await db.createListing(owner, {
          status,
          buyer: buyer._id,
        });

        await assert.rejects(
          listingService.deleteOne(idOf(listing), idOf(owner)),
          { status: 400 },
        );
      }
      assert.equal(await Listing.countDocuments(), 4);
    });

    it("only lets the owner delete", async () => {
      const listing = await db.createListing(owner);

      await assert.rejects(
        listingService.deleteOne(idOf(listing), idOf(other)),
        { status: 403 },
      );
    });
  });

  describe("getAll", () => {
    beforeEach(async () => {
      await db.createListing(owner, { title: "Open to all" });
      await db.createListing(owner, {
        title: "Declined for Buyer",
        declinedBy: [buyer._id],
      });
      await db.createListing(owner, {
        title: "In progress",
        status: "INTERESTED",
        buyer: other._id,
      });
    });

    const titlesFor = async (userId) =>
      (await listingService.getAll({}, userId)).map((l) => l.title).sort();

    it("only lists available listings for a guest", async () => {
      assert.deepEqual(await titlesFor(undefined), [
        "Declined for Buyer",
        "Open to all",
      ]);
    });

    it("hides listings the user was declined from", async () => {
      assert.deepEqual(await titlesFor(idOf(buyer)), ["Open to all"]);
    });

    it("still shows those listings to everyone else", async () => {
      assert.deepEqual(await titlesFor(idOf(other)), [
        "Declined for Buyer",
        "Open to all",
      ]);
    });

    it("never exposes private fields", async () => {
      const [first] = await listingService.getAll({}, idOf(other));
      const plain = first.toObject();

      for (const field of [
        "buyer",
        "location",
        "suggestion",
        "declinedBy",
        "rescheduleReason",
      ]) {
        assert.equal(field in plain, false, `${field} should be hidden`);
      }
    });
  });

  describe("getById", () => {
    let listing;

    beforeEach(async () => {
      listing = await db.createListing(owner, {
        status: "RESCHEDULED",
        buyer: buyer._id,
        suggestion: suggestionBody(),
        rescheduleReason: "I work that day",
        declinedBy: [other._id],
      });
    });

    it("gives the owner the full picture but never the declined list", async () => {
      const result = await listingService.getById(idOf(listing), idOf(owner));

      assert.equal(result.buyer.name, "Buyer");
      assert.equal(result.suggestion.address, "12 Test Street");
      assert.equal(result.rescheduleReason, "I work that day");
      assert.equal(result.declined, false);
      assert.equal("declinedBy" in result, false);
    });

    it("gives the buyer the schedule and the reason", async () => {
      const result = await listingService.getById(idOf(listing), idOf(buyer));

      assert.equal(result.suggestion.address, "12 Test Street");
      assert.equal(result.rescheduleReason, "I work that day");
      assert.equal(result.declined, false);
    });

    it("hides the deal from a stranger", async () => {
      const stranger = await db.createUser("Stranger");

      const result = await listingService.getById(
        idOf(listing),
        idOf(stranger),
      );

      for (const field of [
        "buyer",
        "location",
        "suggestion",
        "rescheduleReason",
        "declinedBy",
      ]) {
        assert.equal(field in result, false, `${field} should be hidden`);
      }
      assert.equal(result.declined, false);
      assert.equal(result.title, "Test Mug");
    });

    it("gives a guest (no user id) only the public part", async () => {
      const result = await listingService.getById(idOf(listing), undefined);

      for (const field of [
        "buyer",
        "location",
        "suggestion",
        "rescheduleReason",
        "declinedBy",
      ]) {
        assert.equal(field in result, false, `${field} should be hidden`);
      }
      assert.equal(result.declined, false);
      assert.equal(result.title, "Test Mug");
      assert.equal(result.owner.name, "Owner");
    });

    it("tells a declined user that they were declined, and nothing more", async () => {
      const result = await listingService.getById(idOf(listing), idOf(other));

      assert.equal(result.declined, true);
      assert.equal("buyer" in result, false);
      assert.equal("suggestion" in result, false);
      assert.equal("declinedBy" in result, false);
    });

    it("throws 404 for a listing that does not exist", async () => {
      const missingId = new mongoose.Types.ObjectId().toString();

      await assert.rejects(listingService.getById(missingId, idOf(owner)), {
        status: 404,
      });
    });
  });

  describe("getMine", () => {
    it("lists what I own, what I am buying and what I was declined from", async () => {
      await db.createListing(buyer, { title: "I own this" });
      await db.createListing(owner, {
        title: "I am buying this",
        status: "INTERESTED",
        buyer: buyer._id,
      });
      await db.createListing(owner, {
        title: "I was declined",
        declinedBy: [buyer._id],
      });
      await db.createListing(owner, { title: "Unrelated" });

      const mine = await listingService.getMine(idOf(buyer));
      const byTitle = Object.fromEntries(mine.map((l) => [l.title, l]));

      assert.deepEqual(Object.keys(byTitle).sort(), [
        "I am buying this",
        "I own this",
        "I was declined",
      ]);
      assert.equal(byTitle["I own this"].declined, false);
      assert.equal(byTitle["I am buying this"].declined, false);
      assert.equal(byTitle["I was declined"].declined, true);
    });

    it("does not leak a later deal to a declined user", async () => {
      // the declined user must not learn who the next buyer is
      await db.createListing(owner, {
        title: "I was declined",
        status: "SCHEDULED",
        buyer: other._id,
        suggestion: suggestionBody(),
        declinedBy: [buyer._id],
      });

      const [entry] = await listingService.getMine(idOf(buyer));

      assert.equal(entry.declined, true);
      for (const field of [
        "buyer",
        "location",
        "suggestion",
        "rescheduleReason",
        "declinedBy",
      ]) {
        assert.equal(field in entry, false, `${field} should be hidden`);
      }
    });
  });
});
