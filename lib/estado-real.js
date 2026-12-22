'use strict';
// Registro en disco de los envíos reales (Normal), uno por NIF y ejercicio.
// Evita presentar dos veces: si no se sabe qué ha pasado con un envío, no deja hacer otro.

const fs = require('fs');
const path = require('path');

const PREFIJO = 'estado-real_';
const LIBRES = ['noEnviado', 'rechazado', 'desbloqueado'];     // permiten otro envío
const INCIERTOS = ['enviando', 'incierto'];                    // se pueden desbloquear desde la pantalla

// Estado que corresponde a la respuesta de la DFB. Lo que no se reconoce es incierto.
function clasificar(r) {
  if (r.tipo === 'Receipt') return { 'Accepted': 'aceptado', 'Partially accepted': 'parcial', 'Rejected': 'rechazado' }[r.resultado] || 'incierto';
  // Client = mensaje incorrecto (manual 4.4). Un fallo del servidor pudo ocurrir después de registrar.
  if (r.tipo === 'SoapFault' && /(^|:)Client$/i.test(r.codigo)) return 'rechazado';
  return 'incierto';
}

function crearRegistro(dir) {
  const enCurso = new Set();
  const ruta = clave => path.join(dir, `${PREFIJO}${clave}.json`);
  const valida = clave => /^[A-Z0-9]{9}_\d{4}$/.test(clave);

  function leer(clave) {
    if (!fs.existsSync(ruta(clave))) return null;
    try {
      const d = JSON.parse(fs.readFileSync(ruta(clave), 'utf8'));
      if (d && d.estado && Array.isArray(d.historial)) return d;
    } catch (e) { /* fichero dañado: se trata como incierto */ }
    return { clave, estado: 'incierto', historial: [] };
  }

  function anotar(clave, estado, datos = {}) {
    const previo = leer(clave) || { historial: [] };
    const paso = { estado, fecha: new Date().toISOString(), ...datos };
    // Escritura en dos pasos para no dejar el fichero a medias.
    fs.writeFileSync(ruta(clave) + '.tmp', JSON.stringify({ clave, estado, historial: [...previo.historial, paso] }, null, 2));
    fs.renameSync(ruta(clave) + '.tmp', ruta(clave));
  }

  return {
    empezar({ nif, ejercicio }, datos) {
      const clave = `${nif}_${ejercicio}`;
      if (!valida(clave)) throw Object.assign(new Error('No se ha podido identificar el NIF y el ejercicio. No se ha enviado nada.'), { codigo: 400 });
      const previo = leer(clave);
      if (enCurso.has(clave) || (previo && !LIBRES.includes(previo.estado))) {
        const incierto = enCurso.has(clave) || INCIERTOS.includes(previo.estado);
        throw Object.assign(new Error(incierto
          ? 'Hay un envío real anterior sin respuesta clara. Consulta con la DFB si consta registrado antes de desbloquearlo.'
          : `Ya hay una presentación real de ${nif} para ${ejercicio} (${previo.estado}). No se puede enviar otra desde la app.`), { codigo: 409 });
      }
      anotar(clave, 'enviando', datos);
      enCurso.add(clave);
      return clave;
    },
    terminar(clave, estado, datos) {
      enCurso.delete(clave);
      anotar(clave, estado, datos);
    },
    desbloquear(clave) {
      const previo = valida(String(clave)) ? leer(clave) : null;
      if (!previo) throw Object.assign(new Error('No hay ningún envío que desbloquear.'), { codigo: 404 });
      if (enCurso.has(clave)) throw Object.assign(new Error('El envío aún está en curso. Espera la respuesta.'), { codigo: 409 });
      if (!INCIERTOS.includes(previo.estado)) throw Object.assign(new Error(`Este envío no se puede desbloquear (${previo.estado}).`), { codigo: 409 });
      anotar(clave, 'desbloqueado', { confirmacion: 'El usuario confirma que ha consultado con la DFB y que no consta registrado.' });
    },
    listar() {
      return fs.readdirSync(dir).filter(f => f.startsWith(PREFIJO) && f.endsWith('.json')).map(f => f.slice(PREFIJO.length, -5)).filter(valida).map(clave => {
        const d = leer(clave);
        const u = d.historial[d.historial.length - 1] || {};
        return { clave, estado: d.estado, fecha: u.fecha || '', csv: u.csv || '', enCurso: enCurso.has(clave), desbloqueable: INCIERTOS.includes(d.estado) && !enCurso.has(clave) };
      });
    },
  };
}

module.exports = { crearRegistro, clasificar };
