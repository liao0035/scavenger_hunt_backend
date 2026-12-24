// Fictional environment for modules that read process.env when first loaded.
// Require this file BEFORE any module from src/, and never put real secrets here.
process.env.JWT_SECRET = "test-secret";
process.env.GOOGLE_STORAGE_BUCKET_NAME = "test-bucket";
// the image service only builds a client; make sure no real key file is used
delete process.env.GOOGLE_STORAGE_SECRET_PATH;
