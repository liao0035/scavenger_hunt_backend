const {
  NotFoundError,
  ForbiddenError,
  BadRequestError,
} = require("../middleware/errors");
const Listing = require("../models/Listing");
const imageService = require("./images");

// fields that only the owner and the current buyer may see
const PRIVATE_FIELDS = [
  "buyer",
  "location",
  "suggestion",
  "rescheduleReason",
  "declinedBy",
];

const omitPrivate = (listing) => {
  const publicPart = { ...listing };
  for (const field of PRIVATE_FIELDS) delete publicPart[field];
  return publicPart;
};

const create = async (body, files) => {
  console.log("this is the owner", body.owner);
  const urls = await imageService.uploadMany(files);
  const newListing = new Listing({
    ...body,
    images: urls,
  });
  await newListing.save();
  return newListing;
};

const getAll = async (reqQuery, userId) => {
  const searchQuery = reqQuery.q;
  const distance = reqQuery.distance;
  const show_taken = reqQuery.show_taken;
  const coordinates = [reqQuery.lat, reqQuery.long];
  let filter;

  if (show_taken) {
    filter = { status: { $ne: "FLUSHED" } };
  } else {
    filter = { status: "AVAILABLE" };
  }

  // a logged-in user never sees a listing whose owner declined their request
  if (userId) {
    filter.declinedBy = { $ne: userId };
  }

  if (distance && coordinates[0] && coordinates[1]) {
    filter.location = {
      $near: {
        $geometry: {
          type: "Point",
          coordinates: [parseFloat(coordinates[1]), parseFloat(coordinates[0])],
        },
        $minDistance: 0,
        $maxDistance: parseFloat(distance),
      },
    };
  }

  if (searchQuery) {
    filter.$or = [
      { title: { $regex: searchQuery, $options: "i" } },
      { description: { $regex: searchQuery, $options: "i" } },
    ];
  }

  const allListing = await Listing.find(filter)
    .populate("owner")
    .select("-location")
    .select("-suggestion")
    .select("-buyer")
    .select("-declinedBy")
    .select("-rescheduleReason");

  return allListing;
};

const getById = async (listingId, userId) => {
  let listing = await Listing.findById(listingId)
    .populate("buyer", "-googleId")
    .populate("owner", "-googleId")
    .lean();

  if (!listing)
    throw new NotFoundError(`listing with id ${listingId} not found.`);

  const isBuyer = listing.buyer && listing.buyer._id.toString() === userId;
  const isSeller = listing.owner._id.toString() === userId;
  // only the declined user learns about it; nobody sees who was declined
  const declined = (listing.declinedBy || []).some(
    (id) => id.toString() === userId,
  );

  if (!isBuyer && !isSeller) {
    listing = await Listing.findById(listingId)
      .select("-buyer -location -suggestion -rescheduleReason -declinedBy")
      .populate("owner", "-googleId")
      .lean();
  }

  delete listing.declinedBy;
  return { ...listing, declined };
};

const getMine = async (userId) => {
  const listings = await Listing.find({
    $or: [{ owner: userId }, { buyer: userId }, { declinedBy: userId }],
  })
    .populate("buyer", "-googleId")
    .populate("owner", "-googleId")
    .lean();

  return listings.map((listing) => {
    const isSeller = listing.owner?._id.toString() === userId;
    const isBuyer = listing.buyer?._id.toString() === userId;
    const declined = (listing.declinedBy || []).some(
      (id) => id.toString() === userId,
    );

    // a declined user is no longer part of the deal, so only the public part
    const visible = isSeller || isBuyer ? { ...listing } : omitPrivate(listing);
    delete visible.declinedBy;

    return { ...visible, declined };
  });
};

const replace = async (listingId, userId, body, files) => {
  const foundListing = await Listing.findById(listingId).lean();

  if (!foundListing)
    throw new NotFoundError(`Listing with id ${listingId} not found.`);
  if (foundListing.owner._id.toString() !== userId)
    throw new ForbiddenError("This is not your listing!");

  const urls = await imageService.uploadMany(files);
  const updatedListing = await Listing.findByIdAndUpdate(
    listingId,
    { ...body, images: urls },
    { runValidators: true, new: true },
  );

  return updatedListing;
};

const update = async (listingId, userId, body, files) => {
  const foundListing = await Listing.findById(listingId).lean();

  if (!foundListing)
    throw new NotFoundError(`listing with id ${listingId} not found.`);
  if (foundListing.owner.toString() !== userId)
    throw new ForbiddenError("This is not your listing!");

  if (Array.isArray(files) && files.length) {
    body.images = await imageService.uploadMany(files);
  }

  const updatedListing = await Listing.findByIdAndUpdate(listingId, body, {
    runValidators: true,
    new: true,
  }).populate("owner");

  return updatedListing;
};

const deleteOne = async (listingId, userId) => {
  const foundListing = await Listing.findById(listingId).lean();

  if (!foundListing)
    throw new NotFoundError(`listing with id ${listingId} not found`);
  if (foundListing.owner._id.toString() !== userId)
    throw new ForbiddenError("This is not your listing!!");
  // a listing in the middle of a pickup deal must not disappear on the buyer
  if (foundListing.status !== "AVAILABLE")
    throw new BadRequestError("Only an available listing can be deleted.");

  await Listing.deleteOne({ _id: listingId });
  return foundListing;
};

