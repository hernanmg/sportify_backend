import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { MapLinkService } from './map-link.service';

@Controller('map-links')
@UseGuards(AuthGuard('jwt'))
export class MapLinkController {
  constructor(private readonly mapLinkService: MapLinkService) {}

  @Post('resolve')
  @HttpCode(HttpStatus.OK)
  resolve(@Body() body: { url?: string }) {
    return this.mapLinkService.resolve(body?.url);
  }
}
