# storage/

`uploads/` holds media uploaded through the admin panel when `STORAGE_DRIVER=local`.
nginx serves it at `/uploads/` with year-long immutable caching (file names carry a
content hash, so a changed image always gets a new URL). It is not committed; back it
up with the database (see DEPLOYMENT.md).

`kyc/` holds customers' identity documents, encrypted, and `recordings/` call recordings.
Both are private: they are read back only through the API and must never be served by
nginx. Neither is committed.
