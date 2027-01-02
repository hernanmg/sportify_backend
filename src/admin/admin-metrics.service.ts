import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Team } from '../teams/entities/teams.entity';
import { PlayerRoster } from '../roster/entities/player-roster.entity';
import { SportEvent, SportEventType } from '../events/entities/sport-event.entity';

@Injectable()
export class AdminMetricsService {
  constructor(
    @InjectRepository(Team)
    private readonly teamRepository: Repository<Team>,
    @InjectRepository(PlayerRoster)
    private readonly rosterRepository: Repository<PlayerRoster>,
    @InjectRepository(SportEvent)
    private readonly eventRepository: Repository<SportEvent>,
  ) {}

  async getDashboardMetrics(): Promise<Record<string, unknown>> {
    const totalTeams = await this.teamRepository.count();
    const playersRaw = await this.rosterRepository
      .createQueryBuilder('roster')
      .select('COUNT(DISTINCT roster.player_id)', 'count')
      .getRawOne<{ count: string }>();
    const totalPlayers = Number(playersRaw?.count ?? 0);

    const matchesPlayed = await this.eventRepository.count({
      where: { type: SportEventType.MATCH },
    });

    return {
      organization_overview: {
        total_teams: totalTeams,
        total_players: totalPlayers,
      },
      competition_stats: {
        matchday: 0,
        total_matchdays: 0,
        goals_total: 0,
        average_goals_per_match: 0,
        matches_played: matchesPlayed,
      },
      recentActivity: [],
    };
  }
}
