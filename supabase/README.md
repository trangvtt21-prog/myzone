# Myzone cloud database

`migrations/` is the source of truth. `setup.sql` joins them for a single paste into a new project (`npm run setup:sql` rebuilds it).

Every table is readable and writable only by the signed-in owner of the row. Step by step guide: [docs/CLOUD_SETUP.md](../docs/CLOUD_SETUP.md).
