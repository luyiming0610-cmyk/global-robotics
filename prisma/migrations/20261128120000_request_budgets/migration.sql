CREATE TABLE request_budgets (
  bucket varchar(64) PRIMARY KEY,
  hits integer NOT NULL CHECK (hits > 0),
  expires timestamptz NOT NULL
);
