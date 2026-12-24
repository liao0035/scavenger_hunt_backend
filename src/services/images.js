const { randomUUID } = require("node:crypto");
const { Storage } = require("@google-cloud/storage");

const { BadRequestError } = require("../middleware/errors");

const storage = new Storage({
  keyFilename: process.env.GOOGLE_STORAGE_SECRET_PATH,
});

const bucket = storage.bucket(process.env.GOOGLE_STORAGE_BUCKET_NAME);
console.log("this is bucket name", bucket.name);

const uploadMany = async (files = []) =>
  Promise.all(
    files.map(({ mimetype, buffer }) => {
      // The stored name is "<timestamp>-<uuid>": unique, and the user's own file name
      // (spaces, symbols, personal words) never reaches the bucket or the url.
      const filename = `${Date.now()}-${randomUUID()}`;
      const blob = bucket.file(filename);
      const blobStream = blob.createWriteStream({
        resumable: false,
        // the name has no extension, so tell Cloud Storage what the file is
        contentType: mimetype,
      });

      // write streams emit different events depending on the status of the file.
      // we will want to handle the `error` and `finish` events
      // since we don't know how long the file upload will take,
      // we will create a Promise, and either `resovle` the promise
      // with the uploaded image url if it is successful,
      // or `reject` the promise with an error
      // if we receive an `error` event from the WriteStream.
      const url = new Promise((resolve, reject) => {
        // we define our event handlers first
        blobStream.on("error", (err) => {
          reject(new BadRequestError(err.message));
        });
        blobStream.on("finish", async () => {
          // this is the format of the public url created in Cloud Storage
          resolve(`https://storage.googleapis.com/${bucket.name}/${blob.name}`);
        });

        // then start the upload, and allow the event handlers created above to run
        // when the upload is complete / errors out
        blobStream.end(buffer);
      });
      return url;
    })
  );

module.exports = {
  uploadMany,
};
