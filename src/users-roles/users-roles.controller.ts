import { Controller, Get, Post, Delete, Param, Body, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { UserRoleService } from './users-roles.service';
import { UserRole } from './entities/userRole.entity';

@Controller('user-roles')
@UseGuards(AuthGuard('jwt'), RolesGuard)
export class UserRoleController {
  constructor(private readonly userRoleService: UserRoleService) {}

  @Post()
  @Roles('super_admin', 'manager')
  async create(@Body() data: Partial<UserRole>): Promise<UserRole> {
    return this.userRoleService.create(data);
  }

  @Get()
  async findAll(): Promise<UserRole[]> {
    return this.userRoleService.findAll();
  }

  @Get(':userId/:roleId')
  async findOne(
    @Param('userId') userId: number, 
    @Param('roleId') roleId: number
  ): Promise<UserRole> {
    return this.userRoleService.findOne(userId, roleId);
  }

  @Delete(':userId/:roleId')
  @Roles('super_admin', 'manager')
  async delete(
    @Param('userId') userId: number, 
    @Param('roleId') roleId: number
  ): Promise<void> {
    return this.userRoleService.delete(userId, roleId);
  }
}
