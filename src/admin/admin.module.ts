import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Team } from '../teams/entities/teams.entity';
import { PlayerRoster } from '../roster/entities/player-roster.entity';
import { SportEvent } from '../events/entities/sport-event.entity';
import { AdminMetricsController } from './admin-metrics.controller';
import { AdminMetricsService } from './admin-metrics.service';

@Module({
  imports: [TypeOrmModule.forFeature([Team, PlayerRoster, SportEvent])],
  controllers: [AdminMetricsController],
  providers: [AdminMetricsService],
})
export class AdminModule {}
