import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { UserAvatar } from './entities/user-avatar.entity';
import {
  ActingCaptainGrant,
  findActingCaptainGrants,
} from '../common/acting-captain';
import { InjectRepository } from '@nestjs/typeorm';
import { User } from 'src/users/entities/user.entity';
import { Repository, Not, IsNull } from 'typeorm';
import { UpdateProfileDto } from './dtos/update-profile.dto';
import { ChangePasswordDto } from './dtos/change-password.dto';
import { UserRole } from 'src/users-roles/entities/userRole.entity';
import { Role } from 'src/roles/entities/role.entity';
import { DeviceToken } from 'src/devices/entities/device-token.entity';
import * as bcrypt from 'bcryptjs';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(UserRole)
    private readonly userRoleRepository: Repository<UserRole>,
    @InjectRepository(Role)
    private readonly roleRepository: Repository<Role>,
  ) {}

  async create(data: Partial<User>): Promise<User> {
    const user = this.userRepository.create(data);
    return await this.userRepository.save(user);
  }

  async findAll(): Promise<User[]> {
    try {
      return await this.userRepository.find({
        relations: ['userRoles', 'userRoles.role'],
      });
    } catch (error) {
      console.error('Error in findAll users:', error);
      throw error;
    }
  }

  /** Usuarios vinculados al equipo (plantel, fichajes o membresía). */
  async findUsersForTeam(teamId: number): Promise<User[]> {
    return await this.userRepository
      .createQueryBuilder('u')
      .leftJoinAndSelect('u.userRoles', 'ur')
      .leftJoinAndSelect('ur.role', 'role')
      .where('u.deletedAt IS NULL')
      .andWhere(
        `(
          EXISTS (SELECT 1 FROM players p WHERE p.user_id = u.id AND p.team_id = :teamId)
          OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.user_id = u.id AND tm.team_id = :teamId)
          OR EXISTS (
            SELECT 1 FROM player_roster pr
            INNER JOIN players pl ON pl.id = pr.player_id AND pl.user_id = u.id
            WHERE pr.team_id = :teamId
          )
        )`,
        { teamId },
      )
      .orderBy('u.username', 'ASC')
      .getMany();
  }

  async findOne(id: number): Promise<User> {
    return await this.userRepository.findOne({
      where: { id, deletedAt: IsNull() }, // Excluir eliminados
      relations: ['userRoles', 'userRoles.role'],
    });
  }
  async findByName(username: string): Promise<User> {
    return await this.userRepository.findOne({
      where: { username, deletedAt: IsNull() }, // Excluir eliminados
      relations: ['userRoles', 'userRoles.role'],
    });
  }
  async findByEmail(email: string): Promise<User | null> {
    const trimmed = email?.trim();
    if (!trimmed) {
      return null;
    }
    return await this.userRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.userRoles', 'userRoles')
      .leftJoinAndSelect('userRoles.role', 'role')
      .where('LOWER(user.email) = LOWER(:email)', { email: trimmed })
      .andWhere('user.deletedAt IS NULL')
      .getOne();
  }
  async update(id: number, data: Partial<User>): Promise<User> {
    await this.userRepository.update(id, data);
    return this.findOne(id);
  }

  async delete(id: number): Promise<void> {
    // Eliminación lógica: marcar como eliminado en lugar de borrar físicamente
    await this.userRepository.update(id, {
      deletedAt: new Date(),
      isActive: false,
    });
  }

  /**
   * Autoeliminación (requisito App Store 5.1.1(v)): soft delete + anonimización de PII
   * para liberar email/username y que no queden datos personales.
   * Se conservan registros históricos del equipo (pagos, asistencias) ligados al id.
   */
  async deleteOwnAccount(userId: number, password?: string): Promise<void> {
    const user = await this.userRepository.findOne({
      where: { id: userId, deletedAt: IsNull() },
      select: ['id', 'passwordHash'],
    });
    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }
    if (user.passwordHash) {
      if (!password) {
        throw new BadRequestException('Ingresá tu contraseña para confirmar');
      }
      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) {
        throw new BadRequestException('La contraseña es incorrecta');
      }
    }

    const suffix = `${userId}_${Date.now()}`;
    await this.userRepository.manager.transaction(async (em) => {
      await em.update(User, userId, {
        username: `deleted_${suffix}`.slice(0, 50),
        email: `deleted_${suffix}@deleted.invalid`,
        passwordHash: null,
        firstName: null,
        lastName: null,
        phone: null,
        fechaNacimiento: null,
        avatarUrl: null,
        ciudad: null,
        provincia: null,
        pais: null,
        bio: null,
        experienciaDeportiva: null,
        fichaOrigen: null,
        googleId: null,
        facebookId: null,
        emailVerified: false,
        phoneVerified: false,
        isActive: false,
        deletedAt: new Date(),
      });
      await em.delete(DeviceToken, { userId });
      await em.delete(UserAvatar, { userId });
      await em.query(
        `DELETE FROM team_captains WHERE player_id IN (SELECT id FROM players WHERE user_id = $1)`,
        [userId],
      );
    });
  }

  async restore(id: number): Promise<User> {
    // Restaurar usuario eliminado
    await this.userRepository.update(id, {
      deletedAt: null,
      isActive: true,
    });
    return this.findOne(id);
  }

  async findDeleted(): Promise<User[]> {
    // Encontrar usuarios eliminados (soft deleted)
    return await this.userRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.userRoles', 'userRoles')
      .leftJoinAndSelect('userRoles.role', 'role')
      .where('user.deletedAt IS NOT NULL')
      .getMany();
  }

  async permanentDelete(id: number): Promise<void> {
    // Eliminación física permanente (solo para casos excepcionales)
    await this.userRepository.delete(id);
  }

  async changePassword(userId: number, changePasswordDto: ChangePasswordDto): Promise<void> {
    const { currentPassword, newPassword } = changePasswordDto;

    // Buscar el usuario incluyendo eliminados para poder cambiar contraseña si está soft-deleted
    const user = await this.userRepository.findOne({
      where: { id: userId },
      select: ['id', 'passwordHash', 'email', 'isActive'],
    });

    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }

    if (!user.isActive) {
      throw new BadRequestException('No se puede cambiar la contraseña de un usuario inactivo');
    }

    if (!user.passwordHash) {
      throw new BadRequestException('Este usuario no tiene contraseña configurada. Use autenticación OAuth o contacte al administrador.');
    }

    // Verificar contraseña actual
    const isCurrentPasswordValid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isCurrentPasswordValid) {
      throw new BadRequestException('La contraseña actual es incorrecta');
    }

    // Verificar que la nueva contraseña sea diferente
    const isSamePassword = await bcrypt.compare(newPassword, user.passwordHash);
    if (isSamePassword) {
      throw new BadRequestException('La nueva contraseña debe ser diferente a la actual');
    }

    // Hashear nueva contraseña
    const hashedNewPassword = await bcrypt.hash(newPassword, 10);

    // Actualizar contraseña
    await this.userRepository.update(userId, {
      passwordHash: hashedNewPassword,
      updatedAt: new Date(),
    });
  }

  async createGoogleUser(data: {
    email: string;
    username: string;
    googleId: string;
  }): Promise<User> {
    const user = this.userRepository.create({
      email: data.email,
      username: data.username,
      googleId: data.googleId,
      estadoRegistro: 'active',
      emailVerified: true, // Google ya verificó el email
      isActive: true,
    });
    
    const savedUser = await this.userRepository.save(user);

    // Asignar rol por defecto (user)
    // TODO: Implementar asignación de rol por defecto
    
    return this.findOne(savedUser.id); // Retorna con relaciones cargadas
  }

  async updateGoogleId(userId: number, googleId: string): Promise<void> {
    await this.userRepository.update(userId, { googleId });
  }

  async updateProfile(userId: number, updateProfileDto: UpdateProfileDto): Promise<User> {
    // Sin ValidationPipe global: solo se aceptan campos editables del perfil.
    const editable: Array<keyof UpdateProfileDto> = [
      'firstName',
      'lastName',
      'phone',
      'fechaNacimiento',
      'ciudad',
      'provincia',
      'pais',
      'bio',
      'experienciaDeportiva',
      'fichaOrigen',
      'profileCompletion',
      'estadoRegistro',
    ];
    const payload: UpdateProfileDto = {};
    for (const key of editable) {
      if (updateProfileDto?.[key] !== undefined) {
        (payload as Record<string, unknown>)[key] = updateProfileDto[key];
      }
    }

    if (payload.fechaNacimiento) {
      const normalized = this.normalizeBirthDate(payload.fechaNacimiento);
      if (normalized) {
        payload.fechaNacimiento = normalized;
      } else {
        delete payload.fechaNacimiento;
      }
    }

    if (payload.estadoRegistro === 'completed') {
      payload.profileCompletion = 100;
    }

    if (Object.keys(payload).length) {
      await this.userRepository.update(userId, payload);
    }

    const updatedUser = await this.findOne(userId);
    let completion = this.calculateProfileCompletionInternal(updatedUser);

    if (updatedUser.estadoRegistro === 'completed') {
      completion = 100;
    }

    if (completion !== updatedUser.profileCompletion) {
      await this.userRepository.update(userId, { profileCompletion: completion });
      updatedUser.profileCompletion = completion;
    }

    return updatedUser;
  }

  /** Rol de mayor jerarquía cuando el usuario tiene varios asignados. */
  getPrimaryRoleName(user: User): string {
    if (!user.userRoles?.length) {
      return 'guest';
    }
    const hierarchy: Record<string, number> = {
      super_admin: 100,
      manager: 80,
      admin: 75,
      team_captain: 60,
      dt: 65,
      player: 40,
      guest: 10,
    };
    let best = 'guest';
    let bestScore = 0;
    for (const ur of user.userRoles) {
      const name = ur.role?.name;
      if (!name) continue;
      const score = hierarchy[name] ?? 0;
      if (score > bestScore) {
        bestScore = score;
        best = name;
      }
    }
    return best;
  }

  /** Rol efectivo: suma los permisos de capitán otorgados por un DT o admin. */
  async getEffectiveRole(user: User): Promise<{
    role: string;
    baseRole: string;
    actingCaptain: ActingCaptainGrant | null;
  }> {
    const baseRole = this.getPrimaryRoleName(user);
    if (!['player', 'guest'].includes(baseRole)) {
      return { role: baseRole, baseRole, actingCaptain: null };
    }
    const grants = await findActingCaptainGrants(
      this.userRepository.manager,
      user.id,
    );
    if (!grants.length) {
      return { role: baseRole, baseRole, actingCaptain: null };
    }
    return { role: 'team_captain', baseRole, actingCaptain: grants[0] };
  }

  async getEffectiveRoleName(user: User): Promise<string> {
    return (await this.getEffectiveRole(user)).role;
  }

  async saveAvatar(userId: number, image?: string): Promise<string> {
    const match =
      typeof image === 'string'
        ? /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(
            image,
          )
        : null;
    if (!match) {
      throw new BadRequestException(
        'Formato de imagen no válido. Usá una foto JPG o PNG.',
      );
    }
    const data = Buffer.from(match[2], 'base64');
    if (data.length > 600 * 1024) {
      throw new BadRequestException(
        'La foto es demasiado grande. Probá con otra imagen.',
      );
    }
    const mimeType = this.detectImageType(data);
    if (!mimeType) {
      throw new BadRequestException(
        'Formato de imagen no válido. Usá una foto JPG o PNG.',
      );
    }

    // Token nuevo en cada cambio: invalida la caché de los clientes.
    const token = randomBytes(24).toString('hex');
    const avatarUrl = `/avatars/${token}`;
    await this.userRepository.manager.transaction(async (em) => {
      await em.save(UserAvatar, { userId, token, mimeType, data });
      await em.update(User, userId, { avatarUrl });
    });
    await this.updateProfile(userId, {});
    return avatarUrl;
  }

  async removeAvatar(userId: number): Promise<void> {
    await this.userRepository.manager.transaction(async (em) => {
      await em.delete(UserAvatar, { userId });
      await em.update(User, userId, { avatarUrl: null });
    });
    await this.updateProfile(userId, {});
  }

  async findAvatarByToken(token: string): Promise<UserAvatar> {
    const avatar = /^[a-f0-9]{48}$/.test(token)
      ? await this.userRepository.manager.findOne(UserAvatar, {
          where: { token },
        })
      : null;
    if (!avatar) throw new NotFoundException('Foto no encontrada');
    return avatar;
  }

  private detectImageType(data: Buffer): string | null {
    if (data.length < 12) return null;
    if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
      return 'image/jpeg';
    }
    if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
      return 'image/png';
    }
    if (
      data.toString('ascii', 0, 4) === 'RIFF' &&
      data.toString('ascii', 8, 12) === 'WEBP'
    ) {
      return 'image/webp';
    }
    return null;
  }

  async setPrimaryRole(userId: number, roleName: string): Promise<void> {
    const role = await this.roleRepository.findOne({ where: { name: roleName } });
    if (!role) {
      throw new NotFoundException(`Rol ${roleName} no encontrado`);
    }
    await this.userRoleRepository.delete({ userId });
    await this.userRoleRepository.save(
      this.userRoleRepository.create({ userId, roleId: role.id }),
    );
  }

  private normalizeBirthDate(value: string): string | null {
    const trimmed = value.trim();
    if (!trimmed) return null;

    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }

    const slashParts = trimmed.split('/');
    if (slashParts.length === 3) {
      const day = Number(slashParts[0]);
      const month = Number(slashParts[1]);
      const year = Number(slashParts[2]);
      if (
        Number.isInteger(day) &&
        Number.isInteger(month) &&
        Number.isInteger(year) &&
        year >= 1900 &&
        month >= 1 &&
        month <= 12 &&
        day >= 1 &&
        day <= 31
      ) {
        return `${year.toString().padStart(4, '0')}-${month
          .toString()
          .padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
      }
    }

    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }

    return null;
  }

  async calculateProfileCompletion(userId: number): Promise<{ completion: number; missingFields: string[] }> {
    const user = await this.findOne(userId);
    const completion = this.calculateProfileCompletionInternal(user);
    const missingFields = this.getMissingProfileFields(user);
    
    return { completion, missingFields };
  }

  private calculateProfileCompletionInternal(user: User): number {
    const requiredFields = [
      'username', 'email', 'firstName', 'lastName', 
      'phone', 'fechaNacimiento', 'ciudad'
    ];
    
    const optionalFields = [
      'provincia', 'pais', 'bio', 'experienciaDeportiva', 'fichaOrigen', 'avatarUrl'
    ];
    
    let completedRequired = 0;
    let completedOptional = 0;
    
    // Campos obligatorios valen 70% del total
    requiredFields.forEach(field => {
      if (user[field] && user[field].toString().trim() !== '') {
        completedRequired++;
      }
    });
    
    // Campos opcionales valen 30% del total
    optionalFields.forEach(field => {
      if (user[field] && user[field].toString().trim() !== '') {
        completedOptional++;
      }
    });
    
    const requiredPercentage = (completedRequired / requiredFields.length) * 70;
    const optionalPercentage = (completedOptional / optionalFields.length) * 30;
    
    return Math.round(requiredPercentage + optionalPercentage);
  }

  private getMissingProfileFields(user: User): string[] {
    const allFields = [
      { key: 'firstName', label: 'Nombre' },
      { key: 'lastName', label: 'Apellido' },
      { key: 'phone', label: 'Teléfono' },
      { key: 'fechaNacimiento', label: 'Fecha de Nacimiento' },
      { key: 'ciudad', label: 'Ciudad' },
      { key: 'provincia', label: 'Provincia' },
      { key: 'pais', label: 'País' },
      { key: 'bio', label: 'Biografía' },
      { key: 'experienciaDeportiva', label: 'Experiencia Deportiva' },
      { key: 'fichaOrigen', label: 'De qué hincha soy' },
    ];
    
    return allFields
      .filter(field => !user[field.key] || user[field.key].toString().trim() === '')
      .map(field => field.label);
  }
  // constructor() {} // @InjectRepository(Role) private roleRepository: Repository<Role>, // @InjectRepository(User) private userRepository: Repository<User>,

  // private roles: Role[] = [
  //   {
  //     id: 1,
  //     name: 'admin',
  //     permissions: [],
  //     userRoles: [],
  //     description: '',
  //     createdAt: undefined,
  //     updatedAt: undefined,
  //   },
  //   {
  //     id: 2,
  //     name: 'user',
  //     permissions: [],
  //     userRoles: [],
  //     description: '',
  //     createdAt: undefined,
  //     updatedAt: undefined,
  //   },
  // ];

  // private users: User[] = [
  //   {
  //     id: 1,
  //     username: 'Admin User',
  //     email: 'admin@example.com',
  //     passwordHash:
  //       '$2b$10$FEXUUCLIlPJ109U.DJb4j.74V9qgxqxMcNiCslJIk0suC6RdmWAXi', // "password123"
  //     userRoles: [this.roles[0]],
  //     userName: 'pepa',
  //   },
  //   {
  //     id: 2,
  //     username: 'Regular User',
  //     email: 'user@example.com',
  //     passwordHash:
  //       '$2b$10$FEXUUCLIlPJ109U.DJb4j.74V9qgxqxMcNiCslJIk0suC6RdmWAXi', // "password123"
  //     userRoles: [this.roles[1]],
  //     userName: 'pepapig',
  //   },
  // ];

  async assignRoleToUser(userId: number, roleId: number): Promise<UserRole> {
    // Verificar si ya existe la relación
    const existingUserRole = await this.userRoleRepository.findOne({
      where: { userId, roleId }
    });

    if (existingUserRole) {
      return existingUserRole;
    }

    // Crear nueva relación usuario-rol
    const userRole = this.userRoleRepository.create({
      userId,
      roleId
    });

    return await this.userRoleRepository.save(userRole);
  }

  // async findByUserName(userName: string): Promise<User | undefined> {
  //   console.log(userName);
  //   return this.users.find((user) => user.username === userName);
  // }

  // async createUser(dto: CreateUserDto): Promise<User> {
  //   const roles = await this.roleRepository.findByIds(dto.roles);
  //   const user = this.userRepository.create({ ...dto, roles });
  //   return this.userRepository.save(user);
  // }
  // async createUser(dto: any): Promise<User> {
  //   const role = this.roles.find((r) => dto.roles.includes(r.name));
  //   const user: User = {
  //     id: this.users.length + 1,
  //     name: dto.name,
  //     email: dto.email,
  //     password: await this.hashPassword(dto.password),
  //     roles: [role],
  //     userName: 'pepapig',
  //   };
  //   this.users.push(user);
  //   return user;
  // }
  // async findByEmail(email: string): Promise<User | undefined> {
  //   return this.users.find((user) => user.email === email);
  // }

  // async findAll(): Promise<User[]> {
  //   return this.users; //this.userRepository.find({ relations: ['roles'] });
  // }
  // private async hashPassword(password: string): Promise<string> {
  //   const bcrypt = await import('bcrypt');
  //   return bcrypt.hash(password, 10);
  // }

  // Gestión de roles de usuarios
  async updateUserRole(userId: number, newRoleId: number): Promise<User> {
    // Primero verificamos que el usuario existe
    const user = await this.findOne(userId);
    if (!user) {
      throw new Error('Usuario no encontrado');
    }

    // Verificamos que el nuevo rol existe
    const role = await this.roleRepository.findOne({ where: { id: newRoleId } });
    if (!role) {
      throw new Error('Rol no encontrado');
    }

    // Removemos todos los roles existentes del usuario
    await this.userRoleRepository.delete({ userId });

    // Asignamos el nuevo rol
    const userRole = this.userRoleRepository.create({
      userId,
      roleId: newRoleId,
    });
    await this.userRoleRepository.save(userRole);

    // Retornamos el usuario actualizado con relaciones
    return this.findOne(userId);
  }

  async removeRoleFromUser(userId: number, roleId: number): Promise<void> {
    const userRole = await this.userRoleRepository.findOne({
      where: { userId, roleId }
    });

    if (!userRole) {
      throw new Error('El usuario no tiene ese rol asignado');
    }

    await this.userRoleRepository.remove(userRole);
  }
}
