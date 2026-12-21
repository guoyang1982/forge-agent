-- Employee persona: gender, character, voice, habits, short bio and quirk (JSON, validated in code).
ALTER TABLE company_employees ADD COLUMN persona_json TEXT NOT NULL DEFAULT '{}';
