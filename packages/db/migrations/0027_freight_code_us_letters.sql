-- Freight codes now use US trade letters (ADR 0025): TL/TT/PT/CT/AC become IT/TK/DV/IC/AF.
-- Only the first two letters change; the country and mode stay as they were.
UPDATE "transport"
SET "freight_code" = CASE substr("freight_code", 1, 2)
  WHEN 'TL' THEN 'IT'
  WHEN 'TT' THEN 'TK'
  WHEN 'PT' THEN 'DV'
  WHEN 'CT' THEN 'IC'
  WHEN 'AC' THEN 'AF'
END || substr("freight_code", 3)
WHERE "freight_code" IS NOT NULL AND substr("freight_code", 1, 2) IN ('TL', 'TT', 'PT', 'CT', 'AC');