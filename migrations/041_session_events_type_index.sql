CREATE INDEX IF NOT EXISTS idx_session_events_type_time
  ON session_events(event_type, emitted_at_ms);
