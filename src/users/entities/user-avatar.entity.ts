import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from './user.entity';

/** Foto de perfil guardada aparte para no inflar las respuestas que incluyen usuarios. */
@Entity('user_avatars')
export class UserAvatar {
  @PrimaryColumn({ name: 'user_id', type: 'int' })
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @Column({ type: 'varchar', length: 64, unique: true })
  token: string;

  @Column({ name: 'mime_type', type: 'varchar', length: 20 })
  mimeType: string;

  @Column({ type: 'bytea' })
  data: Buffer;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
