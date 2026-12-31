-- Ubicación en mapa para eventos, convocatorias y entrenamientos recurrentes.
-- Las convocatorias se guardan en sport_events.

ALTER TABLE IF EXISTS sport_events
  ADD COLUMN IF NOT EXISTS location_lat DOUBLE PRECISION NULL,
  ADD COLUMN IF NOT EXISTS location_lng DOUBLE PRECISION NULL,
  ADD COLUMN IF NOT EXISTS location_url TEXT NULL;

ALTER TABLE IF EXISTS training_schedules
  ADD COLUMN IF NOT EXISTS location_lat DOUBLE PRECISION NULL,
  ADD COLUMN IF NOT EXISTS location_lng DOUBLE PRECISION NULL,
  ADD COLUMN IF NOT EXISTS location_url TEXT NULL;
