-- Fotos de perfil (se sirven por /avatars/:token) y capitanía por equipo
CREATE TABLE IF NOT EXISTS user_avatars (
  user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token VARCHAR(64) NOT NULL UNIQUE,
  mime_type VARCHAR(20) NOT NULL,
  data BYTEA NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS team_captains (
  id SERIAL PRIMARY KEY,
  team_id INT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  rank INT NOT NULL,
  acting BOOLEAN NOT NULL DEFAULT FALSE,
  acting_until TIMESTAMPTZ,
  granted_by INT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (team_id, rank),
  UNIQUE (team_id, player_id)
);
