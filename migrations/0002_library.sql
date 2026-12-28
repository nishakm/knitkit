-- The owner's changes to the shared stitch library. Stitches that ship with the
-- app are in public/data/stitches.json, and a row here with the same id replaces one.
CREATE TABLE library (
  id TEXT PRIMARY KEY,
  data TEXT -- JSON, or NULL to hide a stitch that ships with the app
);
