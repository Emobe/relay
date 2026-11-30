-- PostGIS for depot and job locations. The Compose image and Neon may already
-- have it enabled, so this must not fail when it exists.
CREATE EXTENSION IF NOT EXISTS postgis;
