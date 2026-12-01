-- ============================================================================
-- AeroTrack Bengaluru — Migration 003: Normalize or NULL Invalid Stored Phones
-- ============================================================================

ALTER TABLE users ALTER COLUMN phone DROP NOT NULL;

UPDATE users
SET phone = CASE
  WHEN regexp_replace(btrim(phone), '[\s\-()]', '', 'g') ~ '^(\+91)?[6-9][0-9]{9}$'
    THEN '+91 ' ||
         substring(regexp_replace(regexp_replace(btrim(phone), '[\s\-()]', '', 'g'), '^\+91', '') FROM 1 FOR 5) ||
         ' ' ||
         substring(regexp_replace(regexp_replace(btrim(phone), '[\s\-()]', '', 'g'), '^\+91', '') FROM 6 FOR 5)
  ELSE NULL
END
WHERE phone IS NOT NULL
  AND phone IS DISTINCT FROM (
    CASE
      WHEN regexp_replace(btrim(phone), '[\s\-()]', '', 'g') ~ '^(\+91)?[6-9][0-9]{9}$'
        THEN '+91 ' ||
             substring(regexp_replace(regexp_replace(btrim(phone), '[\s\-()]', '', 'g'), '^\+91', '') FROM 1 FOR 5) ||
             ' ' ||
             substring(regexp_replace(regexp_replace(btrim(phone), '[\s\-()]', '', 'g'), '^\+91', '') FROM 6 FOR 5)
      ELSE NULL
    END
  );
