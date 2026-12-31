import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { AvatarsController } from './avatars.controller';
import { UserAvatar } from './entities/user-avatar.entity';
import { RolesPermissionsModule } from '../roles-permissions/roles-permissions.module';
import { User } from './entities/user.entity';
import { UserAuthProvider } from '../auth/entities/user-auth-provider.entity';
import { UserRole } from 'src/users-roles/entities/userRole.entity';
import { Role } from 'src/roles/entities/role.entity';
import { TypeOrmModule } from '@nestjs/typeorm';
@Module({
  imports: [
    TypeOrmModule.forFeature([User, UserAvatar, UserAuthProvider, UserRole, Role]), // Registra todos los repositorios
    RolesPermissionsModule, // Importa el módulo de roles si se utiliza en UsersService
  ],
  providers: [UsersService],
  exports: [UsersService],
  controllers: [UsersController, AvatarsController],
})
export class UsersModule {}
