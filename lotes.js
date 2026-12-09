let lotesCache = [];

document.addEventListener('DOMContentLoaded', () => {
  cargarInventario();

  // Re-renderizar cuando termine de cargar el rol del usuario
  document.addEventListener('sesionLista', () => {
    if (window.usuarioActual && window.usuarioActual.rol === 'cliente') {
      document.getElementById('titulo-tabla-lotes').textContent = 'Catálogo de Reactivos Disponibles y Certificados de Calidad';
    }
    renderizarTabla(lotesCache);
  });

  // Búsqueda en vivo
  document.getElementById('buscador').addEventListener('keyup', (e) => {
    const q = e.target.value.toLowerCase();
    const filtrados = lotesCache.filter(l =>
      l.codigo_lote.toLowerCase().includes(q) ||
      l.nombre_prueba.toLowerCase().includes(q) ||
      l.area_clinica.toLowerCase().includes(q) ||
      l.proveedor.toLowerCase().includes(q)
    );
    renderizarTabla(filtrados);
  });

  // Crear nuevo lote
  document.getElementById('form-nuevo-lote').addEventListener('submit', async (e) => {
    e.preventDefault();
    const datos = Object.fromEntries(new FormData(e.target));
    const res = await fetch('/api/lotes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos)
    });
    const json = await res.json();
    if (res.ok) {
      mostrarMensaje('exito', json.mensaje);
      e.target.reset();
      cargarInventario();
    } else {
      mostrarMensaje('error', json.error);
    }
  });

  // Registrar consumo
  document.getElementById('form-consumo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const datos = Object.fromEntries(new FormData(e.target));
    const res = await fetch('/api/lotes/consumir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos)
    });
    const json = await res.json();
    if (res.ok) {
      mostrarMensaje('exito', json.mensaje);
      e.target.reset();
      cargarInventario();
    } else {
      mostrarMensaje('error', json.error);
    }
  });

  // Importar Excel
  document.getElementById('form-importar-excel').addEventListener('submit', async (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const res = await fetch('/api/lotes/importar-excel', { method: 'POST', body: formData });
    const json = await res.json();
    if (res.ok) {
      mostrarMensaje('exito', json.mensaje);
      e.target.reset();
      cargarInventario();
    } else {
      mostrarMensaje('error', json.error);
    }
  });
});

async function cargarInventario() {
  const res = await fetch('/api/lotes');
  if (!res.ok) return;
  const data = await res.json();
  lotesCache = data.lotes;

  document.getElementById('select-reactivo').innerHTML = data.reactivos.map(r =>
    `<option value="${r.id_reactivo}">${r.nombre_prueba} (${r.area_clinica})</option>`
  ).join('');

  document.getElementById('select-lote-consumo').innerHTML = data.lotes.map(l =>
    `<option value="${l.id_lote}">${l.codigo_lote} - ${l.nombre_prueba} (Disp: ${l.pruebas_disponibles})</option>`
  ).join('');

  renderizarTabla(lotesCache);
}

function renderizarTabla(lista) {
  const esAdmin = window.usuarioActual && window.usuarioActual.rol === 'admin';
  const tbody = document.getElementById('tbody-lotes');

  tbody.innerHTML = lista.map(l => `
    <tr>
      <td><strong>${l.codigo_lote}</strong><br><small>${l.proveedor}</small></td>
      <td>${l.nombre_prueba}<br><small>${l.area_clinica}</small></td>
      <td>${l.temp_min}°C a ${l.temp_max}°C</td>
      <td><strong>${l.pruebas_disponibles}</strong> / ${l.pruebas_totales}</td>
      <td>${new Date(l.fecha_caducidad).toLocaleDateString()}</td>
      <td>
        ${l.nombre_archivo
          ? `<a href="/api/lotes/descargar/${l.id_lote}" class="btn btn-secondary" style="padding:4px 10px; font-size:0.8rem;">Descargar</a>`
          : '<small>Sin archivo</small>'}
        ${esAdmin ? `
          <form onsubmit="subirArchivo(event, ${l.id_lote})" style="margin-top:6px;">
            <input type="file" name="archivo" accept=".pdf,.xlsx,.xls" required style="width:155px; font-size:0.75rem;">
            <button type="submit" class="btn btn-primary" style="padding:4px 8px; font-size:0.75rem;">Subir</button>
          </form>
        ` : ''}
      </td>
      ${esAdmin ? `
        <td>
          <button onclick="eliminarLote(${l.id_lote})" class="btn btn-danger" style="padding:5px 10px;">Eliminar</button>
        </td>
      ` : ''}
    </tr>
  `).join('');
}

async function subirArchivo(e, idLote) {
  e.preventDefault();
  const formData = new FormData(e.target);
  const res = await fetch(`/api/lotes/subir-archivo/${idLote}`, { method: 'POST', body: formData });
  const json = await res.json();
  if (res.ok) {
    mostrarMensaje('exito', json.mensaje);
    cargarInventario();
  } else {
    mostrarMensaje('error', json.error);
  }
}

async function eliminarLote(idLote) {
  if (!confirm('¿Seguro que deseas eliminar este lote?')) return;
  const res = await fetch(`/api/lotes/${idLote}`, { method: 'DELETE' });
  const json = await res.json();
  if (res.ok) {
    mostrarMensaje('exito', json.mensaje);
    cargarInventario();
  }
}