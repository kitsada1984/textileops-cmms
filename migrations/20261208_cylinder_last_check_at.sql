-- migrations/20261208_cylinder_last_check_at.sql
-- Monotonic tie-breaker for the inspection → cylinder sync.
--
-- Last_Check_Date only carries the inspection's calendar day, so two
-- inspections on the same day were ordered by save order: an older same-day
-- result saved later could overwrite the newer one. Last_Check_At stores the
-- inspection's own timestamp (created_at) so the guard compares
-- (doc_date, check_at) and only lets the same or a newer inspection win.
--
-- Rows created before this column exists stay NULL and keep the old date-only
-- behaviour until an inspection sync stamps them.

ALTER TABLE cylinders ADD COLUMN Last_Check_At TEXT;
