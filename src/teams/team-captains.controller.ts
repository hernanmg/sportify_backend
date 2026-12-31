import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { TeamCaptainsService } from './team-captains.service';

type AuthReq = { user: { id: number; role?: string } };

@Controller('team-captains')
@UseGuards(AuthGuard('jwt'))
export class TeamCaptainsController {
  constructor(private readonly captainsService: TeamCaptainsService) {}

  @Get(':teamId')
  list(@Param('teamId', ParseIntPipe) teamId: number, @Req() req: AuthReq) {
    return this.captainsService.list(teamId, req.user.id, req.user.role);
  }

  @Put(':teamId/:playerId')
  setRank(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('playerId', ParseIntPipe) playerId: number,
    @Body() body: { rank?: number | null },
    @Req() req: AuthReq,
  ) {
    return this.captainsService.setRank(
      teamId,
      playerId,
      body?.rank ?? null,
      req.user.id,
      req.user.role,
    );
  }

  @Put(':teamId/:playerId/acting')
  setActing(
    @Param('teamId', ParseIntPipe) teamId: number,
    @Param('playerId', ParseIntPipe) playerId: number,
    @Body() body: { acting?: boolean; until?: string | null },
    @Req() req: AuthReq,
  ) {
    return this.captainsService.setActing(
      teamId,
      playerId,
      body,
      req.user.id,
      req.user.role,
    );
  }
}
