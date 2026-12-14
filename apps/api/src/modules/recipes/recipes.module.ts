import { Module } from '@nestjs/common';
import { RecipesController } from './recipes.controller';
import { UploadsController } from './uploads.controller';
import { RecipesService } from './recipes.service';
import { PrismaModule } from '../../prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [RecipesController, UploadsController],
  providers: [RecipesService],
})
export class RecipesModule {}
