// La reserva o el pedido que se está pagando, para /pago: a Mercado Pago nunca
// va su enlace (manageToken, que permite cancelarlo), así que al volver se
// busca aquí. En localStorage y no en sessionStorage: en el celular la app
// de Mercado Pago puede devolver al cliente en otra pestaña. Dura una hora (la
// hora se retiene 20 minutos) y se borra al saber cómo terminó el pago, porque
// el equipo puede ser compartido. Si falta (otro navegador), /pago dice que
// revise su correo

const KEY = "reservahoy:pago";
const TTL_MS = 60 * 60 * 1000;

export interface PaymentReturn {
  // Un pedido de productos (docs/plan-cobro-pedidos.md) o, si falta, una
  // reserva (así se guardaron antes de cobrar los pedidos)
  kind?: "order";
  token: string;
  slug: string;
  // Para mostrar /pago con el color y el estilo del negocio
  brandColor: string | null;
  showcase: boolean;
}

export function savePaymentReturn(data: PaymentReturn) {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({ ...data, expires: Date.now() + TTL_MS }),
    );
  } catch {
    // Sin almacenamiento (modo privado estricto): /pago pedirá revisar el correo
  }
}

export function loadPaymentReturn(): PaymentReturn | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const { expires, ...data } = JSON.parse(raw) as PaymentReturn & {
      expires: number;
    };
    if (typeof data.token !== "string" || !(expires > Date.now())) {
      localStorage.removeItem(KEY);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export function clearPaymentReturn() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nada que borrar
  }
}
