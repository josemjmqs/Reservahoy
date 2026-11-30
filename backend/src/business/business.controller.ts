import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Request,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BusinessService } from './business.service';
import { UpdateBusinessDto } from './dto/update-business.dto';

// El navegador reduce el logo antes de subirlo; 2 MB por archivo deja margen
// (igual que las fotos)
const LOGO_MAX_BYTES = 2 * 1024 * 1024;

type Upload = { buffer: Buffer };

interface AuthenticatedRequest {
  user: { userId: string; email: string };
}

@UseGuards(JwtAuthGuard)
@Controller('business')
export class BusinessController {
  constructor(private readonly business: BusinessService) {}

  @Get()
  get(@Request() req: AuthenticatedRequest) {
    return this.business.get(req.user.userId);
  }

  @Patch()
  update(@Request() req: AuthenticatedRequest, @Body() dto: UpdateBusinessDto) {
    return this.business.update(req.user.userId, dto);
  }

  // logo: el recorte circular del estilo clásico. logoFull (opcional): la
  // imagen original con su proporción, para la Vitrina
  @Post('logo')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'logo', maxCount: 1 },
        { name: 'logoFull', maxCount: 1 },
      ],
      { limits: { fileSize: LOGO_MAX_BYTES, files: 2 } },
    ),
  )
  setLogo(
    @Request() req: AuthenticatedRequest,
    @UploadedFiles() files?: { logo?: Upload[]; logoFull?: Upload[] },
  ) {
    return this.business.setLogo(
      req.user.userId,
      files?.logo?.[0],
      files?.logoFull?.[0],
    );
  }

  @Delete('logo')
  removeLogo(@Request() req: AuthenticatedRequest) {
    return this.business.removeLogo(req.user.userId);
  }
}
