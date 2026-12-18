import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { assertOwner, getMembership } from '../auth/membership';
import { PrismaService } from '../prisma/prisma.service';
import { detectImageType } from '../storage/image-type';
import { StorageService } from '../storage/storage.service';
import { UpdateBusinessDto } from './dto/update-business.dto';

const SELECT = {
  name: true,
  slug: true,
  phone: true,
  address: true,
  instagram: true,
  brandColor: true,
  publicStyle: true,
  kind: true,
  logoKey: true,
  logoFullKey: true,
  depositPercent: true,
  paymentPolicy: true,
  cancelNoticeMinutes: true,
} as const;

// Datos del negocio que ven los clientes (página pública y correos)
@Injectable()
export class BusinessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  // El cliente recibe las URL públicas del logo (el recorte circular y el
  // original), no las rutas internas del bucket
  private withLogoUrl<
    T extends { logoKey: string | null; logoFullKey: string | null },
  >({ logoKey, logoFullKey, ...business }: T) {
    return {
      ...business,
      logoUrl: this.storage.urlFor(logoKey),
      logoFullUrl: this.storage.urlFor(logoFullKey),
    };
  }

  async get(userId: string) {
    const { businessId } = await getMembership(this.prisma, userId);
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: SELECT,
    });
    return this.withLogoUrl(business);
  }

  // Solo el dueño cambia los datos del negocio
  private async ownerBusinessId(userId: string) {
    const m = await getMembership(this.prisma, userId);
    assertOwner(m, 'Solo el dueño puede cambiar estos datos');
    return m.businessId;
  }

  async update(userId: string, dto: UpdateBusinessDto) {
    const businessId = await this.ownerBusinessId(userId);
    const business = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.business.update({
        where: { id: businessId },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.phone !== undefined && { phone: dto.phone }),
          ...(dto.address !== undefined && { address: dto.address }),
          ...(dto.instagram !== undefined && { instagram: dto.instagram }),
          ...(dto.brandColor !== undefined && { brandColor: dto.brandColor }),
          ...(dto.publicStyle !== undefined && {
            publicStyle: dto.publicStyle,
          }),
          ...(dto.kind !== undefined && { kind: dto.kind }),
          ...(dto.depositPercent !== undefined && {
            depositPercent: dto.depositPercent,
          }),
          ...(dto.paymentPolicy !== undefined && {
            paymentPolicy: dto.paymentPolicy,
          }),
          ...(dto.cancelNoticeMinutes !== undefined && {
            cancelNoticeMinutes: dto.cancelNoticeMinutes,
          }),
        },
        select: SELECT,
      });
      if (dto.depositPercent !== undefined || dto.paymentPolicy !== undefined) {
        await this.assertCanCharge(tx, businessId, updated);
      }
      return updated;
    });
    return this.withLogoUrl(business);
  }

  // Cobrar al reservar pide la cuenta de Mercado Pago conectada y la política de
  // devolución. Va después de guardar, en la misma transacción: si no se cumple
  // se deshace, y con la fila del negocio tomada PaymentsService.disconnect
  // espera, así no queda un cobro activo sin cuenta
  private async assertCanCharge(
    tx: Prisma.TransactionClient,
    businessId: string,
    b: { depositPercent: number | null; paymentPolicy: string | null },
  ) {
    if (b.depositPercent === null) return;
    if (!b.paymentPolicy) {
      throw new BadRequestException(
        'Escribe tu política de devolución para cobrar al reservar',
      );
    }
    const account = await tx.paymentAccount.findFirst({
      where: { businessId, disconnectedAt: null },
      select: { id: true },
    });
    if (!account) {
      throw new ConflictException(
        'Conecta tu cuenta de Mercado Pago para cobrar al reservar',
      );
    }
  }

  // file: el recorte circular (cuadrado de 512 px). full: la imagen original
  // reducida, con su proporción, para la Vitrina. Es opcional para que un
  // panel anterior (que manda solo el recorte) siga funcionando mientras se
  // despliega: sin ella, el logo queda sin original y la Vitrina usa el recorte
  async setLogo(
    userId: string,
    file?: { buffer: Buffer },
    full?: { buffer: Buffer },
  ) {
    // El rol se revisa antes que R2: un profesional recibe 403, no 503
    const businessId = await this.ownerBusinessId(userId);
    if (!this.storage.enabled) {
      throw new ServiceUnavailableException(
        'La subida de imágenes todavía no está disponible',
      );
    }
    if (!file) throw new BadRequestException('Falta el logo');
    const type = detectImageType(file.buffer);
    const fullType = full ? detectImageType(full.buffer) : undefined;
    if (!type || fullType === null) {
      throw new BadRequestException('El logo debe ser JPG, PNG o WebP');
    }

    const previous = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { logoKey: true, logoFullKey: true },
    });
    // Ruta nueva en cada subida: así la caché nunca muestra el logo anterior
    const name = `logos/${businessId}/${randomBytes(8).toString('hex')}`;
    const key = `${name}.${type.ext}`;
    const fullKey = full && fullType ? `${name}-full.${fullType.ext}` : null;
    await this.storage.put(key, file.buffer, type.mime);
    if (full && fullType && fullKey) {
      await this.storage.put(fullKey, full.buffer, fullType.mime);
    }
    const business = await this.prisma.business.update({
      where: { id: businessId },
      data: { logoKey: key, logoFullKey: fullKey },
      select: SELECT,
    });
    this.removeFromBucket(previous);
    return this.withLogoUrl(business);
  }

  async removeLogo(userId: string) {
    const businessId = await this.ownerBusinessId(userId);
    const previous = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { logoKey: true, logoFullKey: true },
    });
    const business = await this.prisma.business.update({
      where: { id: businessId },
      data: { logoKey: null, logoFullKey: null },
      select: SELECT,
    });
    this.removeFromBucket(previous);
    return this.withLogoUrl(business);
  }

  // Borra del bucket las dos versiones de un logo que ya no se usa (sin
  // esperar: si falla, queda un archivo huérfano, no un error para el dueño)
  private removeFromBucket(keys: {
    logoKey: string | null;
    logoFullKey: string | null;
  }) {
    for (const key of [keys.logoKey, keys.logoFullKey]) {
      if (key) void this.storage.remove(key);
    }
  }
}
