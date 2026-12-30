-- Usuario de revision App Store / TestFlight con rol DT y equipo demo propio.
-- Solo se guarda el hash bcrypt de la contrasena.
DO $$
DECLARE
  v_user_id INTEGER;
  v_role_id INTEGER;
  v_sport_id INTEGER;
  v_category_id INTEGER;
  v_team_id INTEGER;
BEGIN
  INSERT INTO users (
    username, email, password_hash, first_name, last_name,
    estado_registro, profile_completion, email_verified, is_active
  ) VALUES (
    'revision', 'revision@myscode.com.ar', '$2a$10$nWzwRI/WLfNlKe2YDRETSeZKdo0UbHW63cYF.d8K.fxflDQpCqutO',
    'Revision', 'KeepSync', 'completed', 80, true, true
  )
  ON CONFLICT (email) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    estado_registro = 'completed',
    profile_completion = GREATEST(users.profile_completion, 80),
    email_verified = true,
    is_active = true,
    updated_at = NOW()
  RETURNING id INTO v_user_id;

  SELECT id INTO v_role_id FROM roles WHERE name = 'dt' LIMIT 1;
  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'Rol dt no encontrado';
  END IF;

  DELETE FROM user_roles WHERE user_id = v_user_id;
  INSERT INTO user_roles (user_id, role_id) VALUES (v_user_id, v_role_id);

  IF EXISTS (SELECT 1 FROM team_members WHERE user_id = v_user_id) THEN
    RETURN;
  END IF;

  SELECT id INTO v_sport_id FROM sports ORDER BY id LIMIT 1;
  IF v_sport_id IS NULL THEN
    RETURN;
  END IF;

  SELECT id INTO v_category_id FROM categories
  WHERE sport_id = v_sport_id AND is_active = true
  ORDER BY sort_order, id LIMIT 1;

  INSERT INTO teams (name, sport_id, category_id, description, created_by_user_id)
  VALUES ('KeepSync Demo', v_sport_id, v_category_id, 'Equipo de revision', v_user_id)
  RETURNING id INTO v_team_id;

  IF v_category_id IS NOT NULL THEN
    INSERT INTO team_categories (team_id, category_id) VALUES (v_team_id, v_category_id);
  END IF;

  INSERT INTO team_members (user_id, team_id, role) VALUES (v_user_id, v_team_id, 'admin');
END $$;
