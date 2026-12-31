import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TeamCaptain } from './entities/team-captain.entity';
import { TeamsService } from './teams.service';
import { TeamAuditService } from './team-audit.service';
import { PlayerRoster } from '../roster/entities/player-roster.entity';
import { Player } from '../players/entities/player.entity';
import { NotificationsService } from '../notifications/notifications.service';
import {
  NotificationPriority,
  NotificationType,
} from '../notifications/entities/notification.entity';

const RANK_LABELS: Record<number, string> = {
  1: 'capitán',
  2: 'segundo capitán',
  3: 'tercer capitán',
};

@Injectable()
export class TeamCaptainsService {
  constructor(
    @InjectRepository(TeamCaptain)
    private readonly captainRepository: Repository<TeamCaptain>,
    @InjectRepository(PlayerRoster)
    private readonly rosterRepository: Repository<PlayerRoster>,
    private readonly teamsService: TeamsService,
    private readonly auditService: TeamAuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private isPlatformAdmin(role?: string) {
    return ['super_admin', 'manager', 'admin'].includes(role ?? '');
  }

  /** Solo DT o admin del equipo. Los capitanes no pueden delegar permisos. */
  async canManage(userId: number, teamId: number, role?: string) {
    if (this.isPlatformAdmin(role)) return true;
    if (role === 'dt') return this.teamsService.isTeamMember(userId, teamId);
    if (role === 'team_captain') return false;
    return this.teamsService.isPermanentTeamAdmin(userId, teamId);
  }

  private async assertCanManage(userId: number, teamId: number, role?: string) {
    if (!(await this.canManage(userId, teamId, role))) {
      throw new ForbiddenException(
        'Solo el DT o el admin del equipo puede gestionar la capitanía',
      );
    }
  }

  private isActive(c: TeamCaptain) {
    return c.acting && (!c.actingUntil || new Date(c.actingUntil) > new Date());
  }

  private playerName(player?: Player) {
    const user = player?.user;
    return (
      [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() ||
      [player?.guestFirstName, player?.guestLastName]
        .filter(Boolean)
        .join(' ')
        .trim() ||
      user?.username ||
      'Jugador'
    );
  }

  async list(teamId: number, userId: number, role?: string) {
    if (
      !this.isPlatformAdmin(role) &&
      !(await this.teamsService.isTeamMember(userId, teamId))
    ) {
      throw new ForbiddenException('No pertenecés a este equipo');
    }
    return this.buildResponse(teamId, userId, role);
  }

  private async buildResponse(teamId: number, userId: number, role?: string) {
    const rows = await this.captainRepository.find({
      where: { teamId },
      relations: ['player', 'player.user'],
      order: { rank: 'ASC' },
    });
    return {
      canManage: await this.canManage(userId, teamId, role),
      captains: rows.map((c) => ({
        playerId: c.playerId,
        userId: c.player?.user_id ?? null,
        name: this.playerName(c.player),
        rank: c.rank,
        acting: this.isActive(c),
        actingUntil: this.isActive(c) ? c.actingUntil : null,
      })),
    };
  }

  /** Asigna el orden 1-3 a un jugador; rank null lo quita. */
  async setRank(
    teamId: number,
    playerId: number,
    rank: number | null,
    actorId: number,
    role?: string,
  ) {
    await this.assertCanManage(actorId, teamId, role);
    if (rank !== null && ![1, 2, 3].includes(rank)) {
      throw new BadRequestException('El orden de capitanía debe ser 1, 2 o 3');
    }
    const roster = await this.rosterRepository.findOne({
      where: { teamId, playerId },
      relations: ['player', 'player.user'],
    });
    if (!roster) {
      throw new NotFoundException('El jugador no está en el plantel del equipo');
    }

    await this.captainRepository.manager.transaction(async (em) => {
      const current = await em.findOne(TeamCaptain, {
        where: { teamId, playerId },
      });
      if (rank === null) {
        if (current) await em.delete(TeamCaptain, current.id);
        return;
      }
      if (current?.rank === rank) return;
      const occupant = await em.findOne(TeamCaptain, { where: { teamId, rank } });
      if (occupant) await em.delete(TeamCaptain, occupant.id);
      if (current) {
        await em.update(TeamCaptain, current.id, { rank });
      } else {
        await em.save(
          TeamCaptain,
          em.create(TeamCaptain, { teamId, playerId, rank, acting: false }),
        );
      }
    });

    const name = this.playerName(roster.player);
    await this.audit(teamId, actorId, playerId, 'captain_rank_updated',
      rank === null
        ? `${name} dejó de figurar en la capitanía`
        : `${name} fue designado ${RANK_LABELS[rank]}`,
      { rank });
    return this.buildResponse(teamId, actorId, role);
  }

  /** Otorga o revoca permisos de capitán. until null = indefinido. */
  async setActing(
    teamId: number,
    playerId: number,
    input: { acting?: boolean; until?: string | null },
    actorId: number,
    role?: string,
  ) {
    await this.assertCanManage(actorId, teamId, role);
    if (typeof input?.acting !== 'boolean') {
      throw new BadRequestException('Indicá si querés otorgar o quitar los permisos');
    }
    const captain = await this.captainRepository.findOne({
      where: { teamId, playerId },
      relations: ['player', 'player.user', 'team'],
    });
    if (!captain) {
      throw new BadRequestException(
        'Primero designá a este jugador como capitán, segundo o tercer capitán',
      );
    }
    const targetUserId = captain.player?.user_id;
    if (input.acting && !targetUserId) {
      throw new BadRequestException(
        'Este jugador no tiene cuenta en la app. Vinculalo a un usuario para darle permisos.',
      );
    }

    let until: Date | null = null;
    if (input.acting && input.until) {
      until = new Date(input.until);
      if (Number.isNaN(until.getTime()) || until <= new Date()) {
        throw new BadRequestException('La fecha de fin tiene que ser futura');
      }
    }

    await this.captainRepository.update(captain.id, {
      acting: input.acting,
      actingUntil: until,
      grantedBy: input.acting ? actorId : null,
    });

    const period = until
      ? `hasta el ${until.toLocaleDateString('es-AR', {
          timeZone: 'America/Argentina/Buenos_Aires',
        })}`
      : 'por tiempo indefinido';
    const name = this.playerName(captain.player);
    const teamName = captain.team?.name ?? 'tu equipo';

    await this.audit(teamId, actorId, playerId,
      input.acting ? 'captain_permissions_granted' : 'captain_permissions_revoked',
      input.acting
        ? `${name} recibió permisos de capitán ${period}`
        : `Se quitaron los permisos de capitán a ${name}`,
      { until });

    if (targetUserId && targetUserId !== actorId) {
      try {
        await this.notificationsService.createNotification({
          userId: targetUserId,
          teamId,
          type: NotificationType.ROSTER_UPDATE,
          priority: NotificationPriority.HIGH,
          title: input.acting
            ? 'Ahora tenés permisos de capitán'
            : 'Terminaron tus permisos de capitán',
          message: input.acting
            ? `Podés gestionar ${teamName} como capitán ${period}.`
            : `Volviste a tu perfil habitual en ${teamName}.`,
          data: { action: 'captain_permissions', teamId },
        });
      } catch (e) {
        console.warn('No se pudo notificar el cambio de capitanía', e);
      }
    }
    return this.buildResponse(teamId, actorId, role);
  }

  private async audit(
    teamId: number,
    actorUserId: number,
    playerId: number,
    action: string,
    summary: string,
    metadata: Record<string, unknown>,
  ) {
    try {
      await this.auditService.log({
        teamId,
        actorUserId,
        action,
        entityType: 'player',
        entityId: playerId,
        summary,
        metadata,
      });
    } catch (e) {
      console.warn('No se pudo auditar el cambio de capitanía', e);
    }
  }
}