/* BUYER & USER FLOW */
const interested = async (listingId, buyerId) => {
  const foundListing = await Listing.findById(listingId).populate("owner");

  if (!foundListing)
    throw new NotFoundError(`listing with id ${listingId} not found`);
  if (foundListing.status !== "AVAILABLE")
    throw new BadRequestError("This listing is not available.");

  if (foundListing.owner._id.toString() == buyerId)
    throw new ForbiddenError(
      "This is your listing! You cannot buy your own listing.",
    );
  if (foundListing.declinedBy.some((id) => id.toString() === buyerId))
    throw new ForbiddenError("The owner declined your request.");

  foundListing.status = "INTERESTED";
  foundListing.buyer = buyerId;
  await foundListing.save();
  const foundListingAfterSave = await Listing.findById(listingId)
    .populate("owner")
    .populate("buyer");
  return foundListingAfterSave;
};

// the owner schedules a pickup, also after the buyer asked for another time
const suggest = async (listingId, ownerId, body) => {
  const foundListing =
    await Listing.findById(listingId).populate("owner buyer");

  if (!foundListing)
    throw new NotFoundError(`listing with id ${listingId} not found`);
  if (!["INTERESTED", "RESCHEDULED"].includes(foundListing.status))
    throw new BadRequestError("This listing is not available for this action");
  if (foundListing.owner._id.toString() !== ownerId)
    throw new ForbiddenError(
      "You can only make suggestions for your own listing!",
    );

  foundListing.status = "SCHEDULED";
  foundListing.suggestion = body;
  foundListing.rescheduleReason = undefined;

  await foundListing.save();

  return foundListing;
};

const agree = async (listingId, buyerId) => {
  const foundListing = await Listing.findById(listingId)
    .populate("owner")
    .populate("buyer");

  if (!foundListing)
    throw new NotFoundError(`listing with id ${listingId} not found`);
  if (foundListing.status !== "SCHEDULED")
    throw new BadRequestError("This listing is not available for this action");
  if (foundListing.owner._id.toString() == buyerId)
    throw new ForbiddenError("This is your listing.");
  if (foundListing.buyer._id.toString() !== buyerId)
    throw new ForbiddenError("This is not for you.");

  foundListing.status = "AGREED";
  await foundListing.save();
  return foundListing;
};

// the buyer asks for another pickup time and says why
const reschedule = async (listingId, buyerId, reason) => {
  const foundListing = await Listing.findById(listingId)
    .populate("owner")
    .populate("buyer");

  if (!foundListing)
    throw new NotFoundError(`listing with id ${listingId} not found`);
  if (foundListing.status !== "SCHEDULED")
    throw new BadRequestError("This listing is not available for this action");
  if (foundListing.buyer?._id.toString() !== buyerId)
    throw new ForbiddenError("This is not for you.");
  if (typeof reason !== "string" || !reason.trim())
    throw new BadRequestError(
      "Please tell the owner why you need another time.",
    );

  foundListing.status = "RESCHEDULED";
  foundListing.rescheduleReason = reason;
  await foundListing.save();
  return foundListing;
};

// the owner turns down the buyer's request (or reschedule request):
// the listing is available again for everyone except that buyer
const decline = async (listingId, ownerId) => {
  const foundListing = await Listing.findById(listingId)
    .populate("owner")
    .populate("buyer");

  if (!foundListing)
    throw new NotFoundError(`listing with id ${listingId} not found`);
  if (foundListing.owner._id.toString() !== ownerId)
    throw new ForbiddenError(
      "You can only decline requests for your own listing!",
    );
  if (!["INTERESTED", "RESCHEDULED"].includes(foundListing.status))
    throw new BadRequestError("There is no request to decline.");

  foundListing.declinedBy.push(foundListing.buyer._id);
  foundListing.status = "AVAILABLE";
  foundListing.buyer = null;
  foundListing.suggestion = null;
  foundListing.rescheduleReason = undefined;
  await foundListing.save();
  return foundListing;
};

// the buyer cancels their own request while it is still waiting for the owner
const reset = async (listingId, userId) => {
  const foundListing = await Listing.findById(listingId)
    .populate("owner")
    .populate("buyer");

  if (!foundListing)
    throw new NotFoundError(`listing with id ${listingId} not found`);
  if (foundListing.status !== "INTERESTED")
    throw new BadRequestError("Only a pending request can be cancelled.");
  if (foundListing.buyer?._id.toString() !== userId)
    throw new ForbiddenError("Only the requester can cancel this request.");

  foundListing.status = "AVAILABLE";
  foundListing.suggestion = null;
  foundListing.buyer = null;
  await foundListing.save();
  return foundListing;
};

const flush = async (listingId, ownerId) => {
  const foundListing = await Listing.findById(listingId)
    .populate("owner")
    .populate("buyer");
  if (!foundListing)
    throw new NotFoundError(`listing with id ${listingId} not found`);
  if (foundListing.status !== "AGREED")
    throw new BadRequestError("This listing has not been agreed.");
  if (foundListing.owner._id.toString() !== ownerId)
    throw new ForbiddenError("You can only flush your own listing.");
  foundListing.status = "FLUSHED";
  await foundListing.save();
  const foundListingAfterSave = await Listing.findById(listingId)
    .populate("owner")
    .populate("buyer");
  return foundListingAfterSave;
};

module.exports = {
  create,
  getAll,
  getById,
  getMine,
  replace,
  update,
  deleteOne,
  interested,
  suggest,
  agree,
  reschedule,
  decline,
  reset,
  flush,
};
