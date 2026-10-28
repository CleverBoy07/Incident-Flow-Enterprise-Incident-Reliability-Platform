import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtStrategy } from '../auth/jwt.strategy';
import { FilesController } from './files.controller';
import { FileInternalController } from './file-internal.controller';
import { FilesService } from './files.service';

@Module({
  imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
  controllers: [FilesController, FileInternalController],
  providers: [FilesService, JwtStrategy]
})
export class FilesModule {}
