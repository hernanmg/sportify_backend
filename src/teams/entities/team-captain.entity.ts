import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Team } from './teams.entity';
import { Player } from '../../players/entities/player.entity';

/**
 * Orden de capitanía de un equipo (1 = capitán, 2 y 3 = suplentes).
 * `acting` otorga permisos de capitán mientras esté vigente.
 */
@Entity('team_captains')
@Unique(['teamId', 'rank'])
@Unique(['teamId', 'playerId'])
export class TeamCaptain {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'team_id', type: 'int' })
  teamId: number;

  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Team;

  @Column({ name: 'player_id', type: 'int' })
  playerId: number;

  @ManyToOne(() => Player, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'player_id' })
  player?: Player;

  @Column({ type: 'int' })
  rank: number;

  @Column({ type: 'boolean', default: false })
  acting: boolean;

  /** null con acting=true significa por tiempo indefinido. */
  @Column({ name: 'acting_until', type: 'timestamptz', nullable: true })
  actingUntil: Date | null;

  @Column({ name: 'granted_by', type: 'int', nullable: true })
  grantedBy: number | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
