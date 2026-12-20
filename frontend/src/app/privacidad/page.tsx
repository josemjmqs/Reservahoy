import Link from 'next/link';
import { LegalPage } from '@/components/LegalPage';
import { CONTACT_EMAIL, OPERATOR_NAME } from '@/lib/contact';

export const metadata = { title: 'Política de privacidad' };

export default function PrivacyPage() {
  const contact = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;
  return (
    <LegalPage title="Política de privacidad" updated="20 de diciembre de 2026">
      <p>
        Reservahoy es una plataforma que permite a negocios recibir reservas
        online. Esta política explica qué datos personales se tratan, para qué,
        quién los recibe, cuánto tiempo se guardan y cómo ejercer tus derechos,
        conforme a la Ley N° 19.628 sobre protección de la vida privada,
        modificada por la Ley N° 21.719.
      </p>

      <h2>Quién está detrás de Reservahoy</h2>
      <p>
        Reservahoy es operado por {OPERATOR_NAME}, persona natural. Contacto
        para todo lo relacionado con datos personales:{' '}
        {contact}.
      </p>

      <h2>Quién decide sobre tus datos</h2>
      <ul>
        <li>
          <strong>Si reservaste en un negocio:</strong> el negocio es el
          responsable de tus datos y decide para qué los usa. Reservahoy los
          trata solo por cuenta e instrucción del negocio, como encargado, para
          prestarle el servicio de reservas, y no los usa para fines propios.
        </li>
        <li>
          <strong>Si tienes una cuenta de negocio o eres parte de su equipo, o
          nos escribes:</strong> Reservahoy es el responsable de esos datos.
        </li>
      </ul>

      <h2>Datos que tratamos</h2>
      <ul>
        <li>
          <strong>Clientes que reservan:</strong> nombre, correo, teléfono
          (opcional), notas que escribas al reservar (opcional) y los datos de
          la reserva (servicios, productos que sumes con su cantidad y
          precio, profesional, día, hora y estado). Si el negocio
          te avisa que tu servicio está listo, el correo puede incluir fotos que
          el negocio adjunta; esas fotos se envían y no se guardan en
          Reservahoy.
        </li>
        <li>
          <strong>Clientes que piden productos:</strong> nombre, correo,
          teléfono (opcional), notas que escribas al pedir (opcional) y los
          datos del pedido (productos con su cantidad y precio, estado, cuándo
          se pidió, cuándo quedó listo y cuándo se retiró o se canceló, y el
          motivo si el negocio lo cancela).
        </li>
        <li>
          <strong>Pagos al reservar y al pedir:</strong> si el negocio cobra
          al reservar o al pedir, guardamos cuánto pagas y cuánto queda para el local, en qué quedó el
          pago (por pagar, pagado, devuelto), la política de devolución que
          aceptaste y los números con que Mercado Pago identifica el cobro. Los
          datos de tu tarjeta o cuenta los ingresas en la página de Mercado
          Pago y no pasan por Reservahoy.
        </li>
        <li>
          <strong>Negocios y su equipo:</strong> nombre, correo, contraseña
          (guardada con un cifrado irreversible), el nombre con que cada
          profesional aparece en la página pública, su foto si el negocio la
          sube, sus horarios y bloqueos, y los datos del negocio: nombre,
          teléfono, dirección, usuario de Instagram, color, logo, fotos de los
          servicios y de los productos y, en un negocio de canchas, fotos de
          las canchas. El logo y esas fotos, también la de cada profesional,
          son públicos, porque se muestran en la página del negocio.
        </li>
        <li>
          <strong>Cuenta de Mercado Pago del negocio:</strong> si el negocio la
          conecta para cobrar al reservar y al pedir, guardamos el número de
          esa cuenta, el acceso que entrega Mercado Pago (cifrado) y cuándo
          vence, la fecha en que se conectó, cuánto cobra y su política de
          devolución.
        </li>
        <li>
          <strong>Avisos en el teléfono:</strong> si alguien del panel los
          activa en un dispositivo, guardamos la dirección que entrega su
          navegador para enviarle los avisos, sus claves de cifrado y el nombre
          y la versión del navegador. Se borran al desactivarlos, al cerrar
          sesión en ese dispositivo, al quitarle el acceso al panel, al cambiar
          la contraseña con el enlace de recuperación o a los 30 días sin abrir
          el panel en ese dispositivo.
        </li>
        <li>
          <strong>Mensajes de ayuda:</strong> cuando alguien del panel nos
          escribe, guardamos su mensaje, el tipo de consulta, la pantalla desde
          donde escribió, el navegador que usaba, y a qué negocio y miembro
          corresponde.
        </li>
        <li>
          <strong>Datos técnicos:</strong> la dirección IP, que se usa para
          limitar abusos y no se guarda en nuestra base de datos, y una cookie
          de sesión para quienes inician sesión.
        </li>
      </ul>
      <p>
        Las notas de una reserva son para lo que el negocio necesita saber de
        antemano. Te pedimos no escribir ahí datos de salud ni otros datos
        sensibles que no sean necesarios para la atención.
      </p>

      <h2>Para qué los usamos y con qué base</h2>
      <ul>
        <li>
          Gestionar, confirmar y cancelar reservas y pedidos, y avisar al
          negocio y a su equipo: es lo necesario para la reserva o el pedido
          que hiciste o para el servicio que el negocio contrató.
        </li>
        <li>
          Cobrar el abono o el total de una reserva o un pedido cuando el
          negocio lo pide, por cuenta del negocio, y avisar en qué quedó el
          pago: es lo necesario para la reserva o el pedido que hiciste.
        </li>
        <li>
          Enviar correos de la cuenta (confirmar el correo, recuperar la
          contraseña, invitaciones al equipo) y responder mensajes de ayuda: es
          lo necesario para prestar el servicio.
        </li>
        <li>
          Mantener la seguridad, evitar abusos y detectar errores: es nuestro
          interés legítimo en que la plataforma funcione de forma segura.
        </li>
      </ul>
      <p>
        No vendemos datos, no los usamos para publicidad ni para perfiles, y no
        tomamos decisiones automatizadas sobre las personas.
      </p>

      <h2>Quién los recibe</h2>
      <p>
        Usamos estos proveedores, que tratan datos solo para prestarnos su
        servicio:
      </p>
      <ul>
        <li>Vercel: alojamiento del sitio web.</li>
        <li>Render: servidor de la aplicación.</li>
        <li>Neon: base de datos.</li>
        <li>
          Mercado Pago: procesa los pagos de las reservas y los pedidos en los
          negocios que cobran al reservar. Le enviamos solo el monto y el
          nombre del negocio, nunca tus datos ni el enlace de tu reserva o tu
          pedido. Lo que ingresas
          al pagar lo recibe Mercado Pago directamente, como proveedor de pagos
          del negocio, y lo trata según su propia política de privacidad.
        </li>
        <li>
          Resend: envío de correos, incluidas las fotos de &quot;servicio
          listo&quot; que el negocio adjunta.
        </li>
        <li>
          Cloudflare: dominio, reenvío del correo de contacto, almacenamiento
          del logo, las fotos de los servicios, de los productos, de los
          profesionales y de las canchas, y de los
          respaldos cifrados.
        </li>
        <li>
          Sentry: aviso de errores técnicos. Recibe qué falló y en qué
          pantalla, sin nombres, correos, teléfonos ni enlaces de reservas.
        </li>
        <li>
          El servicio de avisos del navegador de cada dispositivo donde alguien
          del panel activó los avisos (Apple, Google, Mozilla o Microsoft): los
          entrega a ese dispositivo. El aviso va cifrado, solo ese dispositivo
          puede leerlo, y dice el servicio, el día y la hora de una reserva,
          nunca los datos del cliente.
        </li>
      </ul>
      <p>
        Varios de estos proveedores operan fuera de Chile (por ejemplo, en
        Estados Unidos), así que tus datos se transfieren y almacenan en otros
        países.
        Los elegimos porque ofrecen garantías de seguridad y confidencialidad
        adecuadas. El negocio en el que reservaste también ve tus datos en su
        panel.
      </p>

      <h2>Cookies y almacenamiento en el navegador</h2>
      <p>
        Solo usamos una cookie de sesión necesaria para quienes inician sesión.
        No usamos cookies de seguimiento ni publicidad. En el panel, las fotos
        de &quot;servicio listo&quot; que aún no se envían quedan guardadas solo
        en ese navegador hasta enviarlas, por 7 días como máximo, y se borran al
        cerrar sesión. Si activas los avisos en el teléfono, el navegador
        guarda un pequeño programa (service worker) que solo muestra esos
        avisos: no guarda páginas ni datos. Si pagas al reservar o al pedir, tu
        navegador guarda por una hora la reserva o el pedido que estás pagando, para mostrarte cómo
        terminó el pago al volver de Mercado Pago, y la borra apenas lo sabe.
      </p>

      <h2>Cuánto tiempo los conservamos</h2>
      <ul>
        <li>
          Mientras la cuenta del negocio esté activa, guardamos sus datos, los
          de su equipo y los de sus clientes, reservas y pedidos.
        </li>
        <li>
          Si el negocio cierra su cuenta, borramos todo (negocio, equipo,
          clientes, reservas, pedidos, pagos, fotos y mensajes de ayuda) dentro de 30
          días.
        </li>
        <li>
          Si un cliente pide que se borren sus datos, el negocio los borra desde
          su panel: su nombre, correo y teléfono y las notas de sus reservas y
          pedidos. Sus reservas, pedidos y pagos se conservan, sin esos datos.
        </li>
        <li>
          Si el negocio desconecta su cuenta de Mercado Pago, borramos el
          acceso a ella. Los pagos de sus reservas y pedidos se guardan con las
          reservas y los pedidos.
        </li>
        <li>
          Los respaldos cifrados se borran solos a los 30 días, así que un dato
          borrado desaparece por completo de los respaldos en ese plazo.
        </li>
        <li>
          Los avisos de errores en Sentry y los registros de envío de correos
          en Resend se borran solos según los plazos de cada proveedor.
        </li>
      </ul>

      <h2>Tus derechos</h2>
      <p>
        Puedes pedir acceso a tus datos, rectificarlos, suprimirlos, oponerte a
        su tratamiento, pedir que se bloqueen mientras se resuelve una
        solicitud, o recibirlos en un formato que puedas llevar a otro servicio
        (portabilidad).
      </p>
      <ul>
        <li>
          <strong>Si reservaste en un negocio,</strong> pídelo al negocio, que
          es el responsable. El negocio puede borrar tus datos desde su panel.
          También puedes escribirnos a {contact}: le haremos llegar tu solicitud
          y lo ayudaremos a responderla.
        </li>
        <li>
          <strong>Si tienes una cuenta o nos escribiste,</strong> escríbenos a{' '}
          {contact}.
        </li>
      </ul>
      <p>
        Respondemos dentro de 30 días corridos. Si no quedas conforme, puedes
        reclamar ante la Agencia de Protección de Datos Personales.
      </p>

      <h2>Seguridad</h2>
      <p>
        Las conexiones van cifradas, las contraseñas se guardan con un cifrado
        irreversible, el acceso a las cuentas de Mercado Pago se guarda
        cifrado, los respaldos se cifran y cada negocio solo puede ver sus
        propios datos. Si ocurre un incidente de seguridad que afecte datos
        personales, avisaremos a los negocios afectados y, cuando corresponda,
        a la Agencia de Protección de Datos Personales y a las personas
        afectadas.
      </p>

      <h2>Cambios</h2>
      <p>
        Si actualizamos esta política, cambiaremos la fecha de arriba. Si el
        cambio es importante, como sumar un proveedor que reciba datos de
        clientes, avisaremos por correo a los negocios antes de aplicarlo. Ver
        también los <Link href="/terminos">términos de uso</Link>.
      </p>
    </LegalPage>
  );
}
