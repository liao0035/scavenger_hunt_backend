const { model, Schema, Types } = require("mongoose");
const pointSchema = require("./Point");
const suggestionSchema = require("./Suggestion");

const listingSchema = new Schema(
  {
    title: {
      type: String,
      required: [true, "Title is required!"],
      minLength: 3,
      maxLength: 255,
    },
    description: {
      type: String,
      required: [true, "Description is required!"],
      minLength: [3, "Description must be at least 3 characters long"],
      maxLength: 255,
    },
    location: {
      type: pointSchema,
      required: true,
      index: "2dsphere",
    },
    images: {
      type: [String],
      validate: [(images) => images.length > 0, "Minimum 1 image required!"],
    },
    status: {
      type: String,
      enum: [
        "AVAILABLE",
        "INTERESTED",
        "SCHEDULED",
        "RESCHEDULED",
        "AGREED",
        "FLUSHED",
      ],
      required: true,
    },
    owner: {
      type: Types.ObjectId,
      ref: "User",
    },
    buyer: {
      type: Types.ObjectId,
      ref: "User",
    },
    suggestion: {
      type: suggestionSchema,
      required: false,
    },
    // buyers whose request the owner declined; they no longer see this listing
    declinedBy: {
      type: [{ type: Types.ObjectId, ref: "User" }],
      default: [],
    },
    // why the buyer asked for another pickup time (set while RESCHEDULED)
    rescheduleReason: {
      type: String,
      trim: true,
      maxLength: [255, "Reason must be 255 characters or fewer"],
    },
  },
  {
    timestamps: true,
  },
);

module.exports = model("listing", listingSchema);
