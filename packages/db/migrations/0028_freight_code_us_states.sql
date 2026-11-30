-- The middle part of a freight code is now a US state or DC (ADR 0025). Codes that still say US get the
-- state of the transport's first pickup; when that is not a two-letter state the code is cleared.
-- Equipment and mode stay as they are.
UPDATE "transport" t
SET "freight_code" = CASE
  WHEN s.state ~ '^[A-Z]{2}$' AND s.state <> 'US'
    THEN substr(t."freight_code", 1, 2) || s.state || substr(t."freight_code", 5)
  ELSE NULL
END
FROM (
  SELECT st.transport_id, upper(trim(l.state)) AS state
  FROM "stop" st
  JOIN "location" l ON l.id = st.location_id
  WHERE st.sequence = 1
) s
WHERE s.transport_id = t.id AND t."freight_code" IS NOT NULL AND substr(t."freight_code", 3, 2) = 'US';