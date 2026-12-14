import {
  Controller,
  Get,
  Param,
  Res,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import type { Response } from 'express';
import { join, basename } from 'path';
import * as fs from 'fs';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

// Та сама папка, куди RecipesController зберігає файли
const RECIPES_DIR = join(__dirname, '..', '..', '..', 'uploads', 'recipes');
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

// Файли видаються тільки авторизованим користувачам (раніше /uploads був публічним)
@UseGuards(JwtAuthGuard)
@Controller('uploads')
export class UploadsController {
  @Get('recipes/:file')
  getRecipeImage(@Param('file') file: string, @Res() res: Response) {
    const name = basename(file);
    if (name !== file || !SAFE_NAME.test(name) || name.startsWith('.'))
      throw new NotFoundException();
    const full = join(RECIPES_DIR, name);
    if (!fs.existsSync(full)) throw new NotFoundException();
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(full);
  }
}
