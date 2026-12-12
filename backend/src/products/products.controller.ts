import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Request,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CatalogOrderDto } from '../catalog/catalog-order.dto';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductsService } from './products.service';

// El navegador reduce la foto antes de subirla (~150 KB); 2 MB deja margen
const IMAGE_MAX_BYTES = 2 * 1024 * 1024;

interface AuthenticatedRequest {
  user: { userId: string; email: string };
}

@UseGuards(JwtAuthGuard)
@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  findAll(@Request() req: AuthenticatedRequest) {
    return this.products.findAll(req.user.userId);
  }

  @Post()
  create(@Request() req: AuthenticatedRequest, @Body() dto: CreateProductDto) {
    return this.products.create(req.user.userId, dto);
  }

  // Todos los productos del negocio, también los desactivados, en el orden
  // nuevo
  @Put('order')
  reorder(@Request() req: AuthenticatedRequest, @Body() dto: CatalogOrderDto) {
    return this.products.reorder(req.user.userId, dto);
  }

  @Patch(':id')
  update(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.products.update(req.user.userId, id, dto);
  }

  @Post(':id/image')
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: IMAGE_MAX_BYTES, files: 1 },
    }),
  )
  setImage(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.products.setImage(req.user.userId, id, file);
  }

  @Delete(':id/image')
  removeImage(@Request() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.products.removeImage(req.user.userId, id);
  }
}
