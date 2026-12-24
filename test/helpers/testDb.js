require("./testEnv");

const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server-core");

const Listing = require("../../src/models/Listing");
const User = require("../../src/models/User");

let mongoServer;

/** Starts an in-memory MongoDB and connects mongoose to it. */
const startDb = async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
};

const stopDb = async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
};

const clearDb = async () => {
  await Promise.all([Listing.deleteMany({}), User.deleteMany({})]);
};

const createUser = (name) => User.create({ name, googleId: `google-${name}` });

/** Creates a valid listing; pass overrides to change status, buyer, etc. */
const createListing = (owner, overrides = {}) =>
  Listing.create({
    title: "Test Mug",
    description: "A fictional mug used by the tests",
    location: { type: "Point", coordinates: [-79.38, 43.65] },
    images: ["https://example.com/mug.png"],
    status: "AVAILABLE",
    owner: owner._id,
    ...overrides,
  });

const suggestionBody = () => ({
  address: "12 Test Street",
  date: new Date("2030-01-15T00:00:00.000Z"),
  time: "10:30",
});

/** Document or ObjectId to the plain string the services work with. */
const idOf = (value) => value._id.toString();

module.exports = {
  startDb,
  stopDb,
  clearDb,
  createUser,
  createListing,
  suggestionBody,
  idOf,
};
