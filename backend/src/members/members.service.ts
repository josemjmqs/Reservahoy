import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { assertOwner, getMembership, isOwner } from '../auth/membership';
import { kindFeatures } from '../business/kind-features';
import { pendingInvitation } from '../invitations/invitations.service';
import { PrismaService } from '../prisma/prisma.service';
import { detectImageType } from '../storage/image-type';
import { StorageService } from '../storage/storage.service';
import { CreateMemberDto, UpdateMemberDto } from './dto/member.dto';

@Injectable()
export class MembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  // Todos los servicios deben ser del mismo negocio
  private async assertServices(businessId: string, ids: string[]) {
    if (!ids.length) return;
    const count = await this.prisma.service.count({
      where: { id: { in: ids }, businessId },
    });
    if (count !== ids.length)
      throw new BadRequestException('Servicio inválido');
  }

  // Cada miembro con su estado de cuenta: 'active' (tiene cuenta), 'invited'
  // (invitación vigente) o 'none'. El correo invitado y su vencimiento solo los
  // ve el dueño: un profesional no ve el correo de un compañero
  async list(userId: string) {
    const m = await getMembership(this.prisma, userId);
    const members = await this.prisma.member.findMany({
      where: { businessId: m.businessId },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        displayName: true,
        role: true,
        bookable: true,
        active: true,
        userId: true,
        imageKey: true,
        services: { select: { serviceId: true } },
        invitations: {
          where: pendingInvitation(),
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { email: true, expiresAt: true, role: true },
        },
      },
    });
    const owner = isOwner(m);
    return members.map(
      ({ userId: accountId, invitations, imageKey, ...member }) => {
        const invitation = accountId ? null : (invitations[0] ?? null);
        return {
          ...member,
          imageUrl: this.storage.urlFor(imageKey),
          account: accountId ? 'active' : invitation ? 'invited' : 'none',
          ...(owner && { invitation }),
        };
      },
    );
  }

  async create(userId: string, dto: CreateMemberDto) {
    const m = await getMembership(this.prisma, userId);
    assertOwner(m);
    const { businessId } = m;
    const serviceIds =
      dto.serviceIds ?? (await this.defaultServices(m.memberId, dto.bookable));
    await this.assertServices(businessId, serviceIds);
    const hours =
      dto.bookable === false ? [] : await this.defaultHours(businessId);
    return this.prisma.member.create({
      data: {
        role: 'STAFF',
        displayName: dto.displayName,
        bookable: dto.bookable,
        businessId,
        services: { create: serviceIds.map((serviceId) => ({ serviceId })) },
        hours: { create: hours },
      },
      select: { id: true, displayName: true, bookable: true },
    });
  }

  // Servicios de alguien nuevo que atiende, si no se eligen: ninguno (el
  // dueño marca cuáles hace), salvo que quien lo agrega no atienda (el dueño de
  // unas canchas): entonces todos los activos, como un servicio nuevo queda en
  // todos los que atienden (ServicesService.create). Se quitan en Equipo
  private async defaultServices(creatorId: string, bookable?: boolean) {
    if (bookable === false) return [];
    const creator = await this.prisma.member.findUniqueOrThrow({
      where: { id: creatorId },
      select: { bookable: true, businessId: true },
    });
    if (creator.bookable) return [];
    const services = await this.prisma.service.findMany({
      where: { businessId: creator.businessId, active: true },
      select: { id: true },
    });
    return services.map((s) => s.id);
  }

  // Horario de alguien nuevo que atiende: ninguno (cerrado hasta que se le
  // ponga en Horario), salvo en un rubro que lo copia (canchas,
  // kindFeatures.copyHoursToNew): el del primero que atiende, activo y con
  // horario, en el orden de Equipo. Se cambia después en Horario
  private async defaultHours(businessId: string) {
    const { kind } = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { kind: true },
    });
    if (!kindFeatures(kind).copyHoursToNew) return [];
    const source = await this.prisma.member.findFirst({
      where: { businessId, active: true, bookable: true, hours: { some: {} } },
      orderBy: { id: 'asc' },
      select: {
        hours: {
          select: {
            weekday: true,
            opensAt: true,
            closesAt: true,
            breakStartsAt: true,
            breakEndsAt: true,
          },
        },
      },
    });
    return source?.hours ?? [];
  }

  async update(userId: string, id: string, dto: UpdateMemberDto) {
    const m = await getMembership(this.prisma, userId);
    assertOwner(m);
    const { businessId } = m;
    const member = await this.prisma.member.findFirst({
      where: { id, businessId },
      include: { business: { select: { kind: true } } },
    });
    if (!member) throw new NotFoundException('Profesional no encontrado');

    // En canchas nadie pasa de un bloque al otro (kindFeatures.switchBookable).
    // Mandar el valor que ya tiene no cambia nada y se acepta
    if (
      dto.bookable !== undefined &&
      dto.bookable !== member.bookable &&
      !kindFeatures(member.business.kind).switchBookable
    ) {
      throw new BadRequestException(
        'En este rubro no se cambia si atiende o no',
      );
    }

    if (dto.serviceIds) await this.assertServices(businessId, dto.serviceIds);

    // El dueño no puede desactivarse a sí mismo
    if (dto.active === false && member.userId === userId) {
      throw new BadRequestException('No puedes desactivar tu propio perfil');
    }

    return this.prisma.$transaction(async (tx) => {
      if (dto.serviceIds) {
        await tx.memberService.deleteMany({ where: { memberId: id } });
        await tx.memberService.createMany({
          data: dto.serviceIds.map((serviceId) => ({
            memberId: id,
            serviceId,
          })),
        });
      }
      if (dto.active === false) await this.revokeAccess(tx, id);
      // Un dueño que deja de atender no tiene reservas propias: con "solo las
      // que atiendo" (OWN) no le llegaría ningún aviso, y en Ajustes solo elige
      // recibir o no. Pasa a recibir las de todo el negocio (ALL)
      const ownerStopsAttending =
        dto.bookable === false &&
        member.role === 'OWNER' &&
        member.newBookingsScope === 'OWN';
      return tx.member.update({
        where: { id },
        data: {
          displayName: dto.displayName,
          active: dto.active,
          bookable: dto.bookable,
          ...(ownerStopsAttending && { newBookingsScope: 'ALL' }),
        },
        select: { id: true, displayName: true, active: true, bookable: true },
      });
    });
  }

  // Foto de quien atiende (kindFeatures.memberPhotos: la del profesional o,
  // en canchas, la de la cancha). Solo el dueño, y solo de quien atiende en
  // un rubro que la usa: nunca la de una persona con acceso. El rol se revisa
  // antes que R2: un profesional recibe 403, no 503
  async setImage(userId: string, id: string, file?: { buffer: Buffer }) {
    const m = await getMembership(this.prisma, userId);
    assertOwner(m);
    if (!this.storage.enabled) {
      throw new ServiceUnavailableException(
        'La subida de fotos todavía no está disponible',
      );
    }
    const member = await this.findPhotoMember(id, m.businessId);
    if (!file) throw new BadRequestException('Falta la foto');
    const type = detectImageType(file.buffer);
    if (!type) {
      throw new BadRequestException('La foto debe ser JPG, PNG o WebP');
    }

    // Ruta nueva en cada subida: así la caché nunca muestra la foto anterior
    const key = `members/${m.businessId}/${id}/${randomBytes(8).toString('hex')}.${type.ext}`;
    await this.storage.put(key, file.buffer, type.mime);
    await this.prisma.member.update({
      where: { id },
      data: { imageKey: key },
    });
    if (member.imageKey) void this.storage.remove(member.imageKey);
    return { id, imageUrl: this.storage.urlFor(key) };
  }

  async removeImage(userId: string, id: string) {
    const m = await getMembership(this.prisma, userId);
    assertOwner(m);
    const member = await this.prisma.member.findFirst({
      where: { id, businessId: m.businessId },
      select: { imageKey: true },
    });
    if (!member) throw new NotFoundException('Profesional no encontrado');
    // Quitarla se puede siempre, aunque el negocio haya cambiado de rubro
    await this.prisma.member.update({
      where: { id },
      data: { imageKey: null },
    });
    if (member.imageKey) void this.storage.remove(member.imageKey);
    return { id, imageUrl: null };
  }

  private async findPhotoMember(id: string, businessId: string) {
    const member = await this.prisma.member.findFirst({
      where: { id, businessId },
      select: {
        imageKey: true,
        bookable: true,
        business: { select: { kind: true } },
      },
    });
    if (!member) throw new NotFoundException('Profesional no encontrado');
    if (!kindFeatures(member.business.kind).memberPhotos || !member.bookable) {
      throw new BadRequestException(
        'Solo se puede poner foto a quien atiende',
      );
    }
    return member;
  }

  // Al desactivar a alguien se le quita el acceso al instante: se cierran sus
  // sesiones (sube sessionVersion; una persona pertenece a un solo negocio), se
  // anula su invitación pendiente, para que no reviva si lo reactivan, y sus
  // equipos dejan de recibir avisos push de reservas. Solo
  // quien lo pasa de activo a inactivo lo hace (updateMany condicional): dos
  // clics no suben la versión dos veces
  private async revokeAccess(tx: Prisma.TransactionClient, id: string) {
    const { count } = await tx.member.updateMany({
      where: { id, active: true },
      data: { active: false },
    });
    if (!count) return;
    const { userId } = await tx.member.findUniqueOrThrow({
      where: { id },
      select: { userId: true },
    });
    if (userId) {
      await tx.user.update({
        where: { id: userId },
        data: { sessionVersion: { increment: 1 } },
      });
    }
    await tx.memberInvitation.updateMany({
      where: { memberId: id, usedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.pushSubscription.deleteMany({ where: { memberId: id } });
  }
}
