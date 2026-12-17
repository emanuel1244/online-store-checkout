-- Separate database for integration tests so they never touch development data.
CREATE DATABASE checkout_test OWNER checkout;
