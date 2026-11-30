-- Separate database for the automated test suite, so tests never touch development data.
CREATE DATABASE pathwise_test OWNER pathwise;
-- Databases for the browser end-to-end suite (one per parallel runner).
CREATE DATABASE pathwise_e2e OWNER pathwise;
CREATE DATABASE pathwise_e2e_admin OWNER pathwise;
CREATE DATABASE pathwise_e2e_faculty OWNER pathwise;
CREATE DATABASE pathwise_e2e_insights OWNER pathwise;
