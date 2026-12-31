import { EntityManager } from 'typeorm';

export interface ActingCaptainGrant {
  teamId: number;
  teamName: string;
  rank: number;
  until: Date | null;
}

/** Permisos de capitán vigentes otorgados por el DT o admin de un equipo. */
export async function findActingCaptainGrants(
  manager: EntityManager,
  userId: number,
): Promise<ActingCaptainGrant[]> {
  const rows: Array<{
    team_id: number;
    team_name: string;
    rank: number;
    acting_until: Date | null;
  }> = await manager.query(
    `SELECT tc.team_id, t.name AS team_name, tc.rank, tc.acting_until
       FROM team_captains tc
       JOIN players p ON p.id = tc.player_id
       JOIN teams t ON t.id = tc.team_id
      WHERE p.user_id = $1
        AND tc.acting = TRUE
        AND (tc.acting_until IS NULL OR tc.acting_until > NOW())
        AND EXISTS (
          SELECT 1 FROM player_roster pr
           WHERE pr.player_id = tc.player_id AND pr.team_id = tc.team_id
        )
      ORDER BY tc.team_id`,
    [userId],
  );
  return rows.map((r) => ({
    teamId: Number(r.team_id),
    teamName: r.team_name,
    rank: Number(r.rank),
    until: r.acting_until ? new Date(r.acting_until) : null,
  }));
}

export async function isActingCaptain(
  manager: EntityManager,
  userId: number,
  teamId: number,
): Promise<boolean> {
  const grants = await findActingCaptainGrants(manager, userId);
  return grants.some((g) => g.teamId === Number(teamId));
}

export async function listActingCaptainUserIds(
  manager: EntityManager,
  teamId: number,
): Promise<number[]> {
  const rows: Array<{ user_id: number }> = await manager.query(
    `SELECT DISTINCT p.user_id
       FROM team_captains tc
       JOIN players p ON p.id = tc.player_id
      WHERE tc.team_id = $1
        AND p.user_id IS NOT NULL
        AND tc.acting = TRUE
        AND (tc.acting_until IS NULL OR tc.acting_until > NOW())
        AND EXISTS (
          SELECT 1 FROM player_roster pr
           WHERE pr.player_id = tc.player_id AND pr.team_id = tc.team_id
        )`,
    [teamId],
  );
  return rows.map((r) => Number(r.user_id));
}
