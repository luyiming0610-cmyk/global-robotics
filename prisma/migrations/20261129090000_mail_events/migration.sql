CREATE TABLE mail_events (
  key text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('rfq-receipt', 'rfq-admin', 'quote-accepted', 'quote-declined', 'order-confirmed', 'order-shipped', 'order-delivered', 'order-cancelled')),
  reference text NOT NULL CHECK (char_length(reference) BETWEEN 1 AND 160 AND reference ~ '^[ -~]+$'),
  recipient text,
  live boolean NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'accepted', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "dueAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sentAt" timestamptz(3),
  "lastError" text CHECK ("lastError" IS NULL OR char_length("lastError") <= 64)
);

CREATE INDEX "mail_events_live_status_dueAt_idx"
ON mail_events(live, status, "dueAt");
