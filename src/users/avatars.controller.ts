import { Controller, Get, Param, Res, StreamableFile } from '@nestjs/common';
import { Response } from 'express';
import { UsersService } from './users.service';

/** Acceso por token aleatorio para que las imágenes carguen sin encabezados. */
@Controller('avatars')
export class AvatarsController {
  constructor(private readonly userService: UsersService) {}

  @Get(':token')
  async get(
    @Param('token') token: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const avatar = await this.userService.findAvatarByToken(token);
    res.set({
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    return new StreamableFile(avatar.data, {
      type: avatar.mimeType,
      length: avatar.data.length,
    });
  }
}
