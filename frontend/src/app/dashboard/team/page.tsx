'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useMe, useVocabulary } from '@/lib/me';
import { countLabel } from '@/lib/vocabulary';
import { kindFeatures } from '@/lib/business-kind';
import { Button, Card, Field, Input, buttonClass } from '@/components/ui';
import { PhotoPicker } from '@/components/PhotoPicker';
import { removeCatalogImage, uploadCatalogImage } from '@/lib/image';
import type { InviteRole, Service, TeamMember } from '@/lib/types';

const fetchTeam = () =>
  Promise.all([api<TeamMember[]>('/members'), api<Service[]>('/services')]);

// Botones de una tarjeta: 40 px de alto en el celular, compactos desde sm
const ACTION = 'h-10 px-3 py-0 sm:h-auto sm:py-1';

const LIST =
  'divide-y divide-gray-200 rounded-card border border-line bg-white';

// "21 nov." en la zona del negocio
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('es-CL', {
    day: 'numeric',
    month: 'short',
    timeZone: 'America/Santiago',
  });

export default function TeamPage() {
  // Puede haber varios dueños (quien acepta una invitación queda como dueño):
  // a cualquiera se le puede quitar el acceso, salvo a uno mismo
  const { membership } = useMe();
  const v = useVocabulary();
  // En canchas quien atiende es una cancha, que no entra al panel: sin
  // "Invitar" ni "Sin cuenta" (las personas con acceso sí se invitan)
  const features = kindFeatures(membership.business.kind);
  const invitable = (m: TeamMember) => !m.bookable || features.inviteBookable;
  // Foto de quien atiende: la del profesional o, en canchas, la de cada
  // cancha (nunca de una persona con acceso). El backend también lo revisa
  const hasPhoto = (m: TeamMember) => features.memberPhotos && m.bookable;
  const isMe = (m: TeamMember) => m.id === membership.memberId;
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [name, setName] = useState('');
  const [personName, setPersonName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editServices, setEditServices] = useState<string[]>([]);
  const [editBookable, setEditBookable] = useState(true);
  const [error, setError] = useState('');
  // Invitación por correo: a quién se le está escribiendo y el aviso de envío
  const [invitingId, setInvitingId] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  // A quien no atiende se le elige el rol (sin uno marcado: es una decisión
  // de permisos, no un valor por defecto); a quien atiende, siempre dueño
  const [inviteRole, setInviteRole] = useState<InviteRole | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const [photoBusyId, setPhotoBusyId] = useState<string | null>(null);

  const apply = useCallback(([m, s]: [TeamMember[], Service[]]) => {
    setMembers(m);
    setServices(s.filter((x) => x.active));
  }, []);

  const load = useCallback(async () => {
    apply(await fetchTeam());
  }, [apply]);

  useEffect(() => {
    fetchTeam()
      .then(apply)
      .catch((e) => setError(e.message));
  }, [apply]);

  // Agrega a alguien que atiende (una cancha, un profesional) o, con
  // bookable false, a una persona que solo entra al panel
  async function create(
    e: React.FormEvent,
    displayName: string,
    bookable: boolean,
  ) {
    e.preventDefault();
    setError('');
    try {
      await api('/members', {
        method: 'POST',
        body: JSON.stringify(
          bookable ? { displayName } : { displayName, bookable: false },
        ),
      });
      if (bookable) setName('');
      else setPersonName('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    }
  }

  function startEdit(m: TeamMember) {
    setError('');
    setEditingId(m.id);
    setEditName(m.displayName);
    setEditServices(m.services.map((s) => s.serviceId));
    setEditBookable(m.bookable);
  }

  function toggleService(id: string) {
    setEditServices((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
    );
  }

  async function save(m: TeamMember) {
    setError('');
    try {
      await api(`/members/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: editName,
          serviceIds: editServices,
          // Solo si cambió: pasa al otro bloque
          ...(editBookable !== m.bookable && { bookable: editBookable }),
        }),
      });
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    }
  }

  // La foto se guarda al elegirla, sin esperar a "Guardar" (como la de un
  // servicio al editarlo); null la quita
  async function changePhoto(id: string, file: File | null) {
    setError('');
    setPhotoBusyId(id);
    try {
      if (file) await uploadCatalogImage('members', id, file);
      else await removeCatalogImage('members', id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    } finally {
      setPhotoBusyId(null);
    }
  }

  function startInvite(m: TeamMember) {
    setError('');
    setNotice('');
    setInvitingId(m.id);
    setInviteEmail(m.invitation?.email ?? '');
    setInviteRole(m.bookable ? null : (m.invitation?.role ?? null));
  }

  // Invita o reenvía (la invitación nueva anula la anterior)
  async function sendInvite(e: React.FormEvent, m: TeamMember) {
    e.preventDefault();
    setError('');
    setNotice('');
    setSending(true);
    try {
      const res = await api<{ email: string }>(`/members/${m.id}/invitation`, {
        method: 'POST',
        body: JSON.stringify({
          email: inviteEmail,
          ...(!m.bookable && inviteRole && { role: inviteRole }),
        }),
      });
      setInvitingId(null);
      setNotice(`Invitación enviada a ${res.email}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    } finally {
      setSending(false);
    }
  }

  async function revokeInvite(m: TeamMember) {
    if (!confirm(`¿Anular la invitación de ${m.displayName}?`)) return;
    setError('');
    setNotice('');
    try {
      await api(`/members/${m.id}/invitation`, { method: 'DELETE' });
      setInvitingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    }
  }

  async function toggleActive(m: TeamMember) {
    // Desactivar cierra sus sesiones al instante: se confirma; activar no
    if (m.active) {
      const also =
        m.account === 'active'
          ? ' y se cerrará su sesión en el panel'
          : m.account === 'invited'
            ? ' y se anulará su invitación'
            : '';
      const ok = confirm(
        `¿Desactivar a ${m.displayName}? Dejará de recibir reservas nuevas${also}.`,
      );
      if (!ok) return;
    }
    setError('');
    try {
      await api(`/members/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !m.active }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error inesperado');
    }
  }

  const attending = members.filter((m) => m.bookable);
  const others = members.filter((m) => !m.bookable);

  const row = (m: TeamMember) =>
    editingId === m.id ? (
      <li key={m.id} className="p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save(m);
          }}
          className="space-y-3"
        >
          <Field label="Nombre">
            <Input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              required
            />
          </Field>
          {hasPhoto(m) && (
            <PhotoPicker
              imageUrl={m.imageUrl ?? null}
              busy={photoBusyId === m.id}
              alt={v.memberPhotoAlt}
              hint={v.memberPhotoHint}
              onPick={(file) => changePhoto(m.id, file)}
              onRemove={() => changePhoto(m.id, null)}
            />
          )}
          {/* Pasar a alguien entre los dos bloques: quien no atiende
             conserva sus servicios y su horario por si vuelve. En canchas
             no (switchBookable): una cancha no se vuelve persona */}
          {features.switchBookable && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 accent-indigo-600"
                checked={editBookable}
                onChange={(e) => setEditBookable(e.target.checked)}
              />
              <span>
                <span className="font-medium text-gray-700">
                  {v.bookableToggle}
                </span>
                <span className="block text-gray-500">
                  Aparece para reservar en tu página.
                </span>
              </span>
            </label>
          )}
          <div hidden={!editBookable}>
            <p className="mb-1 text-sm font-medium text-gray-700">
              {v.memberServices}
            </p>
            <div className="flex flex-wrap gap-3">
              {services.map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-indigo-600"
                    checked={editServices.includes(s.id)}
                    onChange={() => toggleService(s.id)}
                  />
                  {s.name}
                </label>
              ))}
              {services.length === 0 && (
                <p className="text-sm text-gray-500">{v.createServicesFirst}</p>
              )}
            </div>
          </div>
          <div className="flex gap-2">
            <Button className={ACTION}>Guardar</Button>
            <Button
              type="button"
              variant="secondary"
              className={ACTION}
              onClick={() => setEditingId(null)}
            >
              Cancelar
            </Button>
          </div>
        </form>
      </li>
    ) : (
      <li
        key={m.id}
        // En el celular los botones van siempre debajo, así todas las
        // tarjetas se ven iguales; desde sm, al lado si caben
        className="flex flex-col gap-3 p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
      >
        <div
          className={`flex min-w-0 items-center gap-3 ${m.active ? '' : 'opacity-50'}`}
        >
          {hasPhoto(m) && m.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- la foto ya viene reducida; no usamos el optimizador de Vercel
            <img
              src={m.imageUrl}
              alt=""
              className="h-12 w-16 shrink-0 rounded-control border border-gray-200 bg-gray-50 object-cover"
            />
          )}
          <div className="min-w-0">
            <p className="font-medium">
              {m.displayName}
              {isMe(m) && (
                <span className="font-normal text-gray-500"> (tú)</span>
              )}
              {/* Igual que isOwner: cualquier rol que no sea dueño se
               muestra como profesional (si no atiende, sin etiqueta) */}
              {m.role === 'OWNER' ? (
                <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-xs text-indigo-700">
                  Dueño
                </span>
              ) : m.role === 'RECEPTION' ? (
                <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
                  Recepción
                </span>
              ) : (
                m.bookable && (
                  <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
                    {v.staffRole}
                  </span>
                )
              )}
            </p>
            {m.bookable ? (
              <p className="text-sm text-gray-600">
                {m.services.length === 0 && m.active ? (
                  <span className="text-amber-700">{v.noMemberServices}</span>
                ) : (
                  countLabel(m.services.length, v.serviceNoun)
                )}
                {!m.active && ' · Inactivo'}
              </p>
            ) : (
              !m.active && <p className="text-sm text-gray-600">Inactivo</p>
            )}
            {!isMe(m) && m.active && (invitable(m) || m.account !== 'none') && (
              <p className="mt-1 text-sm">
                {m.account === 'active' && (
                  <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs text-green-700">
                    Con acceso
                  </span>
                )}
                {m.account === 'invited' && (
                  <span className="text-gray-600">
                    {m.invitation
                      ? `Invitación enviada a ${m.invitation.email}${m.invitation.role === 'RECEPTION' ? ' como recepción' : ''} · vence el ${shortDate(m.invitation.expiresAt)}`
                      : 'Invitación enviada'}
                  </span>
                )}
                {m.account === 'none' && (
                  <span className="text-gray-500">Sin cuenta</span>
                )}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {m.active && m.account !== 'active' && invitable(m) && (
            <Button
              variant="secondary"
              className={ACTION}
              onClick={() => startInvite(m)}
            >
              {m.account === 'invited' ? 'Reenviar' : 'Invitar'}
            </Button>
          )}
          {m.account === 'invited' && m.invitation && (
            <Button
              variant="secondary"
              className={ACTION}
              onClick={() => revokeInvite(m)}
            >
              Anular
            </Button>
          )}
          {m.bookable && (
            <Link
              href={`/dashboard/hours?memberId=${m.id}`}
              className={buttonClass(
                'secondary',
                `inline-flex items-center ${ACTION}`,
              )}
            >
              Horario
            </Link>
          )}
          <Button
            variant="secondary"
            className={ACTION}
            onClick={() => startEdit(m)}
          >
            Editar
          </Button>
          {/* En el celular va siempre en su propia fila: con "Invitar"
             o "Reenviar" + "Anular" no cabe, y así queda en el mismo
             lugar en todas las tarjetas y lejos de los botones de uso
             frecuente. Desde sm, al lado de los demás */}
          {!isMe(m) && (
            <div className="w-full sm:w-auto">
              <Button
                variant={m.active ? 'danger' : 'secondary'}
                className={ACTION}
                onClick={() => toggleActive(m)}
              >
                {m.active ? 'Desactivar' : 'Activar'}
              </Button>
            </div>
          )}
        </div>
        {invitingId === m.id && (
          <form
            onSubmit={(e) => sendInvite(e, m)}
            className="flex w-full flex-wrap gap-2"
          >
            {m.bookable ? (
              <p className="w-full text-sm text-gray-600">{v.inviteAccess}</p>
            ) : (
              <fieldset className="flex w-full min-w-0 flex-col gap-2">
                <legend className="mb-1 text-sm font-medium text-gray-700">
                  ¿Con qué acceso entra?
                </legend>
                {(
                  [
                    ['RECEPTION', 'Recepción', v.inviteReceptionAccess],
                    ['OWNER', 'Dueño', v.inviteAccess],
                  ] as const
                ).map(([role, label, description]) => (
                  <label
                    key={role}
                    className="flex min-w-0 cursor-pointer gap-2 rounded-card border border-line p-3 transition hover:border-gray-300 has-checked:border-accent has-checked:ring-1 has-checked:ring-accent"
                  >
                    <input
                      type="radio"
                      name={`invite-role-${m.id}`}
                      value={role}
                      checked={inviteRole === role}
                      onChange={() => setInviteRole(role)}
                      className="mt-1 shrink-0 accent-accent"
                      required
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-ink">
                        {label}
                      </span>
                      <span className="block text-sm text-gray-600">
                        {description}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            <Input
              type="email"
              placeholder={`Correo de ${m.displayName}`}
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              className="min-w-0 flex-1 basis-56"
              autoFocus
              required
            />
            <Button className={ACTION} disabled={sending}>
              {sending ? 'Enviando...' : 'Enviar invitación'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              className={ACTION}
              onClick={() => setInvitingId(null)}
            >
              Cancelar
            </Button>
          </form>
        )}
      </li>
    );

  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight">{v.team}</h1>
      <p className="mt-1 text-sm text-gray-600">{v.teamIntro}</p>

      <Card className="my-4">
        <form onSubmit={(e) => create(e, name, true)} className="flex gap-2">
          <Input
            aria-label={v.memberNamePlaceholder}
            placeholder={v.memberNamePlaceholder}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Button>Agregar</Button>
        </form>
      </Card>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {notice && (
        <p role="status" className="mb-3 text-sm text-green-700">
          {notice}
        </p>
      )}

      {attending.length ? (
        <ul className={LIST}>{attending.map(row)}</ul>
      ) : (
        <p className="text-sm text-gray-500">{v.noMembers}</p>
      )}

      {/* Quienes no atienden (el dueño de unas canchas, un encargado): entran
          al panel y no aparecen para reservar. El bloque aparece si hay
          alguno; uno que atiende pasa aquí al editarlo */}
      {others.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-semibold tracking-tight">
            {v.nonBookableTitle}
          </h2>
          <p className="mt-1 text-sm text-gray-600">{v.nonBookableIntro}</p>
          <Card className="my-4">
            <form
              onSubmit={(e) => create(e, personName, false)}
              className="flex gap-2"
            >
              <Input
                aria-label={v.nonBookableNamePlaceholder}
                placeholder={v.nonBookableNamePlaceholder}
                value={personName}
                onChange={(e) => setPersonName(e.target.value)}
                required
              />
              <Button>Agregar</Button>
            </form>
          </Card>
          <ul className={LIST}>{others.map(row)}</ul>
        </section>
      )}
    </div>
  );
}
