const { Router } = require("express");
const multer = require("multer");

const listingController = require("../controllers/listing");
const sanitizeBody = require("../middleware/sanitizeBody");
const validObjectId = require("../middleware/validObjectId");
const addImages = require("../middleware/addImages");
const validateListing = require("../middleware/validateListing");
const isAuthenticated = require("../middleware/isAuthenticated");
const optionalAuth = require("../middleware/optionalAuth");
const addFormData = multer();

const router = Router();

// Public route: guests can browse the listing list without logging in
// (a logged-in user is recognised, to hide listings they were declined from)
router.get("/", optionalAuth, listingController.getAll);

// "/mine" must stay before "/:id", or "mine" would be read as a listing id
router.get("/mine", isAuthenticated, listingController.getMine);

// Public route: guests can read one listing; the service hides the private part
// (buyer, location, suggestion...) from anybody who is not the owner or the buyer
router.get("/:id", optionalAuth, validObjectId, listingController.getById);

// Every route below this line requires a valid token
router.use(isAuthenticated);

router.post("/", addImages, sanitizeBody, listingController.create);
router.put(
  "/:id",
  validObjectId,
  addImages,
  sanitizeBody,
  validateListing(true),
  listingController.replace,
);
router.patch(
  "/:id",
  validObjectId,
  addImages,
  sanitizeBody,
  listingController.update,
);
router.delete("/:id", validObjectId, listingController.deleteOne);

router.post("/:id/interested", validObjectId, listingController.interested);

router.post(
  "/:id/suggest",
  validObjectId,
  addFormData.none(), //to parse form-data that require no file uploads
  sanitizeBody,
  listingController.suggest,
);

router.post("/:id/agree", validObjectId, listingController.agree);

router.post(
  "/:id/reschedule",
  validObjectId,
  addFormData.none(),
  sanitizeBody,
  listingController.reschedule,
);

router.post("/:id/decline", validObjectId, listingController.decline);

router.post("/:id/reset", validObjectId, listingController.reset);

router.post("/:id/flush", validObjectId, listingController.flush);

module.exports = router;
